// One room: one shared wheel. Everyone in it holds a live connection, and every change is checked here,
// never trusted from the page. A room deletes itself, pictures included, 30 days after its last change.
import { DurableObject } from "cloudflare:workers";
import { say } from "../public/words.js";
import { STRENGTH, weightOf, cutWheel, land, rules } from "./odds.js";
import { letters } from "./common.js";

const DAY = 86400e3;
const LIMITS = { people: 50, entries: 200, perPerson: 60, text: 80, about: 300, title: 60, name: 24, spins: 100, keepDays: 30, sockets: 5, pics: 100, link: 600, say: 300, chat: 200, aloneVotes: 5 };
// A new wheel gets a name of its own, so several of them can be told apart. Its host can change it.
const NAMES = "Acorn Avocado Bagel Bamboo Banjo Biscuit Bonsai Breeze Cactus Canyon Cashew Cello Cinnamon Clover Comet Coral Cricket Dolphin Domino Dumpling Ember Falcon Fern Fiddle Firefly Gecko Ginger Glacier Harbor Hazel Heron Juniper Kettle Kiwi Koala Lantern Lemon Lichen Magnet Mango Maple Marble Meteor Mocha Nectar Noodle Nutmeg Orbit Otter Panda Papaya Pebble Pepper Pickle Pigeon Pretzel Puffin Pumpkin Quartz Raccoon Radish Rocket Saffron Saturn Sesame Sparrow Sprout Tango Teapot Thistle Toffee Tulip Turnip Velvet Waffle Walnut Willow Yodel Zebra Zigzag".split(" ");
const newTitle = () => "Wheel " + NAMES[crypto.getRandomValues(new Uint32Array(1))[0] % NAMES.length];
const SPIN_MS = 6000;       // how long the page's animation runs; no second spin until it is over
const HOST_GONE_MS = 30000; // after this long without the host, someone else may take over
const AWAKE_MS = 90000;     // a page sends a signal every 30 seconds, or once a minute from a hidden tab

export const clean = (s, max) =>
  String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
// A web address people can safely be sent to, or null. "zippos.com" becomes "https://zippos.com/".
export const cleanLink = (v) => {
  const s = String(v ?? "").trim();
  if (!s || s.length > LIMITS.link) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) ? s : "https://" + s);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && u.hostname.includes(".") && u.href.length <= LIMITS.link ? u.href : null;
  } catch { return null; }
};
const hexId = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const newId = () => hexId(5);
const sameText = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const seat = (uid, name) => ({ uid, name, ready: false, k: letters(8) });   // k: the end of this person's own link, which brings them back to their place (32 long until 1.11)

class Refuse extends Error { constructor(why) { super(why.text ?? why); this.why = why; } }
const need = (ok, why) => { if (!ok) throw new Refuse(why); };

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rate = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get("s")) ?? null;
      this.chat = (await ctx.storage.get("chat")) ?? [];
      if (this.s && !this.s.claims) {     // a room made by version 1
        Object.assign(this.s, { claims: [], pics: {}, runoff: null });
        for (const p of Object.values(this.s.people)) { p.ready = !!p.done; p.k ??= hexId(16); delete p.done; }
      }
      // Until 1.8 voting was a stage of its own, and could be skipped: skipped votes didn't count, and there is no such state any more.
      if (this.s?.stage === "vote") this.s.stage = "add";
      if (this.s?.even) { if (this.s.stage === "spin") for (const e of this.s.entries) e.votes = {}; delete this.s.even; }
      if (this.s) delete this.s.asks;     // until 1.9 people could send the host late requests
    });
  }

  // `list` is the saved list it starts from, if any, and `before` is what won the last time that one was spun.
  async create({ uid, name, title, set, list, before }) {
    if (this.s) return false;
    const pid = newId();
    this.s = {
      title: clean(title, LIMITS.title) || newTitle(),
      stage: "add", host: pid, hostGone: 0,
      set: rules(set),
      people: { [pid]: seat(uid, clean(name, LIMITS.name) || "Host") },
      banned: [], gone: {}, entries: [], slices: [], spins: [], final: null,
      claims: [], pics: {}, runoff: null, mix: null, last: Date.now(), ...(list ? { saved: [list], before } : {}),
    };
    await this.save();
    return true;
  }

  info() { return this.s ? { title: this.s.title } : null; }

  // ---- connections ----

  async fetch(req) {
    if (!this.s) return new Response("no room", { status: 404 });
    const uid = req.headers.get("x-sway-user");
    const name = clean(decodeURIComponent(req.headers.get("x-sway-name") || ""), LIMITS.name) || "Guest";
    const [client, server] = Object.values(new WebSocketPair());
    const refuse = (code, why) => { server.accept(); server.close(code, why); return new Response(null, { status: 101, webSocket: client }); };
    if (this.s.banned.includes(uid)) return refuse(4003, "removed");

    let pid = this.seatOf(uid);
    if (!pid) {
      if (Object.keys(this.s.people).length >= LIMITS.people) return refuse(4004, "full");
      pid = this.s.gone[uid] || newId();   // someone coming back is the same person, votes and all
      delete this.s.gone[uid];
      this.s.people[pid] = seat(uid, name);
      this.joined(pid);
    } else {
      this.s.people[pid].name = name;
    }
    this.s.host ??= pid;
    this.s.code = req.headers.get("x-sway-room");      // a room doesn't know its own code otherwise
    if (pid === this.s.host) this.s.hostGone = 0;
    this.ctx.acceptWebSocket(server, [pid]);
    server.serializeAttachment({ pid, at: Date.now() });
    const mine = this.ctx.getWebSockets(pid);
    if (mine.length > LIMITS.sockets) mine[0].close(4005, "too many tabs");
    await this.save();
    server.send(JSON.stringify({ t: "chat", all: this.chat.map(c => this.line(c)) }));
    this.sendAll();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const pid = ws.deserializeAttachment()?.pid;
    if (!this.s || !this.s.people[pid]) return ws.close(4003, "removed");
    if (typeof raw !== "string" || raw.length > 40000) return ws.close(1009, "too big");
    if (this.tooFast(pid, 60)) return this.note(ws, "That's a lot at once. Give it a few seconds.");
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== "string" || !Object.hasOwn(OPS, m.t)) return;
    try {
      const said = OPS[m.t].call(this, m, pid);
      await this.save();
      if (m.t === "spin") this.sendSpin();
      if (m.t !== "say") this.sendAll();
      if (said) this.note(ws, said);
      if (m.t === "spin" || m.t === "unspin") this.ctx.waitUntil(this.remember());
    } catch (e) {
      if (!(e instanceof Refuse)) throw e;
      this.note(ws, e.why);
    }
  }

  async webSocketClose(ws) { await this.gone(ws); }
  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    const pid = ws.deserializeAttachment()?.pid;
    if (!this.s) return;
    if (pid === this.s.host && !this.online(ws).has(pid)) { this.s.hostGone = Date.now(); await this.save(); }
    this.sendAll(ws);
  }

  online(except) {
    return new Set(this.ctx.getWebSockets().filter(w => w !== except && w.readyState === 1).map(w => w.deserializeAttachment()?.pid));
  }

  tooFast(key, max) {
    const now = Date.now(), r = this.rate.get(key);
    if (!r || now - r.from > 5000) { this.rate.set(key, { from: now, n: 1 }); return false; }
    return ++r.n > max;
  }

  // Texts go out in English; one made with say`…` also carries what the page needs to put it in the reader's language (public/words.js).
  note(ws, text) { try { ws.send(JSON.stringify({ t: "note", ...(text.text ? text : { text }) })); } catch {} }
  noteTo(pid, text) { for (const ws of this.ctx.getWebSockets(pid)) this.note(ws, text); }

  sendAll(except) {
    const online = this.online(except);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== 1) continue;
      const pid = ws.deserializeAttachment()?.pid;
      if (this.s.people[pid]) try { ws.send(JSON.stringify({ t: "state", s: this.view(pid, online) })); } catch {}
    }
  }

  sendSpin() {
    const { id, at, slices } = this.lastSpin;
    const msg = JSON.stringify({ t: "spin", id, at, slices, ms: SPIN_MS });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(msg); } catch {}
  }

  // ---- chat: what people say, and one line for each thing that moved the room on ----

  line(c) { return { ...c, name: c.by ? this.s.people[c.by]?.name || c.name : null }; }
  post(c) {
    c.ts = Date.now();
    this.chat = [...this.chat, c].slice(-LIMITS.chat);
    this.chatChanged = true;
    const msg = JSON.stringify({ t: "said", c: this.line(c) });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(msg); } catch {}
  }
  tell(text) { this.post(text.text ? { ...text } : { text }); }

  async save() {
    this.s.last = Date.now();
    await this.ctx.storage.put("s", this.s);
    if (this.chatChanged) { this.chatChanged = false; await this.ctx.storage.put("chat", this.chat); }
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + LIMITS.keepDays * DAY);
  }

  async alarm() {
    if (!this.s) return;
    const until = this.s.last + LIMITS.keepDays * DAY;
    if (Date.now() < until - 60000) return this.ctx.storage.setAlarm(until);
    for (const ws of this.ctx.getWebSockets()) ws.close(4006, "expired");
    this.s = null; this.chat = [];
    await this.ctx.storage.deleteAll();
  }

  // ---- pictures: kept here, beside the room, so they go when it goes ----

  async putPic(uid, type, bytes) {
    const pid = this.s && this.seatOf(uid);
    if (!pid) return { error: "no_room" };
    const used = new Set(this.s.entries.map(e => e.img)), old = Date.now() - 3600e3;
    for (const [id, p] of Object.entries(this.s.pics)) if (!used.has(id) && p.ts < old) await this.dropPic(id);
    if (Object.keys(this.s.pics).length >= LIMITS.pics) return { error: "too_many_pics" };
    const id = hexId(16);
    await this.ctx.storage.put("pic:" + id, { type, bytes });
    this.s.pics[id] = { by: pid, ts: Date.now() };
    await this.save();
    return { id };
  }
  async getPic(uid, id) { return this.s && this.seatOf(uid) && this.s.pics[id] ? (await this.ctx.storage.get("pic:" + id)) ?? null : null; }
  async dropPic(id) { delete this.s.pics[id]; await this.ctx.storage.delete("pic:" + id); }

  // ---- getting back in after a phone or browser forgets you ----

  // Whose link it is. `mine`: whoever asks has a place here already, this one or another.
  whoHas(k, uid) { const p = this.s && Object.values(this.s.people).find(x => x.k === k); return p ? { name: p.name, uid: p.uid, title: this.s.title, mine: !!uid && !!this.seatOf(uid) } : null; }
  // Really here: a phone that went to sleep can look connected for a long time, but its page stops sending its half-minute signal.
  awake(pid) {
    return this.ctx.getWebSockets(pid).some(w => w.readyState === 1 && Date.now() - Math.max(w.deserializeAttachment()?.at || 0, Number(this.ctx.getWebSocketAutoResponseTimestamp(w)) || 0) < AWAKE_MS);
  }
  // Someone opened their own link on another device: put them back in their seat, wherever they are now.
  // Not while that person is using it: links get passed on, and nobody should lose their place, or the host's, to a friend.
  async sitDown(k, uid) {
    const pid = this.s && Object.keys(this.s.people).find(p => this.s.people[p].k === k);
    if (!pid || this.s.banned.includes(uid)) return "no_room";
    if (this.s.people[pid].uid === uid) return null;
    if (this.awake(pid)) return "still_here";
    this.moveInto(this.seatOf(uid), pid, uid);
    await this.save();
    this.sendAll();
    return null;
  }
  // Someone logged in: their seat now belongs to the account. If the account was here too, the two become one.
  async handOver(was, uid) {
    const s = this.s;
    if (!s) return;
    if (s.banned.includes(was) && !s.banned.includes(uid)) s.banned.push(uid);
    const pid = this.seatOf(was);
    if (pid && !s.banned.includes(uid)) this.moveInto(this.seatOf(uid), pid, uid, true);
    else if (s.gone[was] && !this.seatOf(uid)) s.gone[uid] ??= s.gone[was];
    delete s.gone[was];
    await this.save();
    this.sendAll();
  }
  // One line for someone's list of recent wheels: who else is in it, what won, and what it waits for. Only for people who are in it themselves.
  // A wheel nobody did anything with isn't worth a line: it takes a second person, two items, or an invitation that went out.
  glimpse(uid) {
    const s = this.s, pid = s && this.seatOf(uid);
    if (!pid) return null;
    const others = Object.entries(s.people).filter(([p]) => p !== pid).map(([, p]) => p.name), guests = Object.entries(s.people).filter(([p]) => p !== s.host).map(([, p]) => p);
    if (!others.length && s.entries.length < 2 && !s.sent) return null;
    return { title: s.title, with: others, won: s.stage === "spin" ? s.final?.text ?? s.spins.at(-1)?.text ?? null : null, stage: s.stage, options: s.entries.length,
      host: pid === s.host, by: s.people[s.host]?.name ?? null, ready: s.people[pid].ready, guests: guests.length, waiting: guests.filter(p => !p.ready).length };
  }
  // What was on it, to use again on another wheel. Pictures stay behind.
  options(uid) { return this.s && this.seatOf(uid) ? { name: this.s.title, items: this.s.entries.map(e => ({ text: e.text, about: e.about, link: e.link, ...(this.s.set.mode === "hand" ? { w: e.hand } : {}) })) } : null; }
  // Who else is in it, by account, for "people you've spun with". Only for someone who is in it themselves.
  company(uid) { return this.s && this.seatOf(uid) ? Object.values(this.s.people).map(p => p.uid).filter(x => x !== uid) : []; }
  // The same for several friends at once: who of them is already here.
  async gathering(uid, friends) {
    if (!this.s || !this.seatOf(uid)) return null;
    if (!this.s.sent) { this.s.sent = true; await this.save(); }
    return { title: this.s.title, here: friends.filter(f => this.seatOf(f)) };
  }
  // Somebody saved this wheel: from now on its latest winner is remembered with that saved list too.
  async savedAs(uid, list) {
    const s = this.s;
    if (!s || !this.seatOf(uid)) return;
    s.saved = [...new Set([...(s.saved || []), list])].slice(-20);
    await this.save(); await this.remember();
  }
  // For the longer list of recent wheels and "People you've spun with": everyone here with an account gets one line for this wheel, with its latest result.
  // The saved lists it belongs to get that result as well.
  async remember() {
    const s = this.s, ids = Object.values(s.people).map(p => p.uid), won = s.final?.text ?? s.spins.at(-1)?.text;
    try {
      for (const id of s.saved || []) {
        const last = won ?? s.before;
        await (last ? this.env.DB.prepare("INSERT INTO list_wins (list, won) SELECT id, ? FROM lists WHERE id = ? ON CONFLICT (list) DO UPDATE SET won = excluded.won").bind(last, id) : this.env.DB.prepare("DELETE FROM list_wins WHERE list = ?").bind(id)).run();
      }
      if (!won) return void await this.env.DB.prepare("DELETE FROM past WHERE room = ?").bind(s.code).run();      // its only result was removed
      await this.env.DB.prepare(`INSERT INTO past (user, room, title, won, ts) SELECT id, ?, ?, ?, ? FROM users WHERE login IS NOT NULL AND id IN (${ids.map(() => "?").join(",")}) ON CONFLICT (user, room) DO UPDATE SET title = excluded.title, won = excluded.won, ts = excluded.ts`)
        .bind(s.code, s.title, won, Math.floor(Date.now() / 1000), ...ids).run();
    } catch (e) { console.error(e); }      // a missing line of history must never stop a spin
  }
  async invitable(uid, friend) { const r = await this.gathering(uid, [friend]); return r && { title: r.title, here: r.here.length > 0 }; }
  // Whoever held `to` before is disconnected, unless it is the same person (`stay`); everything `from` did since joining goes with them.
  moveInto(from, to, uid, stay) {
    const s = this.s;
    if (!stay) for (const ws of this.ctx.getWebSockets(to)) ws.close(4007, "moved");
    s.people[to].uid = uid;
    delete s.gone[uid];
    if (from) {
      const theirs = s.people[from];
      delete s.people[from];
      for (const e of s.entries) {
        const moved = e.by === from, had = e.votes[to];
        if (moved) e.by = to;
        if (e.votes[from]) { e.votes[to] ??= e.votes[from]; delete e.votes[from]; }
        if (e.by === to && !this.ownOk() && (moved || !had)) delete e.votes[to];
      }

      for (const p of Object.values(s.pics)) if (p.by === from) p.by = to;
      for (const c of this.chat) if (c.by === from) { c.by = to; this.chatChanged = true; }
      if (s.mix?.who === from) s.mix.who = to;
      if (this.alone()) s.mix = null;
      if (s.host === from) s.host = to;
      s.people[to].name = theirs.name;
      for (const ws of this.ctx.getWebSockets(from)) ws.close(4010, "your old place");   // the page reconnects by itself
      if (s.stage === "spin") this.cut();
    }
    s.claims = s.claims.filter(c => c.from !== from && c.to !== to);
    if (s.host === to) s.hostGone = 0;
  }

  // ---- what one person sees: their own votes always, everyone's totals only once the list is closed; the host is no exception ----

  view(pid, online) {
    const s = this.s, open = s.stage === "spin";
    return {
      title: s.title, stage: s.stage, set: s.set, me: pid, host: s.host, way: s.people[pid].k, before: s.before,
      hostGone: !online.has(s.host),
      people: Object.entries(s.people).map(([id, p]) => ({ id, name: p.name, on: online.has(id), ready: p.ready })),
      entries: s.entries.map(e => ({
        id: e.id, text: e.text, about: e.about, link: e.link, img: e.img, by: e.by, off: !!e.off, won: !!e.won, hand: e.hand,
        mine: e.by === pid, my: e.votes[pid] || 0, can: this.canVote(e, pid),
        ...(open ? { ...tally(e), w: this.weight(e), all: this.allIn(e), out: this.allOut(e), keep: !!e.keep } : {}),
      })),
      slices: open ? s.slices : this.preview(), runoff: s.runoff,

      claims: s.claims.filter(c => c.from === pid || this.mayAnswer(c, pid, online)),
      spins: s.spins, final: s.final,
      mix: s.mix?.who === pid ? { name: s.mix.name } : null,
    };
  }

  // ---- rules ----

  seatOf(uid) { return Object.keys(this.s.people).find(p => this.s.people[p].uid === uid); }
  isHost(pid) { return pid === this.s.host; }
  entry(id) { const e = this.s.entries.find(x => x.id === id); need(e, "That item is gone."); return e; }
  inPlay() { return this.s.entries.filter(e => !e.off && !e.won); }
  onWheel() { return this.s.runoff ? this.s.runoff.map(id => ({ id, w: 1 })) : this.inPlay().map(e => ({ id: e.id, w: this.weight(e) })); }
  // Alone, the wheel is yours to rig: your own items count, and several votes each. In a group it's one vote per item, and your own only if the setting says so.
  alone() { return Object.keys(this.s.people).length === 1; }
  ownOk() { return this.s.set.ownVotes || this.alone(); }
  canVote(e, pid) { return !e.off && (this.ownOk() || e.by !== pid); }
  // Everyone here wants it: whoever added it (unless they voted it down), and an upvote from each other person.
  allIn(e) {
    const s = this.s, here = Object.keys(s.people);
    return here.length > 1 && s.set.mode === "votes" && !e.off && here.every(p => p === e.by ? !(e.votes[p] < 0) : e.votes[p] > 0);
  }
  // The opposite: everyone here voted against it, whoever added it aside.
  allOut(e) {
    const s = this.s, rest = Object.keys(s.people).filter(p => p !== e.by);
    return !this.alone() && rest.length > 0 && s.set.mode === "votes" && rest.every(p => e.votes[p] < 0);
  }
  // With the setting on, those sit out by themselves. If that would leave fewer than two items, all stay and the host decides.
  dropOuts() {
    const s = this.s;
    if (!s.set.dropOuts || s.stage !== "spin" || s.runoff) return;
    const out = this.inPlay().filter(e => !e.keep && this.allOut(e));
    if (!out.length || this.inPlay().length - out.length < 2) return;
    for (const e of out) { e.off = true; e.byVotes = true; }
    this.cut();
    this.tell(out.length > 1 ? say`Everyone voted against ${out.length} items, so they sit this one out.` : say`Everyone voted against ${out[0].text}, so it sits this one out.`);
  }
  // From several votes for one item to one, up or down. True if that changed anything.
  single(who, which = () => true) {
    let changed = false;
    for (const e of this.s.entries) if (which(e) && Math.abs(e.votes[who]) > 1) { e.votes[who] = Math.sign(e.votes[who]); changed = true; }
    return changed;
  }
  // Someone new sat down, so each item's votes from the person who was here alone become a single one, up or down.
  // The votes on their own items wait for an answer first: keep them, one for each item, or take them off.
  joined(pid) {
    const s = this.s, before = Object.keys(s.people).filter(p => p !== pid);
    if (before.length !== 1) return;
    const [who] = before;
    const own = s.entries.filter(e => e.by === who && e.votes[who]);
    if (own.length && !s.set.ownVotes) {     // with that setting on, these votes are allowed anyway
      if (s.set.mode === "hand") for (const e of own) delete e.votes[who];       // votes don't count here, so there's nothing to ask
      else s.mix = { who, name: s.people[pid].name };
    }
    if (this.single(who, e => e.by !== who || s.set.ownVotes)) this.tell("You're not alone any more, so every vote counts once now.");
    this.cut();
  }
  weight(e) {
    if (this.s.set.mode === "hand") return e.hand;
    const { up, down } = tally(e);
    return weightOf(up, down, this.s.set.strength);
  }
  cut() { this.s.slices = this.s.stage === "spin" ? cutWheel(this.onWheel()) : []; }
  // While the list is open, the wheel shows what is on it, in the order it was added. Votes are secret, so every slice is the same size; odds set by hand aren't.
  preview() {
    const hand = this.s.set.mode === "hand", list = this.inPlay(), all = list.reduce((n, e) => n + (hand ? e.hand : 1), 0);
    return list.map(e => ({ e: e.id, f: (hand ? e.hand : 1) / all }));
  }
  // The host answers "I was here before"; if the host is the one missing, anyone else here can.
  mayAnswer(c, pid, online = this.online()) { return pid !== c.from && (this.isHost(pid) || (!online.has(this.s.host) && online.has(pid))); }

  makeEntry(it, pid) {
    const about = clean(it?.about, LIMITS.about), link = it?.link ? cleanLink(it.link) : null, img = this.s.pics[it?.img]?.by === pid ? it.img : null;
    return { id: newId(), text: clean(it?.text, LIMITS.text), by: pid, votes: {}, hand: handWeight(it?.w), ...(about ? { about } : {}), ...(link ? { link } : {}), ...(img ? { img } : {}) };
  }
  taken(text, but) { return this.s.entries.some(e => e !== but && sameText(e.text, text)); }
  full(pid) { return this.s.entries.length >= LIMITS.entries || this.s.entries.filter(e => e.by === pid).length >= LIMITS.perPerson; }
  takeOut(e) {
    this.s.entries = this.s.entries.filter(x => x !== e);
    this.offRunoff(e.id);
    this.cut();
  }
  offRunoff(id) { const s = this.s; if (s.runoff) { s.runoff = s.runoff.filter(x => x !== id); if (s.runoff.length < 2) s.runoff = null; } }
  // Somebody who said they're ready changes something after all. That takes the "ready" back, and the host hears about it. (The page warns first.)
  unready(pid) {
    const s = this.s, p = s.people[pid];
    if (s.stage !== "add" || !p.ready) return;
    p.ready = false;
    if (pid !== s.host) this.noteTo(s.host, say`${p.name} went back to change something, so they're not ready any more.`);
  }
  // Two stages: "add", which is open for items and votes, and "spin".
  goTo(to) {
    const s = this.s, from = s.stage;
    s.stage = to; s.runoff = null; s.final = null;      // the results so far stay in their list
    if (to === "add") {
      for (const p of Object.values(s.people)) p.ready = false;
      // What the votes took off can be voted on again, and the host's "keep it" is asked anew.
      for (const e of s.entries) { if (e.byVotes) e.off = false; delete e.byVotes; delete e.keep; }

    }
    this.cut();
    if (from !== to) this.tell(to === "add" ? "Back to adding and voting." : "Voting is closed. Here are the odds.");
    if (to === "spin") this.dropOuts();
  }
  drop(pid) {
    const s = this.s;
    if (s.mix?.who === pid) { for (const e of s.entries) if (e.by === pid) delete e.votes[pid]; s.mix = null; this.cut(); }   // left without answering
    delete s.people[pid];
    if (this.alone()) s.mix = null;

    s.claims = s.claims.filter(c => c.from !== pid && c.to !== pid);
    if (s.host === pid) {
      const online = this.online(), rest = Object.keys(s.people);
      s.host = rest.find(p => online.has(p)) || rest[0] || null;
      s.hostGone = 0;
    }
  }
}

// One account's saved pictures. Room pictures are copied here when a list is saved.
export class Shelf extends DurableObject {
  async get(id) { return (await this.ctx.storage.get("pic:" + id)) ?? null; }
  async ids() { return (await this.ctx.storage.get("ids")) ?? []; }
  async add(type, bytes) { const id = hexId(16); await this.ctx.storage.put("pic:" + id, { type, bytes }); await this.ctx.storage.put("ids", [...await this.ids(), id]); return id; }
  async keepOnly(ids) {
    const keep = new Set(ids), all = await this.ids();
    for (const id of all) if (!keep.has(id)) await this.ctx.storage.delete("pic:" + id);
    await this.ctx.storage.put("ids", all.filter(id => keep.has(id)));
  }
  async clear() { await this.ctx.storage.deleteAll(); }
}

const tally = (e) => {
  let up = 0, down = 0;
  for (const v of Object.values(e.votes)) v > 0 ? up += v : down -= v;
  return { up, down };
};
const hostOnly = (room, pid) => need(room.isHost(pid), "Only the host can do that.");
const handWeight = (w) => Math.min(10, Math.max(0.25, Math.round((Number(w) || 1) * 4) / 4));
const BAD_LINK = "That link doesn't look right. Paste the whole address.";

// Every message the page can send. Each one checks who is asking and whether the stage allows it.
const OPS = {
  add(m, pid) {
    const s = this.s;
    need(s.stage === "add", "Adding is closed. The host can go back to add and vote.");
    const items = (Array.isArray(m.items) ? m.items : []).slice(0, LIMITS.perPerson);
    if (items.length === 1 && items[0]?.link) need(cleanLink(items[0].link), BAD_LINK);
    let twice = 0, over = 0;
    for (const it of items) {
      const e = this.makeEntry(it, pid);
      if (!e.text) continue;
      if (this.taken(e.text)) { twice++; continue; }
      if (this.full(pid)) { over++; continue; }
      s.entries.push(e); this.unready(pid);
    }
    if (over) return over > 1 ? say`The wheel is full, so ${over} were left out.` : "The wheel is full, so one was left out.";
    if (twice) return items.length === 1 ? "That's already on the list. You can vote for it." : say`${twice} were on the list already, so not added again.`;
  },
  edit(m, pid) {
    const e = this.entry(m.id), text = clean(m.text, LIMITS.text);
    need(this.isHost(pid) || (e.by === pid && this.s.stage === "add"), "Only the host can change it now.");
    need(text, "It needs a name.");
    need(!this.taken(text, e), "That's already on the list.");
    if (m.link) need(cleanLink(m.link), BAD_LINK);
    const fresh = m.img && m.img !== e.img;
    if (fresh) need(this.s.pics[m.img]?.by === pid, "That picture didn't arrive. Try again.");
    this.unready(pid);
    const was = e.text;                    // nothing changes until everything is checked
    e.text = text;
    if (!sameText(was, text) && Object.keys(e.votes).some(p => p !== pid)) this.tell(say`${was} is now called ${text}.`);      // people voted for the old name
    if (m.link) e.link = cleanLink(m.link); else delete e.link;
    if ("about" in m) { e.about = clean(m.about, LIMITS.about); if (!e.about) delete e.about; }
    if (m.img === null) delete e.img;
    else if (fresh) e.img = m.img;
  },
  remove(m, pid) {
    const e = this.entry(m.id);
    need(this.isHost(pid) || this.s.stage === "add", "Only the host can remove it now.");
    need(e.by === pid || this.isHost(pid), "Only the person who added it, or the host, can remove it.");
    this.unready(pid); this.takeOut(e);
  },
  bench(m, pid) {
    const e = this.entry(m.id);
    need(this.isHost(pid) || (e.by === pid && this.s.stage === "add"), "Only the host can sit it out now.");
    if (m.off && this.s.stage !== "add") need(this.inPlay().filter(x => x !== e).length > 1, "The wheel needs at least two items.");
    this.unready(pid);
    e.off = !!m.off; delete e.byVotes;
    if (!e.off && this.allOut(e)) e.keep = true;      // brought back in spite of the votes
    if (e.off) this.offRunoff(e.id);
    this.cut();
  },
  // "Everyone's against it. Drop it?" No: it stays on the wheel, and isn't asked about again this round.
  keep(m, pid) { hostOnly(this, pid); this.entry(m.id).keep = true; },

  vote(m, pid) {
    const e = this.entry(m.id);
    need(this.s.stage === "add" && this.s.set.mode === "votes", "Voting is closed.");
    need(this.canVote(e, pid), "You can't vote on your own item in this room.");
    this.unready(pid);
    if (Number.isInteger(m.v) && m.v && Math.abs(m.v) <= (this.alone() ? LIMITS.aloneVotes : 1)) e.votes[pid] = m.v; else delete e.votes[pid];
  },
  // The answer to "you voted on your own items, keep those votes?" Keeping them gives everyone the same right.
  mix(m, pid) {
    const s = this.s;
    need(s.mix?.who === pid, "That's settled already.");
    s.mix = null;
    if (m.keep) {
      s.set.ownVotes = true; this.single(pid);
      this.tell("Everyone can vote on their own items now, one vote for each.");
    } else {
      for (const e of s.entries) if (e.by === pid) delete e.votes[pid];
      this.tell(say`${s.people[pid].name} took their votes off their own items.`);
    }
    this.cut();
  },
  ready(m, pid) { if (m.on) this.s.people[pid].ready = true; else { this.unready(pid); this.s.people[pid].ready = false; } },
  // The link or the code went out, so this wheel is worth keeping in the list of recent ones.
  sent() { this.s.sent = true; },
  // Only the host moves the room on, whether or not everyone is ready.
  stage(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    need(["add", "spin"].includes(m.to), "Unknown step.");
    if (m.to === "spin") need(this.inPlay().length > 1, "Add at least two items first.");
    if (m.to !== s.stage) this.goTo(m.to);
  },
  set(m, pid) {
    const s = this.s, v = m.value;
    hostOnly(this, pid);
    if (m.key === "title") s.title = clean(v, LIMITS.title) || s.title;
    else if (m.key === "strength") { need(Object.hasOwn(STRENGTH, v), "Unknown setting."); s.set.strength = v; }
    else if (m.key === "spinBy") { need(["any", "host"].includes(v), "Unknown setting."); s.set.spinBy = v; }
    else if (m.key === "dropWinners") s.set.dropWinners = !!v;
    else if (m.key === "dropOuts") { s.set.dropOuts = !!v; this.dropOuts(); }
    else if (m.key === "ownVotes") {
      s.set.ownVotes = !!v;
      if (!v && !this.alone()) { for (const e of s.entries) delete e.votes[e.by]; s.mix = null; }
    } else if (m.key === "mode") {
      need(["votes", "hand"].includes(v), "Unknown setting.");
      s.set.mode = v;
    } else return;
    if (m.key !== "title" && m.key !== "spinBy" && m.key !== "dropWinners" && m.key !== "dropOuts") this.cut();
  },
  weight(m, pid) {
    hostOnly(this, pid);
    need(this.s.set.mode === "hand", "The odds come from votes in this room.");
    this.entry(m.id).hand = handWeight(m.w);
    this.cut();
  },
  spin(m, pid) {
    const s = this.s, now = Date.now();
    need(s.stage === "spin", "The wheel isn't ready yet.");
    need(this.isHost(pid) || s.set.spinBy === "any", "Only the host spins in this room.");
    need(this.isHost(pid) || s.people[pid].ready, "Say you're ready first.");
    need(this.onWheel().length > 1, "The wheel needs at least two items.");
    need(!s.spins.length || now - s.spins.at(-1).ts > SPIN_MS, "It's still spinning.");
    this.cut();                            // a fresh shuffle every time; the shares stay the same
    const { e: id, at } = land(s.slices), e = this.entry(id);
    const { up, down } = s.runoff ? { up: 0, down: 0 } : tally(e), share = s.slices.reduce((n, x) => n + (x.e === id ? x.f : 0), 0);
    s.turns = (s.turns ?? s.spins.length) + 1;      // counts on when a result is removed, so a number always means the same spin
    const spin = { id: newId(), n: s.turns, e: id, text: e.text, by: s.people[pid].name, ts: now, share, of: this.onWheel().length, up, down, all: this.allIn(e), ...(s.runoff ? { run: s.runoff.length } : {}) };
    this.lastSpin = { id: spin.id, at, slices: s.slices };
    s.spins = [...s.spins, spin].slice(-LIMITS.spins);
    s.final = { e: id, text: e.text, spin: spin.id };         // every spin has a winner
    if (s.set.dropWinners && !s.runoff) { e.won = true; this.cut(); }
  },
  // A temporary wheel made of past results and items everyone wants, all with the same odds. The full wheel waits underneath.
  runoff(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    need(s.stage === "spin", "The wheel isn't ready yet.");
    need(!s.spins.length || Date.now() - s.spins.at(-1).ts > SPIN_MS, "It's still spinning.");
    if (m.ids) {
      const ids = [...new Set(Array.isArray(m.ids) ? m.ids : [])].filter(id => s.entries.some(e => e.id === id && !e.off && (s.spins.some(x => x.e === id) || this.allIn(e))));
      need(ids.length > 1, "A runoff needs at least two items.");
      s.runoff = ids;
      this.tell(say`Runoff between ${ids.length} items, all with equal odds.`);
    } else s.runoff = null;
    s.final = null;
    this.cut();
  },
  // Takes one result out of the results so far, as if that spin hadn't happened.
  unspin(m, pid) {
    const s = this.s, it = s.spins.find(x => x.id === m.id);
    hostOnly(this, pid);
    need(it, "That result is gone.");
    need(Date.now() - s.spins.at(-1).ts > SPIN_MS, "It's still spinning.");
    s.spins = s.spins.filter(x => x !== it);
    if (s.final && (s.final.spin ? s.final.spin === it.id : s.final.e === it.e)) s.final = null;
    const e = s.entries.find(x => x.id === it.e);
    if (e?.won && !s.spins.some(x => x.e === e.id)) { delete e.won; this.cut(); }
  },
  back(m, pid) {
    hostOnly(this, pid);
    for (const e of this.s.entries) delete e.won;
    this.cut();
  },

  say(m, pid) {
    const text = clean(m.text, LIMITS.say);
    if (!text) return;
    need(!this.tooFast("say" + pid, 6), "Slow down a little.");
    this.post({ by: pid, name: this.s.people[pid].name, text });
  },
  name(m, pid) { this.s.people[pid].name = clean(m.name, LIMITS.name) || this.s.people[pid].name; },
  // "I was already here": someone whose browser forgot them asks for their old place.
  claimSeat(m, pid) {
    const s = this.s;
    if (!m.id) { s.claims = s.claims.filter(c => c.from !== pid); return; }
    need(s.people[m.id] && m.id !== pid, "They've left.");
    need(!this.online().has(m.id), "That person is here right now.");
    s.claims = [...s.claims.filter(c => c.from !== pid), { from: pid, to: m.id }];
    if (this.online().has(s.host)) this.noteTo(s.host, say`${s.people[pid].name} says they were here before.`);
    return "Asked. You'll be moved back as soon as someone confirms.";
  },
  answerSeat(m, pid) {
    const s = this.s, c = s.claims.find(x => x.from === m.from);
    need(c, "That request is gone.");
    need(this.mayAnswer(c, pid), "The host decides that.");
    s.claims = s.claims.filter(x => x !== c);
    if (!m.ok) return void this.noteTo(c.from, "They said that place isn't yours.");
    need(!this.online().has(c.to), "That person is back already.");
    this.moveInto(c.from, c.to, s.people[c.from].uid);
  },
  host(m, pid) {
    hostOnly(this, pid);
    need(this.s.people[m.id], "They've left.");
    this.s.host = m.id;
    this.s.hostGone = this.online().has(m.id) ? 0 : Date.now();
    this.tell(say`${this.s.people[m.id].name} is hosting now.`);
  },
  claim(m, pid) {
    const s = this.s;
    need(!this.online().has(s.host), "The host is still here.");
    need(Date.now() - s.hostGone > HOST_GONE_MS, "Give the host half a minute to come back first.");
    s.host = pid; s.hostGone = 0;
    this.tell(say`${s.people[pid].name} is hosting now.`);
  },
  kick(m, pid) {
    hostOnly(this, pid);
    need(m.id !== pid && this.s.people[m.id], "You can't remove that person.");
    this.s.banned.push(this.s.people[m.id].uid);
    for (const e of this.s.entries) delete e.votes[m.id];
    this.cut();
    this.drop(m.id);
    for (const ws of this.ctx.getWebSockets(m.id)) ws.close(4003, "removed");
  },

};
