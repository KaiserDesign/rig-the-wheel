// Settings for new wheels, exporting lists, groups and past wheels: first the server, then the real page.
// Usage: node tests/groups.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures of each step)
import assert from "node:assert/strict";
import WebSocket from "ws";
import { Tab, errors, finish, pass, wait } from "./browser.js";
const BASE = process.argv[2], stamp = Date.now().toString(36);

class Person {
  jar = "";
  async api(path, body) {
    const r = await fetch(`${BASE}/api/${path}`, body === undefined ? { headers: { cookie: this.jar } } : { method: "POST", headers: { "content-type": "application/json", origin: BASE, cookie: this.jar }, body: JSON.stringify(body) });
    const c = r.headers.get("set-cookie"); if (c) this.jar = c.split(";")[0];
    return { status: r.status, ...(await r.json()) };
  }
  static async guest(name) { const p = new Person(); await p.api("name", { name }); return p; }
  static async account(name) { const p = await Person.guest(name); p.login = name.toLowerCase() + stamp; assert.equal((await p.api("signup", { login: p.login, key: "a".repeat(64) })).status, 201); return p; }
  join(code) { const ws = this.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/room/${code}/ws`, { headers: { cookie: this.jar, origin: BASE } }); return new Promise(r => ws.on("message", d => { const m = JSON.parse(d); if (m.t === "state") { this.s = m.s; r(); } })); }
  async send(m) { this.ws.send(JSON.stringify(m)); await wait(250); }
  do(what, more) { return this.api("friend", { do: what, ...more }); }
  async befriend(p) { const { id } = await this.do("find", { login: p.login }); await this.do("ask", { id }); const mine = (await p.api("friends")).asks[0]; await p.do("accept", { id: mine.id }); return id; }
}
async function spun(host, others, title) {
  const { code } = await host.api("room", { title }); await host.join(code); for (const o of others) await o.join(code);
  await host.send({ t: "add", items: [{ text: "Tacos" }, { text: "Ramen" }] }); await host.send({ t: "stage", to: "spin" }); await host.send({ t: "spin" }); await wait(300);
  return code;
}

try {
  const ana = await Person.account("Ana"), bo = await Person.account("Bo"), cy = await Person.account("Cy"), dee = await Person.account("Dee"), guest = await Person.guest("Guest");
  const boId = await ana.befriend(bo), cyId = await ana.befriend(cy), deeId = (await ana.do("find", { login: dee.login })).id, groups = async () => (await ana.api("friends")).groups;

  // --- settings for new wheels ---
  assert.equal((await new Person().api("prefs", { start: {} })).status, 403); assert.equal((await ana.api("prefs")).start.spinBy, "host");
  await ana.api("prefs", { start: { spinBy: "any", strength: "strong", dropWinners: true, mode: "nonsense" } }); const own = (await ana.api("room", { title: "Mine" })).code, his = (await bo.api("room", { title: "His" })).code; await ana.join(own); await bo.join(his);
  assert.deepEqual([ana.s.set.spinBy, ana.s.set.strength, ana.s.set.dropWinners, ana.s.set.mode], ["any", "strong", true, "votes"]); assert.deepEqual([bo.s.set.spinBy, bo.s.set.strength], ["host", "normal"]); pass("my new wheels start with my settings, nobody else's do");
  const phone = await Person.guest("Ana"); await phone.api("prefs", { start: { strength: "gentle" } }); await phone.api("login", { login: ana.login, key: "a".repeat(64) }); assert.equal((await phone.api("prefs")).start.strength, "strong");
  const tab = await Person.guest("Cy"); await tab.api("prefs", { start: { strength: "gentle" } }); await tab.api("login", { login: cy.login, key: "a".repeat(64) }); assert.equal((await cy.api("prefs")).start.strength, "gentle"); pass("logging in keeps the account's settings, or takes the device's if it had none");
  await ana.api("prefs", { start: {} });

  // --- groups ---
  assert.equal((await guest.do("group", { name: "x", ids: [boId] })).status, 403); assert.equal((await ana.do("group", { name: " ", ids: [boId] })).error, "no_group_name"); assert.equal((await ana.do("group", { name: "x", ids: [] })).error, "empty_group"); assert.equal((await ana.do("group", { name: "x", ids: Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(32, "0")) })).error, "big_group");
  const g = (await ana.do("group", { name: "Friday", ids: [boId, cyId, deeId] })).id; assert.deepEqual((await groups()).map(x => [x.name, x.ids.length]), [["Friday", 2]]); pass("a group holds friends only");
  for (const what of ["group", "ungroup"]) await bo.do(what, { id: g, name: "Mine now", ids: [cyId] }); assert.deepEqual((await groups()).map(x => [x.name, x.ids.length]), [["Friday", 2]]); assert.deepEqual((await bo.api("friends")).groups, []); pass("nobody else can see, change or delete it");
  const night = (await ana.api("room", { title: "Night out" })).code; assert.equal((await bo.do("gather", { room: night, group: g })).invited, 0); assert.equal((await bo.do("gather", { room: night, ids: [cyId] })).status, 404); assert.equal((await ana.do("gather", { room: night, group: g })).invited, 2);
  assert.deepEqual((await bo.api("friends")).invites.map(i => [i.room, i.title, i.by]), [[night, "Night out", "Ana"]]); await bo.join(night); assert.equal((await ana.do("gather", { room: night, group: g })).invited, 1); assert.deepEqual((await bo.api("friends")).invites, []); pass("starting a wheel with a group invites everyone in it who isn't there yet");
  assert.equal((await ana.do("gather", { room: night, ids: [deeId] })).invited, 0); assert.deepEqual((await dee.api("friends")).invites, []); pass("someone who isn't a friend can't be invited that way");

  // --- past wheels ---
  const code = await spun(ana, [bo, dee, guest], "Dinner"); let past = (await ana.api("past")).past;
  assert.deepEqual(past.map(w => [w.room, w.title, w.open, w.with]), [[code, "Dinner", true, [{ id: boId, name: "Bo", friend: true }, { id: deeId, name: "Dee", friend: false }]]]); assert.ok(["Tacos", "Ramen"].includes(past[0].won)); assert.equal((await bo.api("past")).past.length, 1); assert.deepEqual((await cy.api("past")).past, []); assert.equal((await guest.api("past")).status, 403);
  pass("a spun wheel is kept for everyone on it with an account, with who was there and what won");
  const text = past[0].won === "Tacos" ? "Ramen" : "Tacos"; await wait(6000); for (let i = 0; i < 12 && (await ana.api("past")).past[0].won !== text; i++) { await ana.send({ t: "spin" }); await wait(6100); } assert.deepEqual((await ana.api("past")).past.map(w => w.won), [text]); pass("spinning again updates the same line");
  await spun(ana, [dee], "Lunch"); const met = (await ana.api("met")).met; assert.deepEqual(met.map(m => [m.name, m.title, m.times, "login" in m]), [["Dee", "Lunch", 2, false]]); pass("people you've spun with says how often");

  // --- the page ---
  const t = await Tab.at("groups", 1200); await t.go("/"); await t.post("name", { name: "Ana" }); await t.post("login", { login: ana.login, key: "a".repeat(64) }); await t.go("/");
  await t.post("list", { name: "Dinners", items: [{ text: "=Ramen", about: "Hot, and cheap" }, { text: "Tacos" }] }); await t.post("list", { name: "Films", items: [{ text: "Alien" }] }); await t.go("/"); await t.shot("groups-home");
  await t.run(`window.got = []; const make = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then(x => got.push(x)); return make(b); }; HTMLAnchorElement.prototype.click = function () { got.name = this.download; }; navigator.clipboard.writeText = async (x) => { got.copied = x; }; return 1;`);
  await t.press("Export"); await t.shot("groups-export"); await t.press("All of them"); const file = await t.run("return got.at(-1);"); assert.match(file, /Dinners,'=Ramen,"Hot, and cheap",,1\r\n/); assert.match(file, /Films,Alien/); assert.equal(await t.run("return got.name;"), "My lists.csv"); await t.press("Copy"); assert.ok(["Alien", "=Ramen\nTacos"].includes(await t.run("return got.copied;"))); await t.press("Close"); pass("lists come out as one file, or as lines to paste");
  await t.press("New group"); await t.type({ title: "Film club" }, () => t.run(`document.querySelectorAll("dialog input[type=checkbox]")[0].click(); return 1;`)); await wait(400); assert.ok(await t.says("Film club")); assert.equal((await groups()).length, 2); pass("a group is made on the start page");
  assert.ok(await t.says("Recent wheels") && await t.says("Lunch") && (await t.says("Tacos won") || await t.says("Ramen won"))); assert.ok(!await t.has("Past wheels"));
  for (const w of [390, 320]) { await t.size(w); assert.ok(await t.fits()); await t.shot("groups-home-" + w); for (const b of ["Export", "New group"]) { await t.press(b); assert.ok(await t.run(`const d = document.querySelector("dialog"); return d.scrollWidth <= d.clientWidth;`), b); await t.shot(`groups-${b.replace(" ", "-")}-${w}`); await t.press("Close"); } } await t.size(1200); pass("past wheels are among the recent ones, and everything fits a phone");
  await t.press("Ana"); await t.press("Wheel default settings"); await t.run(`const s = document.querySelector("dialog [data-key=sstrength]"); s.value = "strong"; s.dispatchEvent(new Event("change")); return 1;`); await wait(400); await t.shot("groups-settings"); assert.equal((await ana.api("prefs")).start.strength, "strong"); await t.press("Back to the usual"); assert.equal((await ana.api("prefs")).start.strength, "normal"); await t.press("Close"); pass("settings for new wheels are saved as they change");
  await t.run(`[...document.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Start a wheel with Friday").click(); return 1;`); await t.until("friends invited."); await wait(500); assert.ok(await t.says("Friday")); const room = await t.run("return location.pathname.slice(3);"); assert.ok((await cy.api("friends")).invites.some(i => i.room === room)); await t.shot("groups-started"); pass("one press starts a wheel with a group and invites them");
  await t.press("Invite"); assert.ok(await t.says("Your groups")); await t.press("Invite all"); await t.shot("groups-invite"); await t.press("Close"); pass("a group can be invited from inside a wheel too");
  await t.press("Wheel settings"); await t.press("Anyone who's ready"); await wait(400); await t.press("Start my next wheels like this"); assert.equal((await ana.api("prefs")).start.spinBy, "any");
  // a saved list opens on its list, remembers what won, and more than five recent wheels fold
  const dinners = (await t.get("lists")).lists.find(l => l.name === "Dinners"); assert.ok(dinners && !dinners.won); const eat = (await t.post("room", { title: "Dinners", list: dinners.id })).code; await t.go("/r/" + eat); await t.add("Soup"); await t.add("Rice"); await t.press("Ready to spin"); await t.press("Spin"); await wait(8000); const won = (await t.get("lists")).lists.find(l => l.name === "Dinners").won; assert.ok(["Soup", "Rice"].includes(won)); await t.go("/"); assert.ok(await t.says(won + " won last time")); await t.run(`[...document.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Start a wheel with Dinners").click(); return 1;`); await t.until("Last time, " + won + " won."); assert.ok(await t.says("Items (2)")); pass("a saved list remembers what won, and opens where you add and vote");
  for (let i = 0; i < 6; i++) { const more = (await t.post("room", { title: "More " + i })).code; await t.go("/r/" + more); await t.add("A"); await t.add("B"); } await t.go("/"); const recent = () => t.run(`return [...document.querySelectorAll("section")].find(s => s.querySelector("h2")?.textContent === "Recent wheels").querySelectorAll("li").length;`); assert.equal(await recent(), 5); await t.press("Expand"); assert.ok(await recent() > 5); await t.shot("recent-open"); await t.press("Show fewer"); assert.equal(await recent(), 5); pass("a wheel's settings can become the ones every new wheel starts with");

  // --- gone means gone ---
  await ana.do("drop", { id: boId }); assert.deepEqual((await groups()).map(x => x.ids.includes(boId)), [false, false]); pass("ending a friendship takes them out of the groups");
  await ana.api("forget", {}); assert.ok((await bo.api("past")).past.every(w => w.with.every(p => p.name !== "Ana"))); assert.equal((await bo.api("past")).past.length, 1); pass("deleting an account takes it out of everyone's past wheels");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 5).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
