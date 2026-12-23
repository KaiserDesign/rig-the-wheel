// One room: one shared wheel. Everyone in it holds a live connection, and every change is checked here,
// never trusted from the page. A room deletes itself, pictures included, 30 days after its last change.
import { DurableObject } from "cloudflare:workers";
import { say } from "../public/words.js";
import { STRENGTH, weightOf, cutWheel, land, rules } from "./odds.js";

const DAY = 86400e3;
const LIMITS = { people: 50, entries: 200, perPerson: 60, text: 80, about: 300, title: 60, name: 24, spins: 100, keepDays: 30, sockets: 5, asks: 10, pics: 100, link: 600, say: 300, chat: 200, aloneVotes: 5 };
const SPIN_MS = 6000;       // how long the page's animation runs; no second spin until it is over
const HOST_GONE_MS = 30000; // after this long without the host, someone else may take over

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
const seat = (uid, name) => ({ uid, name, ready: false, k: hexId(16) });   // k: this person's private way back in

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
      if (this.s && !this.s.asks) {       // a room made by version 1
        Object.assign(this.s, { asks: [], claims: [], pics: {}, runoff: null });
        for (const p of Object.values(this.s.people)) { p.ready = !!p.done; p.k ??= hexId(16); delete p.done; }
      }
    });
  }

  async create({ uid, name, title, set }) {
    if (this.s) return false;
    const pid = newId();
    this.s = {
      title: clean(title, LIMITS.title) || "Our wheel",
      stage: "add", host: pid, hostGone: 0,
      set: rules(set),
      people: { [pid]: seat(uid, clean(name, LIMITS.name) || "Host") },
      banned: [], gone: {}, entries: [], slices: [], spins: [], final: null,
      asks: [], claims: [], pics: {}, runoff: null, mix: null, last: Date.now(),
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
    server.serializeAttachment({ pid });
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
      if (m.t === "spin" || (m.t === "final" && this.s.final)) this.ctx.waitUntil(this.remember());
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
    const used = new Set([...this.s.entries, ...this.s.asks].map(e => e.img)), old = Date.now() - 3600e3;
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

  whoHas(k) { const p = this.s && Object.values(this.s.people).find(x => x.k === k); return p ? { name: p.name } : null; }
  // Someone opened their own private link: put them back in their seat, wherever they are now.
  async sitDown(k, uid) {
    const pid = this.s && Object.keys(this.s.people).find(p => this.s.people[p].k === k);
    if (!pid || this.s.banned.includes(uid)) return false;
    if (this.s.people[pid].uid === uid) return true;
    this.moveInto(this.seatOf(uid), pid, uid);
    await this.save();
    this.sendAll();
    return true;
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
  // One line for someone's list of recent wheels: who else is in it, and what was decided. Names only for people who are in it themselves.
  glimpse(uid) {
    const s = this.s, pid = s && this.seatOf(uid);
    return s && { with: pid ? Object.entries(s.people).filter(([p]) => p !== pid).map(([, p]) => p.name) : [], decided: (pid && s.final?.text) || null };
  }
  // Who else is in it, by account, for "people you've spun with". Only for someone who is in it themselves.
  company(uid) { return this.s && this.seatOf(uid) ? Object.values(this.s.people).map(p => p.uid).filter(x => x !== uid) : []; }
  // The same for several friends at once: who of them is already here.
  gathering(uid, friends) { return this.s && this.seatOf(uid) ? { title: this.s.title, here: friends.filter(f => this.seatOf(f)) } : null; }
  // For "Past wheels" and "People you've spun with": everyone here with an account gets one line for this wheel, with its latest result.
  async remember() {
    const s = this.s, ids = Object.values(s.people).map(p => p.uid), won = s.final?.text ?? s.spins.at(-1)?.text;
    if (!won) return;
    try {
      await this.env.DB.prepare(`INSERT INTO past (user, room, title, won, ts) SELECT id, ?, ?, ?, ? FROM users WHERE login IS NOT NULL AND id IN (${ids.map(() => "?").join(",")}) ON CONFLICT (user, room) DO UPDATE SET title = excluded.title, won = excluded.won, ts = excluded.ts`)
        .bind(s.code, s.title, won, Math.floor(Date.now() / 1000), ...ids).run();
    } catch (e) { console.error(e); }      // a missing line of history must never stop a spin
  }
  invitable(uid, friend) { return this.s && this.seatOf(uid) ? { title: this.s.title, here: !!this.seatOf(friend) } : null; }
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
      for (const a of s.asks) if (a.by === from) a.by = to;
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

  // ---- what one person sees: their own votes always, everyone's totals only once voting is over ----

  view(pid, online) {
    const s = this.s, open = s.stage === "spin", host = pid === s.host;
    return {
      title: s.title, stage: s.stage, set: s.set, me: pid, host: s.host, way: s.people[pid].k,
      hostGone: !online.has(s.host),
      people: Object.entries(s.people).map(([id, p]) => ({ id, name: p.name, on: online.has(id), ready: this.isReady(id) })),
      entries: s.entries.map(e => ({
        id: e.id, text: e.text, about: e.about, link: e.link, img: e.img, by: e.by, off: !!e.off, won: !!e.won, hand: e.hand, late: !!e.late,
        mine: e.by === pid, my: e.votes[pid] || 0, can: this.canVote(e, pid),
        ...(open ? { ...(s.even ? { up: 0, down: 0 } : tally(e)), w: this.weight(e), all: this.allIn(e), out: this.allOut(e), keep: !!e.keep } : {}),
      })),
      slices: open ? s.slices : [], runoff: s.runoff,
      asks: s.asks.filter(a => host || a.by === pid),
      claims: s.claims.filter(c => c.from === pid || this.mayAnswer(c, pid, online)),
      spins: s.spins, final: s.final,
      mix: s.mix?.who === pid ? { name: s.mix.name } : null,
    };
  }

  // ---- rules ----

  seatOf(uid) { return Object.keys(this.s.people).find(p => this.s.people[p].uid === uid); }
  isHost(pid) { return pid === this.s.host; }
  entry(id) { const e = this.s.entries.find(x => x.id === id); need(e, "That option is gone."); return e; }
  inPlay() { return this.s.entries.filter(e => !e.off && !e.won); }
  onWheel() { return this.s.runoff ? this.s.runoff.map(id => ({ id, w: 1 })) : this.inPlay().map(e => ({ id: e.id, w: this.weight(e) })); }
  // Alone, the wheel is yours to rig: your own options count, and several votes each. In a group it's one vote per option, and your own only if the setting says so.
  alone() { return Object.keys(this.s.people).length === 1; }
  ownOk() { return this.s.set.ownVotes || this.alone(); }
  canVote(e, pid) { return !e.off && (this.ownOk() || e.by !== pid); }
  // Everyone here wants it: whoever added it (unless they voted it down), and an upvote from each other person.
  allIn(e) {
    const s = this.s, here = Object.keys(s.people);
    return here.length > 1 && s.set.mode === "votes" && !s.even && !e.off && here.every(p => p === e.by ? !(e.votes[p] < 0) : e.votes[p] > 0);
  }
  // The opposite: everyone here voted against it, whoever added it aside.
  allOut(e) {
    const s = this.s, rest = Object.keys(s.people).filter(p => p !== e.by);
    return !this.alone() && rest.length > 0 && s.set.mode === "votes" && !s.even && rest.every(p => e.votes[p] < 0);
  }
  // With the setting on, those sit out by themselves. If that would leave fewer than two options, all stay and the host decides.
  dropOuts() {
    const s = this.s;
    if (!s.set.dropOuts || s.stage !== "spin" || s.runoff) return;
    const out = this.inPlay().filter(e => !e.keep && this.allOut(e));
    if (!out.length || this.inPlay().length - out.length < 2) return;
    for (const e of out) { e.off = true; e.byVotes = true; }
    this.cut();
    this.tell(out.length > 1 ? say`Everyone voted against ${out.length} options, so they sit this one out.` : say`Everyone voted against ${out[0].text}, so it sits this one out.`);
  }
  // Someone new sat down. If the person who was here alone has votes on their own options, they are asked what to do with them.
  joined(pid) {
    const s = this.s, before = Object.keys(s.people).filter(p => p !== pid);
    if (before.length !== 1) return;
    const [who] = before;
    const own = s.entries.filter(e => e.by === who && e.votes[who]);
    if (own.length && !s.set.ownVotes) {     // with that setting on, these votes are allowed anyway
      if (s.set.mode === "hand") for (const e of own) delete e.votes[who];       // votes don't count here, so there's nothing to ask
      else s.mix = { who, name: s.people[pid].name };
    }
    for (const e of s.entries) if (e.by !== who && e.votes[who]) e.votes[who] = Math.sign(e.votes[who]);
    this.cut();
  }
  canVoteAtAll(pid) { return this.s.entries.some(e => this.canVote(e, pid)); }
  // Ready means "I'm finished with this step". With nothing to vote on, there is nothing to wait for.
  isReady(pid) { return this.s.people[pid].ready || (this.s.stage === "vote" && !this.canVoteAtAll(pid)); }
  allReady(on) { for (const p of Object.values(this.s.people)) p.ready = on; }
  weight(e) {
    if (this.s.set.mode === "hand") return e.hand;
    if (this.s.even) return 1;
    const { up, down } = tally(e);
    return weightOf(up, down, this.s.set.strength);
  }
  cut() { this.s.slices = this.s.stage === "spin" ? cutWheel(this.onWheel()) : []; }
  // The host answers "I was here before"; if the host is the one missing, anyone else here can.
  mayAnswer(c, pid, online = this.online()) { return pid !== c.from && (this.isHost(pid) || (!online.has(this.s.host) && online.has(pid))); }

  makeEntry(it, pid) {
    const about = clean(it?.about, LIMITS.about), link = it?.link ? cleanLink(it.link) : null, img = this.s.pics[it?.img]?.by === pid ? it.img : null;
    return { id: newId(), text: clean(it?.text, LIMITS.text), by: pid, votes: {}, hand: handWeight(it?.w), ...(about ? { about } : {}), ...(link ? { link } : {}), ...(img ? { img } : {}) };
  }
  taken(text, but) { return this.s.entries.some(e => e !== but && sameText(e.text, text)); }
  full(pid) { return this.s.entries.length >= LIMITS.entries || this.s.entries.filter(e => e.by === pid).length >= LIMITS.perPerson; }
  // An option joins after adding closed: anyone who had finished voting is asked to look again.
  letIn(e) {
    const s = this.s;
    e.late = true;
    s.entries.push(e);
    if (s.stage === "vote") for (const p of Object.keys(s.people)) if (this.canVote(e, p)) s.people[p].ready = false;
    this.cut();
    this.tell(s.stage === "vote" ? say`New option: ${e.text}. Vote on it, then submit again.` : say`New option on the wheel: ${e.text}.`);
  }
  takeOut(e) {
    const s = this.s;
    s.entries = s.entries.filter(x => x !== e);
    s.asks = s.asks.filter(a => a.e !== e.id);
    this.offRunoff(e.id);
    this.cut();
  }
  offRunoff(id) { const s = this.s; if (s.runoff) { s.runoff = s.runoff.filter(x => x !== id); if (s.runoff.length < 2) s.runoff = null; } }
  goTo(to, keepReady) {
    const s = this.s, from = s.stage;
    s.stage = to; s.runoff = null;
    if (to === "vote") s.even = false; else if (to === "spin" && from === "add") s.even = true;   // the vote was skipped: earlier votes are kept, but don't count
    // Voting opens again: what the votes took off can be voted on again, and the host's "keep it" is asked anew.
    if (to !== "spin") for (const e of s.entries) { if (e.byVotes) e.off = false; delete e.byVotes; delete e.keep; }
    if (!keepReady) this.allReady(to === "spin");
    if (to === "add") {                    // adding is open again, so waiting requests have their answer
      for (const a of s.asks) {
        if (a.kind === "add" && !this.taken(a.item.text) && !this.full(a.by)) s.entries.push(a.item);
        if (a.kind === "remove") s.entries = s.entries.filter(e => e.id !== a.e);
      }
      s.asks = [];
    }
    this.cut();
    if (from !== to) this.tell({ add: "Back to adding options.", vote: "Voting is open.", spin: "The wheel is ready." }[to]);
    if (to === "spin") this.dropOuts();
  }
  drop(pid) {
    const s = this.s;
    if (s.mix?.who === pid) { for (const e of s.entries) if (e.by === pid) delete e.votes[pid]; s.mix = null; this.cut(); }   // left without answering
    delete s.people[pid];
    if (this.alone()) s.mix = null;
    s.asks = s.asks.filter(a => a.by !== pid);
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
    const s = this.s, late = s.stage !== "add";
    need(!late || this.isHost(pid), "Adding is closed. Send it to the host as a late option.");
    const items = (Array.isArray(m.items) ? m.items : []).slice(0, LIMITS.perPerson);
    if (items.length === 1 && items[0]?.link) need(cleanLink(items[0].link), BAD_LINK);
    let twice = 0, over = 0;
    for (const it of items) {
      const e = this.makeEntry(it, pid);
      if (!e.text) continue;
      if (this.taken(e.text)) { twice++; continue; }
      if (this.full(pid)) { over++; continue; }
      if (late) this.letIn(e); else s.entries.push(e);
    }
    if (over) return over > 1 ? say`The list is full, so ${over} were left out.` : "The list is full, so one was left out.";
    if (twice) return items.length === 1 ? "That's already on the list. You can upvote it when voting opens." : say`${twice} already on the list, so not added again.`;
  },
  edit(m, pid) {
    const e = this.entry(m.id), text = clean(m.text, LIMITS.text);
    need(this.isHost(pid) || (e.by === pid && this.s.stage === "add"), "Only the host can change it now.");
    need(text, "It needs a name.");
    need(!this.taken(text, e), "That's already on the list.");
    if (m.link) need(cleanLink(m.link), BAD_LINK);
    const fresh = m.img && m.img !== e.img;
    if (fresh) need(this.s.pics[m.img]?.by === pid, "That picture didn't arrive. Try again.");
    e.text = text;                         // nothing changes until everything is checked
    if (m.link) e.link = cleanLink(m.link); else delete e.link;
    if ("about" in m) { e.about = clean(m.about, LIMITS.about); if (!e.about) delete e.about; }
    if (m.img === null) delete e.img;
    else if (fresh) e.img = m.img;
  },
  remove(m, pid) {
    const e = this.entry(m.id);
    need(this.isHost(pid) || this.s.stage === "add", "Ask the host to remove it now that adding is closed.");
    need(e.by === pid || this.isHost(pid), "Only the person who added it, or the host, can remove it.");
    this.takeOut(e);
  },
  bench(m, pid) {
    const e = this.entry(m.id);
    need(this.isHost(pid) || (e.by === pid && this.s.stage === "add"), "Only the host can sit it out now.");
    if (m.off && this.s.stage !== "add") need(this.inPlay().filter(x => x !== e).length > 1, "The wheel needs at least two options.");
    e.off = !!m.off; delete e.byVotes;
    if (!e.off && this.allOut(e)) e.keep = true;      // brought back in spite of the votes
    if (e.off) this.offRunoff(e.id);
    this.cut();
  },
  // "Everyone's against it. Drop it?" No: it stays on the wheel, and isn't asked about again this round.
  keep(m, pid) { hostOnly(this, pid); this.entry(m.id).keep = true; },
  // Late changes: anyone can ask, the host decides.
  ask(m, pid) {
    const s = this.s;
    need(s.stage !== "add", "Adding is open, so you can do that yourself.");
    need(s.asks.filter(a => a.by === pid).length < LIMITS.asks, "The host has plenty from you already. Wait for an answer first.");
    if (m.kind === "add") {
      if (m.link) need(cleanLink(m.link), BAD_LINK);
      const item = this.makeEntry(m, pid);
      need(item.text, "It needs a name.");
      need(!this.taken(item.text) && !s.asks.some(a => a.kind === "add" && sameText(a.item.text, item.text)), "That's already on the list, or waiting for the host.");
      need(!this.full(pid), "The list is full.");
      s.asks.push({ id: newId(), kind: "add", by: pid, text: item.text, img: item.img, item });
    } else {
      const e = this.entry(m.id);
      need(e.by === pid, "You can only ask to remove what you added.");
      need(!s.asks.some(a => a.e === e.id), "You've already asked.");
      s.asks.push({ id: newId(), kind: "remove", by: pid, text: e.text, e: e.id });
    }
    this.noteTo(s.host, say`${s.people[pid].name} has a request for you.`);
    return "Sent to the host.";
  },
  unask(m, pid) { this.s.asks = this.s.asks.filter(a => a.id !== m.id || a.by !== pid); },
  answer(m, pid) {
    hostOnly(this, pid);
    const s = this.s, a = s.asks.find(x => x.id === m.id);
    need(a, "That request is gone.");
    if (m.ok && a.kind === "add") {
      need(!this.taken(a.item.text), "That's already on the list.");
      need(!this.full(a.by), "The list is full.");
    }
    s.asks = s.asks.filter(x => x !== a);
    if (!m.ok) return void this.noteTo(a.by, a.kind === "add" ? say`The host said no to adding ${a.text}.` : say`The host said no to removing ${a.text}.`);
    if (a.kind === "add") {
      // From the wheel, the host can also send everyone back to vote on it. Votes already cast stay.
      if (m.vote && s.stage === "spin" && s.set.mode === "votes") this.goTo("vote", true);
      this.letIn(a.item);
    } else {
      this.takeOut(this.entry(a.e));
      this.tell(say`${a.text} was taken off the list.`);
    }
  },
  vote(m, pid) {
    const e = this.entry(m.id);
    need(this.s.stage === "vote", "Voting is closed.");
    need(this.canVote(e, pid), "You can't vote on your own option in this room.");
    if (Number.isInteger(m.v) && m.v && Math.abs(m.v) <= (this.alone() ? LIMITS.aloneVotes : 1)) e.votes[pid] = m.v; else delete e.votes[pid];
  },
  // The answer to "you voted on your own options, keep those votes?" Keeping them gives everyone the same right.
  mix(m, pid) {
    const s = this.s;
    need(s.mix?.who === pid, "That's settled already.");
    s.mix = null;
    if (m.keep) {
      s.set.ownVotes = true;
      this.tell("Everyone can vote on their own options now.");
    } else {
      for (const e of s.entries) if (e.by === pid) delete e.votes[pid];
      this.tell(say`${s.people[pid].name} took their votes off their own options.`);
    }
    this.cut();
  },
  ready(m, pid) { this.s.people[pid].ready = !!m.on; },
  // Only the host moves the room on, whether or not everyone is ready.
  stage(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    need(["add", "vote", "spin"].includes(m.to), "Unknown step.");
    if (m.to !== "add") need(this.inPlay().length > 1, "Add at least two options first.");
    if (m.to === "vote") {
      need(s.set.mode === "votes", "The odds are set by hand in this room, so there's no vote.");
      need(Object.keys(s.people).some(p => this.canVoteAtAll(p)), "There's nothing anyone here can vote on yet. Add more options, or let people vote on their own in the settings.");
    }
    if (m.to === "spin" && s.stage === "vote") for (const p of Object.keys(s.people)) s.people[p].ready = this.isReady(p);
    this.goTo(m.to, m.to === "spin" && s.stage === "vote");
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
      if (v === "hand" && s.stage === "vote") this.goTo("add");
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
    need(this.isHost(pid) || this.isReady(pid), "Say you're ready first.");
    need(this.onWheel().length > 1, "The wheel needs at least two options.");
    need(!s.spins.length || now - s.spins.at(-1).ts > SPIN_MS, "It's still spinning.");
    this.cut();                            // a fresh shuffle every time; the shares stay the same
    const { e: id, at } = land(s.slices), e = this.entry(id);
    const { up, down } = s.even || s.runoff ? { up: 0, down: 0 } : tally(e), share = s.slices.reduce((n, x) => n + (x.e === id ? x.f : 0), 0);
    const spin = { id: newId(), e: id, text: e.text, by: s.people[pid].name, ts: now, share, of: this.onWheel().length, up, down, all: this.allIn(e), ...(s.runoff ? { run: s.runoff.length } : {}) };
    this.lastSpin = { id: spin.id, at, slices: s.slices };
    s.spins = [...s.spins, spin].slice(-LIMITS.spins);
    s.final = s.runoff ? { e: id, text: e.text } : null;      // a runoff exists to decide, so it does
    if (s.set.dropWinners && !s.runoff) { e.won = true; this.cut(); }
  },
  // A temporary wheel made of past results and options everyone wants, all with the same odds. The full wheel waits underneath.
  runoff(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    need(s.stage === "spin", "The wheel isn't ready yet.");
    need(!s.spins.length || Date.now() - s.spins.at(-1).ts > SPIN_MS, "It's still spinning.");
    if (m.ids) {
      const ids = [...new Set(Array.isArray(m.ids) ? m.ids : [])].filter(id => s.entries.some(e => e.id === id && !e.off && (s.spins.some(x => x.e === id) || this.allIn(e))));
      need(ids.length > 1, "A runoff needs at least two options.");
      s.runoff = ids;
      this.tell(say`Runoff between ${ids.length} options, all with equal odds.`);
    } else s.runoff = null;
    s.final = null;
    this.cut();
  },
  // Any result so far, not only the newest.
  final(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    if (m.e === null) { s.final = null; return; }
    const it = s.spins.find(x => x.e === m.e);
    need(it, "Spin first.");
    s.final = { e: it.e, text: it.text };
    this.tell(say`It's decided: ${it.text}.`);
  },
  back(m, pid) {
    hostOnly(this, pid);
    for (const e of this.s.entries) delete e.won;
    this.cut();
  },
  again(m, pid) {
    const s = this.s;
    hostOnly(this, pid);
    for (const e of s.entries) { e.votes = {}; delete e.won; delete e.late; }
    Object.assign(s, { spins: [], final: null, mix: null });
    this.goTo("add");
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
  leave(m, pid) {
    for (const ws of this.ctx.getWebSockets(pid)) ws.close(4001, "left");
    this.s.gone[this.s.people[pid].uid] = pid;
    this.drop(pid);
  },
};
