// Friends, invitations and changing a username, against a running copy (npm run dev).
import assert from "node:assert/strict";
import WebSocket from "ws";
if (!/^https?:\/\//.test(process.argv[2] || "")) { console.error("Say which copy to test, for example http://127.0.0.1:8795. The test makes accounts and wheels there."); process.exit(1); }
const BASE = process.argv[2];
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let n = 0; const ok = (name) => console.log(`ok ${++n} ${name}`);
const key = (c) => c.repeat(64), stamp = Date.now().toString(36);

class Person {
  jar = "";
  async api(path, body) {
    const r = await fetch(`${BASE}/api/${path}`, body === undefined ? { headers: { cookie: this.jar } } : { method: "POST", headers: { "content-type": "application/json", origin: BASE, cookie: this.jar }, body: JSON.stringify(body) });
    const c = r.headers.get("set-cookie"); if (c) this.jar = c.split(";")[0];
    return { status: r.status, ...(await r.json()) };
  }
  static async guest(name) { const p = new Person(); await p.api("name", { name }); return p; }
  static async account(name) { const p = await Person.guest(name); p.login = name.toLowerCase() + stamp; p.made = await p.api("signup", { login: p.login, key: key("a") }); assert.equal(p.made.status, 201); return p; }
  join(code) { const ws = this.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/room/${code}/ws`, { headers: { cookie: this.jar, origin: BASE } }); ws.on("message", d => { const m = JSON.parse(d); if (m.t === "state") this.s = m.s; }); return new Promise((res, rej) => { ws.on("open", () => setTimeout(res, 200)); ws.on("error", rej); }); }
  people() { return this.api("friends"); }
  do(what, more) { return this.api("friend", { do: what, ...more }); }
}
const names = (l) => l.map(x => x.name).sort();

const ana = await Person.account("Ana"), bo = await Person.account("Bo"), cy = await Person.account("Cy"), guest = await Person.guest("Guest");
assert.deepEqual([(await guest.people()).status, (await guest.do("find", { login: ana.login })).status, (await new Person().people()).status], [403, 403, 403]); ok("friends are for accounts");

// --- by username ---
assert.equal((await ana.do("find", { login: "nobody" + stamp })).error, "nobody"); assert.equal((await ana.do("find", { login: bo.login.slice(0, -1) })).error, "nobody"); ok("a username is found only when it's typed in full");
const found = await ana.do("find", { login: " " + bo.login.toUpperCase() }); assert.deepEqual([found.name, found.state], ["Bo", "none"]); assert.ok(!("pass" in found) && !("recovery" in found));
assert.equal((await ana.do("find", { login: ana.login })).state, "you"); assert.equal((await ana.do("ask", { id: ana.made.id || (await ana.do("find", { login: ana.login })).id })).status, 400); ok("finding someone shows their name; you can't befriend yourself");
assert.equal((await ana.do("ask", { id: found.id })).state, "asked"); await ana.do("ask", { id: found.id });
let a = await ana.people(), b = await bo.people();
assert.deepEqual([names(a.sent), a.friends, names(b.asks), b.friends], [["Bo"], [], ["Ana"], []]); ok("a request waits with both, once, and makes nobody friends yet");
assert.equal((await cy.do("accept", { id: b.asks[0].id })).status, 404); ok("nobody can accept a request that wasn't sent to them");
await bo.do("accept", { id: b.asks[0].id }); a = await ana.people(); b = await bo.people();
assert.deepEqual([names(a.friends), names(b.friends), a.sent, b.asks], [["Bo"], ["Ana"], [], []]); ok("accepting makes both friends");

// --- saying no is quiet and lasting ---
const seen = await cy.do("find", { login: ana.login }); await cy.do("ask", { id: seen.id }); const ask = (await ana.people()).asks[0]; await ana.do("decline", { id: ask.id });
assert.deepEqual(names((await cy.people()).sent), ["Ana"]); await cy.do("ask", { id: seen.id }); await cy.do("cancel", { id: seen.id }); assert.deepEqual((await cy.people()).sent, []); await cy.do("ask", { id: seen.id });
assert.deepEqual((await ana.people()).asks, []); ok("a declined request looks unanswered to the sender, and asking again doesn't bring it back");
await ana.do("ask", { id: ask.id }); assert.deepEqual(names((await ana.people()).friends), ["Bo", "Cy"]); ok("whoever said no can still change their mind, and two requests that meet make friends");

// --- the friend link ---
const dee = await Person.account("Dee"), link = (await dee.do("link")).code; assert.match(link, /^[a-z2-9]{12}$/); assert.equal((await dee.do("link")).code, link);
assert.deepEqual([(await new Person().api("friend/" + link)).name, (await new Person().api("friend/" + link)).state], ["Dee", "none"]); assert.equal((await new Person().api("friend/aaaaaaaaaaaa")).status, 404); ok("a friend link says whose it is, to anyone who has it");
assert.equal((await guest.do("join", { code: link })).status, 403); assert.equal((await dee.do("join", { code: link })).status, 400);
assert.equal((await bo.do("join", { code: link })).state, "friends"); assert.ok(names((await dee.people()).friends).includes("Bo")); assert.equal((await bo.api("friend/" + link)).state, "friends"); ok("accepting a friend link makes both friends at once");
await dee.do("drop", { id: (await dee.people()).friends[0].id }); assert.deepEqual([(await dee.people()).friends, names((await bo.people()).friends)], [[], ["Ana"]]);
assert.equal((await bo.do("join", { code: link })).state, "asked"); assert.deepEqual([(await dee.people()).friends, (await dee.people()).asks], [[], []]); ok("someone you removed can't use your old link to come back");
const next = (await dee.do("newlink")).code; assert.notEqual(next, link); assert.equal((await cy.do("join", { code: link })).status, 404); assert.equal((await cy.do("join", { code: next })).state, "friends"); ok("a new link stops the old one");

// --- people you've spun with ---
const { code } = await ana.api("room", { title: "Dinner" }), eve = await Person.account("Eve"); await ana.join(code); await eve.join(code); await guest.join(code); await bo.join(code);
const met = (await ana.api("met")).met; assert.deepEqual(met.map(m => [m.name, m.title]), [["Eve", "Dinner"]]); assert.ok(!("login" in met[0])); ok("people you've spun with: only those with an account who aren't friends yet, without their username");
await ana.do("ask", { id: met[0].id }); assert.deepEqual(names((await eve.people()).asks), ["Ana"]); assert.deepEqual((await ana.api("met")).met, []); assert.ok(!(await ana.people()).sent[0].login);
assert.equal((await ana.do("ask", { id: "f".repeat(32) })).status, 404); ok("they can be asked from there");

// --- inviting friends to a wheel ---
const cyId = (await ana.people()).friends.find(f => f.name === "Cy").id, eveId = met[0].id;
assert.equal((await ana.do("invite", { id: eveId, room: code })).status, 404); assert.equal((await cy.do("invite", { id: (await cy.people()).friends[0].id, room: code })).status, 404); ok("only a friend can be invited, and only by someone in the wheel");
assert.equal((await ana.do("invite", { id: (await ana.people()).friends.find(f => f.name === "Bo").id, room: code })).state, "here");
assert.equal((await ana.do("invite", { id: cyId, room: code })).state, "invited"); await ana.do("invite", { id: cyId, room: code });
assert.deepEqual((await cy.people()).invites.map(i => [i.room, i.title, i.by]), [[code, "Dinner", "Ana"]]); ok("an invited friend sees which wheel, and from whom, once");
await cy.join(code); assert.deepEqual((await cy.people()).invites, []); ok("opening the wheel answers the invitation");
const two = (await ana.api("room", { title: "Film" })).code; await ana.join(two); await ana.do("invite", { id: cyId, room: two }); await cy.do("uninvite", { room: two }); assert.deepEqual((await cy.people()).invites, []);
await ana.do("invite", { id: cyId, room: two }); await cy.do("drop", { id: (await cy.people()).friends.find(f => f.name === "Ana").id }); assert.deepEqual((await cy.people()).invites, []); ok("an invitation can be turned down, and goes when the friendship does");

// --- the username ---
const was = bo.login, now = "new" + was;
assert.equal((await bo.api("rename", { login: now, old: key("b"), key: key("c") })).status, 403); assert.equal((await bo.api("rename", { login: ana.login, old: key("a"), key: key("c") })).error, "taken"); assert.equal((await bo.api("rename", { login: "x", old: key("a"), key: key("c") })).error, "bad_login"); assert.equal((await guest.api("rename", { login: now, old: key("a"), key: key("c") })).status, 403);
const re = await bo.api("rename", { login: now.toUpperCase(), old: key("a"), key: key("c") }); assert.deepEqual([re.status, re.login, re.name], [200, now, "Bo"]); ok("a username changes only with the right password, to one that's free");
assert.equal((await new Person().api("login", { login: was, key: key("a") })).status, 403); const back = new Person(); assert.equal((await back.api("login", { login: now, key: key("c") })).status, 200); assert.deepEqual(names((await back.people()).friends), ["Ana"]); ok("the new one logs in, the old one doesn't, and friends stay");
assert.equal((await new Person().api("reset", { login: now, code: bo.made.recovery, key: key("d") })).status, 200); ok("the recovery code still works after the change");

// --- gone means gone ---
await ana.api("forget", {}); for (const p of [cy, eve]) { const l = await p.people(); assert.ok(![...l.friends, ...l.asks, ...l.sent].some(x => x.name === "Ana")); } ok("deleting an account takes it off everyone's lists");
let last; for (let i = 0; i < 61; i++) last = await eve.do("find", { login: "x" + i + stamp }); assert.equal(last.status, 429); ok("trying usernames one after another is cut off");
console.log(`\n${n} checks passed`); process.exit(0);
