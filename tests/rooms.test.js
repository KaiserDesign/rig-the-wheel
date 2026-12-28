// Plays whole rooms against a running copy (npm run dev), with several people connected at once.
import assert from "node:assert/strict";
import WebSocket from "ws";
if (!/^https?:\/\//.test(process.argv[2] || "")) { console.error("Say which copy to test, for example http://127.0.0.1:8795. The test makes accounts and wheels there."); process.exit(1); }
const BASE = process.argv[2];
const near = /localhost|127\.0\.0\.1/.test(BASE), wait = (ms) => new Promise(r => setTimeout(r, near || ms > 1000 ? ms : ms * 6));      // the live site answers over the internet, so give it longer
let n = 0; const ok = (name) => console.log(`ok ${++n} ${name}`);

class Person {
  jar = "";
  async api(path, body, headers = {}) {
    const r = await fetch(`${BASE}/api/${path}`, body === undefined ? { headers: { cookie: this.jar } } : { method: "POST", headers: { "content-type": "application/json", origin: BASE, cookie: this.jar, ...headers }, body: JSON.stringify(body) });
    const c = r.headers.get("set-cookie"); if (c) { this.jar = c.split(";")[0]; this.setCookie = c; }
    return { status: r.status, ...(await r.json()) };
  }
  async pic(code, bytes) { const r = await fetch(`${BASE}/api/room/${code}/pic`, { method: "POST", headers: { origin: BASE, cookie: this.jar, "content-type": "image/jpeg" }, body: bytes }); return { status: r.status, ...(await r.json()) }; }
  async see(path) { const r = await fetch(`${BASE}/api/${path}`, { headers: { cookie: this.jar } }); return { status: r.status, type: r.headers.get("content-type"), size: (await r.arrayBuffer()).byteLength }; }
  static async named(name) { const p = new Person(); p.name = name; await p.api("name", { name }); return p; }
  join(code, headers = {}) {
    this.code = code; this.notes = []; this.spins = []; this.chat = []; this.closed = null;
    const ws = this.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/room/${code}/ws`, { headers: { cookie: this.jar, origin: BASE, ...headers } });
    ws.on("message", (d) => { this.got = (this.got || 0) + 1; const m = JSON.parse(d); if (m.t === "state") this.s = m.s; if (m.t === "note") this.notes.push(m.text); if (m.t === "spin") this.spins.push(m); if (m.t === "chat") this.chat = m.all; if (m.t === "said") this.chat.push(m.c); });
    ws.on("close", (c) => { this.closed = c; });
    return new Promise((res, rej) => { ws.on("open", () => wait(150).then(res)); ws.on("error", rej); });
  }
  // Here: a moment. On the live site: until the answer is back, then as long again for the others to have it.
  async do(m) {
    this.notes = []; const before = this.got, from = Date.now(); this.ws.send(JSON.stringify(m));
    if (near) await wait(120); else { while (this.got === before && Date.now() - from < 2000) await new Promise(r => setTimeout(r, 20)); await new Promise(r => setTimeout(r, Math.max(600, Date.now() - from))); }
    return this.notes[0];
  }
  e(text) { return this.s.entries.find(x => x.text === text); }
  person(name) { return this.s.people.find(p => p.name === name); }
  heard(re) { return this.chat.some(c => re.test(c.text)); }
}
const key = (c) => c.repeat(64);
const jpeg = (size) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff]); return b; };
const room = async (host, ...others) => { const { code } = await host.api("room", { title: "T" }); for (const p of [host, ...others]) await p.join(code); return code; };

// --- a room of ten ---
const all = await Promise.all(Array.from({ length: 10 }, (_, i) => Person.named("P" + i))), [host, b, c] = all;
const { code } = await host.api("room", { title: "Dinner <b>tonight</b>" });
assert.match(code, /^[a-z2-9]{8}$/);
for (const p of all) await p.join(code);
assert.equal(host.s.people.length, 10);
for (const [i, p] of all.entries()) await p.do({ t: "add", items: [{ text: "E" + i }] });
assert.equal(c.s.entries.length, 10); ok("ten people join one room and everyone sees all ten entries");

assert.match(await b.do({ t: "add", items: [{ text: "  e0 " }] }), /already on the list/); ok("the same entry can't be added twice");
assert.match(await b.do({ t: "stage", to: "spin" }), /Only the host/); assert.match(await host.do({ t: "stage", to: "vote" }), /Unknown step/);
assert.match(await b.do({ t: "remove", id: b.e("E0").id }), /Only the person/); ok("guests can't run the room or remove others' entries");

for (const p of all.slice(0, 8)) await p.do({ t: "ready", on: true });
assert.equal(c.s.stage, "add"); assert.deepEqual(host.s.people.filter(p => !p.ready).map(p => p.name), ["P8", "P9"]); assert.equal(c.s.people.filter(p => p.ready).length, 8);
ok("everyone sees who is ready, and being ready moves nobody on");

assert.match(await b.do({ t: "vote", id: b.e("E1").id, v: 1 }), /your own/); ok("no voting on your own entry by default");
for (const p of all) if (p !== host) await p.do({ t: "vote", id: p.e("E0").id, v: 1 });
await b.do({ t: "vote", id: b.e("E2").id, v: -1 }); await host.do({ t: "vote", id: host.e("E2").id, v: -1 });
await b.do({ t: "vote", id: b.e("E2").id, v: 99 }); await b.do({ t: "vote", id: b.e("E2").id, v: -1 });
for (const p of [c, host]) { assert.equal(p.e("E0").up, undefined); assert.ok(!/"(w|up|down|all|out)"/.test(JSON.stringify(p.s.entries))); assert.deepEqual(p.s.slices.map(x => x.f), Array(10).fill(0.1)); } ok("votes are cast while the list is open, and stay secret, from the host too: the wheel shows ten equal slices");
for (const p of all.slice(0, 9)) await p.do({ t: "ready", on: true });
await all[9].do({ t: "ready", on: true }); assert.equal(host.s.stage, "add"); await all[9].do({ t: "ready", on: false });
await host.do({ t: "stage", to: "spin" }); assert.equal(host.s.stage, "spin"); assert.ok(all.every(p => p.heard(/Voting is closed/))); assert.match(await b.do({ t: "vote", id: b.e("E3").id, v: 1 }), /Voting is closed/); ok("the wheel waits for the host, who can go on without someone; everyone is told, and voting is over");
assert.deepEqual([c.e("E0").w, c.e("E2").w, c.e("E5").w], [10, 1 / 3, 1]);
const share = c.s.slices.filter(x => x.e === c.e("E0").id).reduce((t, x) => t + x.f, 0);
assert.ok(Math.abs(share - 10 / (10 + 1 / 3 + 8)) < 1e-9); ok("nine upvotes weigh 10x, two downvotes a third, and the wheel matches");

assert.match(await b.do({ t: "spin" }), /Only the host spins/);
await host.do({ t: "set", key: "spinBy", value: "any" });
assert.match(await all[9].do({ t: "spin" }), /ready first/); ok("only the host spins by default; opened up mid-game, only people who are ready can");
const before1 = JSON.stringify(b.s.slices);
await b.do({ t: "spin" }); await wait(150);
assert.ok(all.every(p => p.spins.length === 1 && p.spins[0].at === host.spins[0].at && p.s.spins[0].e === host.s.spins[0].e)); ok("all ten see the same spin land on the same result");
assert.notEqual(JSON.stringify(b.spins[0].slices), before1); ok("the wheel shuffles itself for the spin");
assert.match(await c.do({ t: "spin" }), /still spinning/); ok("no second spin while the first is turning");
const won = host.s.spins[0].e;
const s1 = host.s.spins[0], cutFor = b.spins[0].slices.filter(x => x.e === won).reduce((t, x) => t + x.f, 0);
assert.ok(Math.abs(s1.share - cutFor) < 1e-9 && s1.of === 10); ok("a result remembers the odds it had when it won");
assert.equal(c.s.final.e, won); assert.equal(c.s.spins[0].n, 1); ok("every spin has a winner, and everyone gets it with its number");
await host.do({ t: "bench", id: host.e("E5").id, off: true });
assert.ok(!host.s.slices.some(x => x.e === host.e("E5").id) && host.e("E5")); ok("an entry can sit out without being deleted");

// --- chat ---
await c.do({ t: "say", text: "  hey, <i>can we go back?</i> " });
assert.ok(all.every(p => p.chat.at(-1).text === "hey, <i>can we go back?</i>" && p.chat.at(-1).name === "P2")); ok("a chat message reaches everyone");
let slow; for (let i = 0; i < 8; i++) slow = await c.do({ t: "say", text: "spam" + i }) || slow; assert.match(slow, /Slow down/); ok("chat can't be flooded");

// --- once voting is closed, the host goes back a stage; and what a result, a removal and a change of mind do ---
assert.match(await b.do({ t: "add", items: [{ text: "Late" }] }), /Adding is closed/); assert.match(await host.do({ t: "add", items: [{ text: "Late" }] }), /Adding is closed/); assert.match(await b.do({ t: "remove", id: b.e("E1").id }), /Only the host/); assert.match(await b.do({ t: "bench", id: b.e("E1").id, off: true }), /Only the host/);
for (const old of ["ask", "answer", "final", "again", "leave"]) await b.do({ t: old, id: b.e("E1").id }); assert.ok(b.closed === null && c.s.stage === "spin" && !c.s.asks); ok("nothing is added late, by anyone, and what the page no longer asks for does nothing");
assert.match(await b.do({ t: "unspin", id: b.s.spins[0].id }), /Only the host/); assert.match(await host.do({ t: "unspin", id: host.s.spins[0].id }) || "still spinning", /still spinning/);
await wait(6100); if (host.s.spins.length) await host.do({ t: "unspin", id: host.s.spins[0].id }); assert.ok(!c.s.spins.length && !c.s.final); await host.do({ t: "spin" }); assert.equal(c.s.spins[0].n, 2); ok("the host takes a result out, and the next spin keeps counting");
await host.do({ t: "stage", to: "add" }); assert.equal(c.s.final, null); assert.equal(c.s.spins.length, 1); assert.equal(c.e("E0").my, 1); assert.ok(c.s.people.every(p => !p.ready)); await b.do({ t: "ready", on: true }); host.notes = []; await b.do({ t: "vote", id: b.e("E3").id, v: 1 }); assert.ok(!host.person("P1").ready && host.notes.some(n => /P1 went back to change something/.test(n)));
await b.do({ t: "ready", on: true }); host.notes = []; await b.do({ t: "ready", on: false }); assert.ok(host.notes.some(n => /P1 went back/.test(n))); await b.do({ t: "ready", on: true }); await b.do({ t: "add", items: [{ text: "One more" }] }); assert.ok(!host.person("P1").ready && c.e("One more")); await b.do({ t: "ready", on: true }); await b.do({ t: "add", items: [{ text: "One more" }] }); assert.ok(host.person("P1").ready); ok("going back keeps results and votes; changing something takes your ready back and tells the host, a change that was refused doesn't");
await b.do({ t: "ready", on: false });

// --- links and pictures ---
assert.match(await b.do({ t: "add", items: [{ text: "Bad", link: "javascript:alert(1)" }] }), /link doesn't look right/); assert.ok(!b.e("Bad"));
for (const bad of ["http://a:b@x.com", "ftp://x.com", "nodots", "data:text/html,x"]) assert.match(await b.do({ t: "add", items: [{ text: "Bad", link: bad }] }), /link/); ok("only ordinary web links are accepted");
assert.equal((await b.pic(code, new TextEncoder().encode("<svg onload=alert(1)>"))).error, "not_a_picture"); assert.equal((await b.pic(code, jpeg(800000))).status, 413); ok("things that aren't pictures, or are too big, are refused");
const pic = await b.pic(code, jpeg(5000)); assert.equal(pic.status, 201);
await b.do({ t: "add", items: [{ text: "Pictured", img: pic.id, link: "https://maps.google.com/?q=zippos" }] }); await c.do({ t: "add", items: [{ text: "Thief", img: pic.id }] });
assert.deepEqual(await c.see(`room/${code}/pic/${c.e("Pictured").img}`), { status: 200, type: "image/jpeg", size: 5000 }); assert.equal(c.e("Thief").img, undefined);
const outsider = await Person.named("Out"); assert.equal((await outsider.see(`room/${code}/pic/${pic.id}`)).status, 404); assert.equal((await outsider.pic(code, jpeg(100))).status, 409); ok("one picture and one link per option; people outside the room can't see or send any");
assert.match(await b.do({ t: "edit", id: b.e("Pictured").id, text: "Half done", img: "nopicture" }), /didn't arrive/); await c.do({ t: "ready", on: true }); await c.do({ t: "ready", on: false }); assert.ok(c.e("Pictured") && !c.e("Half done")); ok("a refused edit changes nothing");
await b.do({ t: "edit", id: b.e("Pictured").id, text: "Pictured", link: "", img: null }); assert.ok(!c.e("Pictured").link && !c.e("Pictured").img); assert.match(await c.do({ t: "edit", id: c.e("Pictured").id, text: "x" }), /Only the host/); ok("the person who added it can change or clear them; others can't");
{ const w = await Person.named("Wes"), v = await Person.named("Vi"), rc = await room(w, v), said = { t: "add", items: [{ text: "Lucali", about: "  Best \n\n\n\n thin   crust " + "x".repeat(400) }] };
  await v.do(said); assert.equal(w.e("Lucali").about.length, 300); assert.ok(w.e("Lucali").about.startsWith("Best\n\nthin crust x")); await v.do({ t: "add", items: [{ text: "Tall", about: "l\n".repeat(60) }] }); assert.equal(w.e("Tall").about.split("\n").length, 20); await v.do({ t: "remove", id: v.e("Tall").id });
  await v.do({ t: "edit", id: v.e("Lucali").id, text: "Lucali" }); assert.equal(w.e("Lucali").about.length, 300); await v.do({ t: "edit", id: v.e("Lucali").id, text: "Lucali", about: "Cash only" }); assert.equal(w.e("Lucali").about, "Cash only");
  await v.do({ t: "edit", id: v.e("Lucali").id, text: "Lucali", about: "" }); assert.equal(w.e("Lucali").about, undefined); await w.do({ t: "add", items: [{ text: "Tacos" }] }); await w.do({ t: "stage", to: "spin" });
  assert.match(await v.do({ t: "edit", id: v.e("Lucali").id, text: "Lucali", about: "late" }), /Only the host/); await w.do({ t: "stage", to: "add" }); await v.do({ t: "add", items: [{ text: "Sushi", about: "Half price on Fridays" }] }); assert.equal(v.e("Sushi").about, "Half price on Fridays");
  await w.do({ t: "add", items: Array.from({ length: 20 }, (_, i) => ({ text: i + "n".repeat(78), about: "é\"".repeat(150), link: "https://a.com/" + "p".repeat(580) })) }); assert.equal(v.s.entries.length, 23); assert.equal(w.closed, null); ok("a description is kept, trimmed to 300, changed or cleared by its owner; twenty full options fit in one message"); }

// --- leaving, coming back, being removed ---
const own = b.e("Pictured").id, before = b.s.me; b.ws.close(); await wait(150); await b.join(code);
assert.equal(b.s.me, before);
assert.match(await b.do({ t: "vote", id: own, v: 1 }), /your own/); ok("leaving and rejoining doesn't give a second vote");
await host.do({ t: "kick", id: c.s.me }); await wait(150); assert.equal(c.closed, 4003); await c.join(code).catch(() => {}); await wait(200); assert.equal(c.closed, 4003); ok("a removed person can't walk back in");
assert.equal((await new Person().api("return", { code, key: c.s.way })).error, "no_room"); ok("a removed person's private link stops working");
const spy = await Person.named("Spy"); await spy.join(code, { "x-sway-user": "fake" }); assert.equal(spy.s.people.filter(p => p.name === "Spy").length, 1); ok("a forged identity header is ignored");
assert.ok(!JSON.stringify(spy.s).includes('"uid"') && all.every(p => p === spy || !JSON.stringify(spy.s).includes(p.s.way))); ok("nobody is sent anyone else's private id or way back");
await assert.rejects(spy.join(code, { origin: "https://evil.example" })); ok("another website can't open a connection");
await assert.rejects(spy.join("aaaaaaaa")); assert.equal((await spy.api("room/aaaaaaaa")).error, "no_room"); ok("a wrong code opens nothing");
await spy.join(code); await spy.do({ t: "constructor" }); spy.ws.send("{bad"); spy.ws.send("null"); await wait(100); assert.equal(spy.closed, null); ok("nonsense messages are ignored");

// --- a phone forgets who you are ---
const [h1, m1, m2] = await Promise.all(["Host", "Mia", "Max"].map(x => Person.named(x))), rc = await room(h1, m1, m2);
await h1.do({ t: "add", items: [{ text: "h" }] }); await m1.do({ t: "add", items: [{ text: "m" }] });
await m1.do({ t: "vote", id: m1.e("h").id, v: 1 }); await m1.do({ t: "ready", on: true });
const seat = m1.s.me, way = m1.s.way; m1.ws.close(); await wait(100);
const fresh = new Person(), asked = await fresh.api("return", { code: rc, key: way, ask: true }); assert.deepEqual(asked, { status: 200, name: "Mia", title: "T", mine: false, account: false }); assert.equal(fresh.jar, ""); ok("asking whose link it is changes nothing, and tells only the name everyone on the wheel sees");
assert.equal((await fresh.api("return", { code: rc, key: way })).name, "Mia"); await fresh.join(rc);
assert.ok(fresh.s.me === seat && fresh.e("h").my === 1 && fresh.e("m").mine && fresh.person("Mia").ready && fresh.s.stage === "add" && fresh.s.people.length === 3); ok("cookies gone halfway: the private link brings back the same place, votes, options and ready state");
assert.equal((await new Person().api("return", { code: rc, key: "0".repeat(32) })).error, "no_room"); assert.equal((await new Person().api("return", { code: rc, key: "zzzz9999" })).error, "no_room"); assert.match(way, /^[a-z2-9]{8}$/); ok("a guessed private link opens nothing");
fresh.ws.close(); await wait(100);
const lost = await Person.named("Mia"); await lost.join(rc); assert.notEqual(lost.s.me, seat);
await lost.do({ t: "vote", id: lost.e("m").id, v: 1 });
const away = async (p) => (await p.api("absent", { code: rc })), take = (p, id) => p.api("absent", { code: rc, id });
assert.deepEqual([(await away(lost)).seated, (await away(lost)).away], [true, [{ id: seat, name: "Mia" }]]); assert.deepEqual([(await away(new Person())).seated, (await away(new Person())).away.length], [false, 1]); assert.equal((await new Person().api("absent", { code: "aaaaaaaa" })).error, "no_room");
for (const id of [h1.s.me, m2.s.me, "nobody"]) assert.equal((await take(lost, id)).error, "still_here"); assert.equal((await take(lost, seat)).name, "Mia"); await wait(150); await lost.join(rc);
assert.ok(lost.s.me === seat && lost.e("h").my === 1 && lost.s.people.length === 3 && lost.e("m").my === 0); assert.ok(m2.heard(/Mia is back, on another device/)); ok("without the link, someone new sees who is away and can say that was them: one place, one vote, and everyone reads it");
h1.ws.close(); await wait(100); assert.deepEqual((await away(new Person())).away, []); assert.equal((await take(new Person(), h1.s.me)).error, "still_here"); await h1.join(rc); ok("the host's place can never be taken that way");
{ const own = await Person.named("Ines"), rr = await room(own); const acc = await Person.named("Abe"); await acc.api("signup", { login: "abe" + Date.now().toString(36), key: key("a") }); await acc.join(rr); const seatOfAcc = acc.s.me; acc.ws.close(); await wait(100);
  assert.deepEqual((await new Person().api("absent", { code: rr })).away, []); assert.ok((await new Person().api("absent", { code: rr, id: seatOfAcc })).error); ok("someone with an account isn't on that list, and their place can't be taken: they log in"); }

// --- the log: everything that happens, with the time ---
{
  const h = await Person.named("Hui"), g = await Person.named("Gil"), r = await h.api("room", { title: "Log" }); await h.join(r.code); await g.join(r.code); assert.ok(h.heard(/Hui started this wheel/) && h.heard(/Gil joined/));
  await h.do({ t: "add", items: [{ text: "x" }, { text: "y" }, { text: "z" }] });
  for (const [k, value, re] of [["strength", "strong", /Vote multiplier: 3×/], ["drop", "all", /everyone else votes against/], ["dropWinners", true, /Each winner comes off/], ["dropWinners", false, /Winners stay/], ["spinBy", "any", /Anyone who's ready/], ["title", "Dinner", /called Dinner now/]]) { await h.do({ t: "set", key: k, value }); assert.ok(g.heard(re), k); }
  const lines = g.chat.length; await h.do({ t: "set", key: "strength", value: "strong" }); assert.equal(g.chat.length, lines); await h.do({ t: "stage", to: "spin" }); await h.do({ t: "bench", id: h.e("z").id, off: true }); assert.ok(g.heard(/z sits this one out/)); assert.equal(g.e("z").offBy, h.s.me); await h.do({ t: "bench", id: h.e("z").id, off: false }); assert.ok(g.heard(/z is back/));
  await h.do({ t: "spin" }); const line = g.chat.at(-1); assert.match(line.text, /^Spin 1, by Hui: [xyz] won\.$/); assert.ok(line.spin === g.s.spins[0].id && line.q && line.ts > 1e12 && g.chat.every(c => c.ts)); await wait(6100); await h.do({ t: "host", id: g.s.me }); assert.ok(h.heard(/Gil is hosting now/)); ok("the log has who came, every setting that changed, items sitting out, spins and their winner, and a new host, all with the time");
  g.ws.close(); await wait(300); await g.join(r.code); assert.ok(!h.heard(/Gil left/)); g.ws.close(); await new Promise(r => setTimeout(r, 10800)); assert.ok(h.heard(/Gil left/)); await g.join(r.code); assert.ok(h.heard(/Gil is back/)); ok("loading the page again isn't leaving; staying away is, and coming back is said too");
}
// --- what the others can ask of the host ---
{
  const [h, i, j] = await Promise.all(["Hal", "Ida", "Jo"].map(Person.named)); await room(h, i, j); await h.do({ t: "add", items: [{ text: "x" }, { text: "y" }, { text: "z" }] });
  assert.match(await i.do({ t: "ask", what: "spin" }), /isn't ready/); await h.do({ t: "stage", to: "spin" });
  await i.do({ t: "ask", what: "spin" }); await j.do({ t: "ask", what: "spin" }); assert.deepEqual(h.s.wants, [{ what: "spin", by: [i.s.me, j.s.me] }]); assert.ok(h.heard(/Ida asks for a spin/)); await j.do({ t: "ask", what: "spin" }); assert.deepEqual(h.s.wants[0].by, [i.s.me]);
  assert.match(await h.do({ t: "ask", what: "spin" }), /You're the host/); assert.match(await i.do({ t: "ask", what: "toString" }), /Unknown/); assert.match(await i.do({ t: "ask", what: "runoff" }), /wouldn't change/); assert.match(await i.do({ t: "ask", what: "item", id: i.e("x").id }), /on the wheel already/); assert.match(await i.do({ t: "later", what: "spin" }), /Only the host/);
  await h.do({ t: "later", what: "spin" }); assert.deepEqual(j.s.wants, []); assert.ok(i.heard(/Hal says not now to a spin/));
  await h.do({ t: "bench", id: h.e("z").id, off: true }); await i.do({ t: "ask", what: "item", id: i.e("z").id }); assert.equal(h.s.wants.length, 1); await h.do({ t: "bench", id: h.e("z").id, off: false }); assert.deepEqual(h.s.wants, []);
  await j.do({ t: "ask", what: "add" }); await h.do({ t: "stage", to: "add" }); assert.deepEqual(h.s.wants, []); await h.do({ t: "stage", to: "spin" }); await j.do({ t: "ask", what: "spin" }); await h.do({ t: "kick", id: j.s.me }); assert.deepEqual(h.s.wants, []); ok("people ask for a spin, an item back or a step back; the host says yes by doing it, or not now, and nothing is asked twice");
}
// --- a runoff that would be the same wheel ---
{
  const h = await Person.named("Rae"), g = await Person.named("Rob"); await room(h, g); await h.do({ t: "add", items: [{ text: "x" }, { text: "y" }] }); assert.equal(h.s.runs, false); await h.do({ t: "stage", to: "spin" }); assert.equal(h.s.runs, "few");
  await h.do({ t: "stage", to: "add" }); for (const x of ["x", "y"]) await g.do({ t: "vote", id: g.e(x).id, v: 1 }); await h.do({ t: "stage", to: "spin" }); assert.equal(h.s.runs, "same"); assert.match(await h.do({ t: "runoff", ids: h.s.entries.map(e => e.id) }), /same wheel/); assert.equal(h.s.runoff, null); ok("two items, both wanted by everyone: a runoff would be the same wheel, so there is none");
}

// --- solo, odds by hand, winners dropped, runoff between results ---
// --- there and back ---
{
  const h = await Person.named("Eve"), g = await Person.named("Eli"), r = await h.api("room", { title: "" }); await h.join(r.code); await g.join(r.code);
  await h.do({ t: "add", items: [{ text: "x" }, { text: "y" }] }); await h.do({ t: "stage", to: "spin" }); assert.deepEqual([h.e("x").w, h.e("y").w], [1, 1]); ok("nobody voted: equal odds");
  await h.do({ t: "stage", to: "add" }); await g.do({ t: "vote", id: g.e("x").id, v: 1 }); assert.equal(h.e("x").w, undefined); await h.do({ t: "stage", to: "spin" }); assert.deepEqual([h.e("x").w, h.e("y").w], [2, 1]);
  await h.do({ t: "stage", to: "add" }); assert.equal(g.e("x").my, 1); assert.equal(h.e("x").w, undefined); assert.deepEqual(h.s.slices.map(x => x.f), [0.5, 0.5]); ok("going back to the list keeps the votes, and hides them again");
  await h.do({ t: "edit", id: h.e("y").id, text: "why" }); assert.ok(!g.heard(/now called/)); await h.do({ t: "edit", id: h.e("x").id, text: "ex" }); assert.ok(g.heard(/x is now called ex/)); assert.equal(g.e("ex").my, 1); ok("an option that got votes can't change its name quietly");
  await h.do({ t: "set", key: "mode", value: "hand" }); assert.match(await g.do({ t: "vote", id: g.e("ex").id, v: 1 }), /Voting is closed/); ok("no votes when the host sets the odds");
}
// --- options everyone wants ---
{
  const [h, i, j] = await Promise.all(["Hal", "Ida", "Jo"].map(Person.named)); await room(h, i, j); const vote = (p, text, v) => p.do({ t: "vote", id: p.e(text).id, v });
  await h.do({ t: "add", items: [{ text: "h1" }, { text: "h2" }] }); await i.do({ t: "add", items: [{ text: "i1" }] });
  await vote(i, "h1", 1); await vote(j, "h1", 1); await vote(i, "h2", 1); await vote(h, "i1", 1); await vote(j, "i1", -1);
  assert.ok(!JSON.stringify(j.s.entries).includes('"all"')); await h.do({ t: "stage", to: "spin" });
  assert.deepEqual(j.s.entries.filter(e => e.all).map(e => e.text), ["h1"]); ok("an option is marked when its adder and everyone else want it, and only once votes are open");
  await vote(h, "i1", 1); await h.do({ t: "stage", to: "add" }); await vote(j, "h2", 1); await h.do({ t: "stage", to: "spin" }); const pair = ["h1", "h2"].map(x => h.e(x).id);
  assert.match(await h.do({ t: "runoff", ids: [pair[0], h.e("i1").id] }), /at least two/); await h.do({ t: "runoff", ids: pair }); assert.deepEqual([...h.s.runoff].sort(), [...pair].sort()); assert.deepEqual(j.s.slices.map(x => x.f), [0.5, 0.5]);
  await h.do({ t: "runoff", ids: null }); ok("options everyone wants can go on a runoff wheel before anything has been spun");
  { // the opposite: more than half against it
    const [h, i, j, k] = await Promise.all(["Hal", "Ida", "Jo", "Kit"].map(Person.named)); await room(h, i, j, k); const vote = (p, text, v) => p.do({ t: "vote", id: p.e(text).id, v }), off = () => h.s.entries.filter(e => e.off).map(e => e.text);
    await h.do({ t: "add", items: [{ text: "h1" }, { text: "h2" }, { text: "h3" }] }); await i.do({ t: "add", items: [{ text: "i1" }] }); assert.equal(h.s.set.drop, "half");
    for (const p of [i, j, k]) await vote(p, "h1", -1); for (const p of [i, j]) await vote(p, "h2", -1); assert.equal(j.e("h1").against, undefined);
    await h.do({ t: "stage", to: "spin" }); assert.deepEqual(off(), ["h1"]); assert.deepEqual(j.e("h1").against, { n: 3, of: 4 }); assert.ok(!h.s.slices.some(x => x.e === h.e("h1").id)); assert.ok(j.heard(/h1 is off the wheel: 3 of 4 voted against it/)); ok("more than half against it: it's off the wheel, and everyone sees why; exactly half keeps it on");
    assert.match(await i.do({ t: "bench", id: i.e("h1").id, off: false }), /Only the host/); await h.do({ t: "bench", id: h.e("h1").id, off: false }); assert.deepEqual(off(), []); await h.do({ t: "set", key: "strength", value: "gentle" }); assert.deepEqual(off(), []); ok("the host can bring it back, and then it stays");
    await h.do({ t: "stage", to: "add" }); await h.do({ t: "set", key: "drop", value: "never" }); await h.do({ t: "stage", to: "spin" }); assert.deepEqual(off(), []); await h.do({ t: "stage", to: "add" }); await vote(k, "h2", -1); await h.do({ t: "stage", to: "spin" }); assert.deepEqual(off(), []); await h.do({ t: "set", key: "drop", value: "all" }); assert.deepEqual(off(), ["h1", "h2"]);
    await h.do({ t: "stage", to: "add" }); assert.deepEqual(off(), []); for (const p of [i, j, k]) await vote(p, "h3", -1); await h.do({ t: "stage", to: "spin" }); assert.deepEqual(off(), []); assert.ok(j.heard(/everything stays on it/)); assert.match(await h.do({ t: "set", key: "drop", value: "junk" }), /Unknown/); ok("the rule can be everyone else, or never; and nothing drops when fewer than two would be left");
    // Two people: nothing is dropped, and the item they disagree about gets a smaller slice.
    const [x, y] = await Promise.all(["Xu", "Yul"].map(Person.named)); await room(x, y); await x.do({ t: "add", items: [{ text: "a" }, { text: "b" }] }); await vote(y, "a", -1); await x.do({ t: "stage", to: "spin" }); assert.ok(!x.e("a").off && x.e("a").split && !x.e("b").split); assert.ok(Math.abs(x.e("a").w - 1 / 3) < 1e-9); const cut = JSON.stringify(x.s.slices);
    const z = await Person.named("Zoe"); await z.join(x.code); await wait(100); assert.ok(x.e("a").split && !x.e("a").off); assert.equal(JSON.stringify(x.s.slices), cut); ok("with two people nothing is dropped: it's marked as a disagreement and its slice shrinks twice as much, also after a third person walks in");
  }
  const l = await Person.named("Lee"); await l.join(h.code); await wait(100); assert.ok(!h.e("h1").all); await h.do({ t: "kick", id: l.s.me }); await wait(100); assert.ok(h.e("h1").all);
  ok("someone new hasn't said yes yet");
}
// --- a wheel of your own, and what happens when someone joins it ---
{
  const alone = async (name) => { const p = await Person.named(name), r = await p.api("room", { title: "" }); await p.join(r.code); await p.do({ t: "add", items: [{ text: "x" }, { text: "y" }] }); return p; };
  const vote = (p, text, v) => p.do({ t: "vote", id: p.e(text).id, v });
  const a = await alone("Ann");
  assert.ok(a.e("x").can && !a.s.set.ownVotes); await vote(a, "x", 3); await vote(a, "y", -2); assert.deepEqual([a.e("x").my, a.e("y").my], [3, -2]);
  await vote(a, "x", 5); assert.equal(a.e("x").my, 5); await vote(a, "x", 6); assert.equal(a.e("x").my, 0); await vote(a, "x", 3); await a.do({ t: "stage", to: "spin" });
  assert.deepEqual([a.e("x").w, a.e("y").w, a.e("x").up, a.e("y").down], [4, 1 / 3, 3, 2]); ok("alone, you can vote on your own options, several times over, without touching a setting");

  const m = await Person.named("Mia"); await m.join(a.code); await wait(100);
  assert.ok(!a.s.mix && a.e("x").w === 4); await a.do({ t: "stage", to: "add" }); assert.deepEqual(a.s.mix, { name: "Mia" }); assert.equal(m.s.mix, null); assert.equal(a.e("x").my, 3); ok("someone joins while the wheel is up: nothing changes on it. Back on the list, only the person who voted is asked");
  await m.do({ t: "mix", keep: false }); assert.ok(a.s.mix); assert.match(await a.do({ t: "stage", to: "spin" }), /your votes on your own items/); assert.equal(a.s.stage, "add"); ok("the host can't go on to the wheel with that question open");
  await a.do({ t: "mix", keep: false }); await a.do({ t: "stage", to: "spin" }); assert.deepEqual([a.s.mix, a.e("x").w, a.e("y").w, a.s.set.ownVotes, a.e("x").can], [null, 1, 1, false, false]); ok("removing them puts the wheel back to equal odds and the usual rule");

  const k = await alone("Kim"); await vote(k, "x", 4); const n = await Person.named("Ned"); await n.join(k.code); await wait(100);
  await k.do({ t: "mix", keep: true }); assert.ok(k.s.set.ownVotes && k.e("x").my === 1 && !k.s.mix); await k.do({ t: "add", items: [{ text: "k" }] });
  await n.do({ t: "add", items: [{ text: "ned" }] });
  await vote(n, "ned", 1); assert.equal(n.e("ned").my, 1); await vote(n, "ned", 2); assert.equal(n.e("ned").my, 0); ok("keeping them lets everyone vote on their own options, once each, and yours count once too");

  const q = await alone("Quin"); await vote(q, "x", 2); const z = await Person.named("Zed"); await z.join(q.code); await wait(100); assert.ok(q.s.mix);
  await q.do({ t: "kick", id: z.s.me }); await wait(100); assert.ok(!q.s.mix && q.e("x").my === 2 && q.e("x").can); ok("if they are gone before you answer, you're simply alone again");

  const c1 = await alone("Cat"), way = c1.s.way; await vote(c1, "x", 5); const again = await Person.named("Cat"); await again.join(c1.code); await again.do({ t: "add", items: [] });
  assert.equal((await again.api("return", { code: c1.code, key: way })).error, "still_here"); c1.ws.close(); await wait(100); await again.api("return", { code: c1.code, key: way }); await wait(200); await again.join(c1.code); assert.ok(again.s.people.length === 1 && again.e("x").my === 5 && !again.s.mix); ok("coming back on another phone isn't someone joining: your votes stay");

  const o = await alone("Oz"); await vote(o, "x", 2); const y = await Person.named("Yan"); await y.join(o.code); await wait(100); assert.ok(o.s.mix);
  await o.do({ t: "set", key: "ownVotes", value: false }); assert.ok(!o.s.mix && o.e("x").my === 0); ok("switching the setting off answers the question too");
  const u = await alone("Una"); await vote(u, "x", 2); await u.do({ t: "set", key: "mode", value: "hand" }); const t = await Person.named("Tom"); await t.join(u.code); await wait(100);
  assert.ok(!u.s.mix); await u.do({ t: "set", key: "mode", value: "votes" }); await u.do({ t: "stage", to: "spin" }); await u.do({ t: "stage", to: "add" }); assert.equal(u.e("x").my, 0); ok("no question when the odds are set by hand");
  const g = await alone("Gil"); await g.do({ t: "set", key: "ownVotes", value: true }); await vote(g, "x", 3); const f = await Person.named("Fay"); await f.join(g.code); await wait(100);
  assert.ok(!g.s.mix && g.e("x").my === 1); ok("no question when people may vote on their own options anyway, and three votes become one when someone joins");
  const v = await alone("Vic"); const w = await Person.named("Wes"); await w.join(v.code); await wait(100); assert.ok(!v.s.mix); ok("no question when there are no votes to ask about");
}
const solo = await Person.named("Solo"); const r2 = await solo.api("room", { title: "" }); await solo.join(r2.code);
await solo.do({ t: "add", items: [{ text: "x", w: 3 }, { text: "y" }, { text: "z" }] });
await solo.do({ t: "set", key: "mode", value: "hand" }); await solo.do({ t: "set", key: "dropWinners", value: true }); await solo.do({ t: "stage", to: "spin" });
assert.equal(solo.e("x").w, 3); await solo.do({ t: "spin" }); const first = solo.s.spins[0].e; assert.equal(new Set(solo.s.slices.map(x => x.e)).size, 2);
assert.match(await solo.do({ t: "runoff", ids: [first] }), /still spinning/); await wait(6100); await solo.do({ t: "spin" }); const second = solo.s.spins[1].e; await wait(6100);
assert.equal(solo.s.final.e, second); await solo.do({ t: "unspin", id: solo.s.spins[1].id }); assert.equal(solo.s.final, null); assert.equal(new Set(solo.s.slices.map(x => x.e)).size, 2); assert.ok(!solo.s.entries.find(e => e.id === second).won);
for (let i = 0; i < 8 && solo.s.spins.length < 2; i++) { await solo.do({ t: "spin" }); await wait(6100); } const second2 = solo.s.spins[1].e; ok("a removed result puts its option back on the wheel");
assert.match(await solo.do({ t: "runoff", ids: [first, first] }), /at least two/); await solo.do({ t: "runoff", ids: [first, second2, "nonsense"] });
assert.deepEqual(solo.s.slices.map(x => x.f), [0.5, 0.5]); assert.equal(solo.s.final, null); ok("a runoff wheel holds only the chosen results, with equal odds whatever their weights");
await solo.do({ t: "spin" }); assert.ok([first, second2].includes(solo.s.final.e) && solo.s.spins[2].run === 2); ok("the runoff's spin decides"); await wait(6100);
await solo.do({ t: "runoff", ids: null }); assert.equal(solo.s.runoff, null); assert.ok(solo.s.entries.some(e => e.won)); await solo.do({ t: "back" }); assert.ok(!solo.s.entries.some(e => e.won)); assert.equal(solo.s.slices.reduce((t, x) => t + (x.e === solo.e("x").id ? x.f : 0), 0).toFixed(6), "0.600000"); ok("the full wheel comes back with its own odds; dropped winners return");

// --- lists, device, account ---
const d = await Person.named("Dee"), login = "dee" + Date.now().toString(36);
assert.ok(/Max-Age=2592000/.test(d.setCookie) && /HttpOnly/.test(d.setCookie)); assert.equal((await d.api("list", { name: "L", items: [{ text: "a" }] })).error, "remember_first"); ok("a guest's place lasts 30 days; no list is saved until the person says yes");
await d.api("remember", {}); assert.match(d.setCookie, /Max-Age=34560000/);
const dc = await room(d), dp = await d.pic(dc, jpeg(3000)), src = { room: dc, id: dp.id };
const l = await d.api("list", { name: "L", items: [{ text: "a", about: "why a", w: 2, link: "a.com", img: src }, { text: "A" }, { text: "b", link: "javascript:1" }] }); assert.equal(l.lost, 1); assert.deepEqual((await d.api("lists")).lists[0].items, [{ text: "a", about: "why a", w: 2, link: "https://a.com/" }, { text: "b" }]); ok("a device's list keeps its descriptions and links but not its pictures, and says so");
const oldJar = d.jar, su = await d.api("signup", { login, key: key("a") });
assert.equal(su.kind, "account"); assert.equal((await d.api("lists")).lists[0].id, l.id); ok("making an account keeps the device's lists");
const pl = await d.api("list", { name: "Pics", items: [{ text: "p", img: src }] }), item = (await d.api("lists")).lists.find(x => x.id === pl.id).items[0];
assert.equal(pl.lost, 0); assert.equal((await d.see("pic/" + item.img)).size, 3000); assert.equal((await outsider.see("pic/" + item.img)).status, 404); ok("an account keeps a list's pictures, for its owner only");
const dc2 = await room(d), br = await d.api("bring", { code: dc2, ids: [item.img] }); await d.do({ t: "add", items: [{ text: "p", img: br.map[item.img] }] }); assert.equal((await d.see(`room/${dc2}/pic/${d.e("p").img}`)).size, 3000); ok("a saved list brings its pictures onto a new wheel");
await d.api("unlist", { id: pl.id }); assert.equal((await d.see("pic/" + item.img)).status, 404); ok("deleting the list deletes its pictures");
const stale = new Person(); stale.jar = oldJar; assert.equal((await stale.api("me")).kind, "none"); ok("the old device cookie stops working after sign-up");
const p2 = await Person.named("Phone"); await p2.api("remember", {}); await p2.api("list", { name: "Phone list", items: [{ text: "z" }] });
assert.equal((await p2.api("login", { login, key: key("b") })).status, 403); const li = await p2.api("login", { login: login.toUpperCase(), key: key("a") });
assert.equal(li.moved, 1); assert.equal((await d.api("lists")).lists.length, 2); ok("logging in elsewhere brings that device's lists along; a wrong password doesn't");
const hal = await Person.named("Hal"), vera = await Person.named("Vera"), vc = await room(hal, vera); await vera.do({ t: "add", items: [{ text: "vv" }] }); const place = vera.s.me;
assert.deepEqual((await vera.api("rooms")).rooms.map(r => [r.room, r.with]), [[vc, ["Hal"]]]); assert.deepEqual((await spy.api("rooms")).rooms.filter(r => r.room === vc), []); ok("recent wheels say who was there, only to the people who were");
const lv = await vera.api("login", { login, key: key("a") }); assert.equal(lv.wheels, 1); await d.join(vc); await wait(100);
assert.ok(d.s.me === place && d.e("vv").mine && hal.s.people.length === 2); assert.deepEqual((await d.api("rooms")).rooms.find(r => r.room === vc).with, ["Hal"]); ok("logging in brings recent wheels, the place in them and the people into the account");
const wc = await room(d), will = await Person.named("Will"); await will.join(wc); await will.do({ t: "add", items: [{ text: "ww" }] }); await will.api("login", { login, key: key("a") }); await wait(150); await d.join(wc);
assert.ok(d.s.people.length === 1 && d.s.host === d.s.me && d.e("ww").mine); ok("someone already in a wheel on both ends up in it once, still the host");
const una = await Person.named("Una"), uc = await room(una); assert.deepEqual((await una.api("rooms")).rooms, []); await una.do({ t: "set", key: "title", value: "Named only" }); await una.do({ t: "add", items: [{ text: "one" }] }); assert.deepEqual((await una.api("rooms")).rooms.map(r => [r.room, r.title, r.options, r.won]), [[uc, "Named only", 1, null]]); assert.deepEqual((await una.api(`room/${uc}/options`)).items, [{ text: "one" }]); assert.equal((await spy.api(`room/${uc}/options`)).status, 404); ok("a wheel is kept among the recent ones once its link went out, not for a new name or one option; its options are for its people only"); assert.equal((await una.api("signup", { login: "una" + login, key: key("a") })).name, "Una"); await una.join(uc); assert.ok(una.s.host === una.s.me && una.s.people.length === 1); assert.equal((await una.api("rooms")).rooms[0].room, uc); ok("a new account starts with what the device had, without having said yes to anything before");
assert.equal((await spy.api("list", { id: l.id, name: "stolen", items: [{ text: "q" }] })).status, 403); await spy.api("remember", {});
assert.equal((await spy.api("list", { id: l.id, name: "stolen", items: [{ text: "q" }] })).status, 404); await spy.api("unlist", { id: l.id }); assert.equal((await d.api("lists")).lists.length, 2); ok("nobody can change or delete someone else's list");
assert.equal((await d.api("name", { name: "x" }, { origin: "https://evil.example" })).status, 403); ok("another website can't act as you");
assert.equal((await new Person().api("signup", { login, key: key("c") })).error, "taken");
const re = await new Person().api("reset", { login, code: su.recovery.toUpperCase(), key: key("d") }); assert.equal(re.status, 200); assert.notEqual(re.recovery, su.recovery);
assert.equal((await d.api("me")).kind, "none"); assert.equal((await new Person().api("reset", { login, code: su.recovery, key: key("e") })).status, 403); ok("the recovery code works once and logs out every other device");
const f = new Person(); await f.api("login", { login, key: key("d") }); await f.api("forget", {}); assert.equal((await new Person().api("login", { login, key: key("d") })).status, 403); ok("deleting an account removes it");
const g = new Person(); let last; for (let i = 0; i < 16; i++) last = await g.api("login", { login: "nobody" + login, key: key("0") }); assert.equal(last.status, 429); ok("password guessing is cut off");
for (const u of ["/", "/r/" + code]) { const r = await fetch(BASE + u, { headers: { "sec-fetch-mode": "navigate" } }); assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /script-src 'self'/); } ok("shared links open the page, with its security headers");
console.log(`\n${n} checks passed`); process.exit(0);
