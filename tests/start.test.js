// The start page: an example for someone new, their own things for someone who has any.
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";
const KEY = "ab".repeat(32), stamp = "s" + Date.now().toString(36);      // its own names, or a test started in the same millisecond has them too
const heads = (t) => t.run(`return [...document.querySelectorAll("main h2")].filter(e => !e.closest(".fit")).map(e => e.textContent);`);
const top = (t, sel) => t.run(`const e = [...document.querySelectorAll("main *")].find(e => e.matches(${JSON.stringify(sel[0])}) && e.textContent.trim() === ${JSON.stringify(sel[1])}); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null;`);
try {
  const t = await Tab.at("start", 1280); await t.front(); await t.go("/");
  assert.deepEqual(await heads(t), []); assert.ok(await t.says("Example")); assert.ok(await t.says("New list")); assert.ok(await t.says("Add friends")); await t.shot("start-new"); pass("someone new sees the example, and no empty sections");
  assert.deepEqual(await t.run(`return [...document.querySelectorAll("main button")].filter(b => b.closest(".try") && b.classList.contains("main")).length;`), 0);
  await t.run(`const b = [...document.querySelectorAll(".try button")].find(b => b.textContent === "Spin"); b.click(); return 1;`); await wait(4800); assert.ok(await t.run(`return /It had \\d+%/.test(document.querySelector(".try").textContent);`)); pass("the example still spins, without a main button of its own");
  assert.ok(await t.run(`return [...document.querySelectorAll("main button")].some(b => b.textContent === "Join a wheel") && ![...document.querySelectorAll("main button")].some(b => b.textContent === "Join");`)); pass("the button says what you join");
  for (const w of [390, 320]) { await t.size(w); assert.ok(await t.fits(), String(w)); assert.ok(await t.run(`return [...document.querySelectorAll(".try li")].every(l => { const [a, b] = l.querySelectorAll(".vote"); return a.offsetTop === b.offsetTop; });`), "votes side by side at " + w); } await t.size(390); await t.run("scrollTo(0, 860); return 1;"); await t.shot("start-new-phone"); await t.size(1280);

  // a wheel of one's own: under the join button, the example stays
  await t.post("name", { name: "Ana" }); const { code } = await t.post("room", { title: "Dinner tonight" }); await t.go("/r/" + code); await t.go("/");
  assert.deepEqual(await heads(t), ["Recent wheels"]); assert.ok(await t.says("Example")); assert.ok(await top(t, ["h2", "Recent wheels"]) > await top(t, ["button", "Join a wheel"])); pass("recent wheels sit under the join button");

  // an account with a list and a friend
  await t.post("signup", { login: "ana" + stamp, key: KEY }); await t.post("list", { name: "Friday dinners", items: [{ text: "Ramen" }, { text: "Tacos" }] }); await t.go("/");
  assert.deepEqual(await heads(t), ["Recent wheels", "Your lists"]); assert.ok(!await t.says("Example")); assert.ok(await t.says("Add friends")); assert.ok(!await t.says("New group")); await t.shot("start-list"); pass("with a list, the example makes room for it");
  const bo = await Tab.at("start-bo", 390); await bo.go("/"); await bo.post("signup", { login: "bo" + stamp, key: KEY }); const link = await bo.post("friend", { do: "link" });
  const found = await t.post("friend", { do: "find", login: "bo" + stamp }); await t.post("friend", { do: "ask", id: found.id }); const me = await bo.post("friend", { do: "find", login: "ana" + stamp }); await bo.post("friend", { do: "ask", id: me.id });
  await t.go("/"); assert.deepEqual(await heads(t), ["Recent wheels", "Your lists", "Friends"]); assert.ok(await t.says("New group")); assert.ok(!await t.says("Put friends in a group")); await t.shot("start-full"); pass("friends join it, and what's missing is one quiet line");
  const x = await t.run(`const at = (n) => [...document.querySelectorAll("main h2")].find(e => e.textContent === n).getBoundingClientRect().left; return at("Your lists") > at("Recent wheels") + 300;`); assert.ok(x);
  for (const w of [390, 320]) { await t.size(w); assert.ok(await t.fits(), String(w)); } await t.size(390); await t.run("scrollTo(0, 560); return 1;"); await t.shot("start-full-phone"); await t.size(1280); pass("fits a phone, new and full");

  // Clicking beside a dialog closes it; clicking in it, or dragging out of it, doesn't.
  const open = () => t.run(`return document.getElementById("dialog").open;`), box = () => t.run(`const b = document.getElementById("dialog").getBoundingClientRect(); return [b.left, b.top];`);
  await t.press("Ana"); assert.ok(await open()); const [l, y] = await box(); await t.mouse(l + 8, y + 8); assert.ok(await open(), "a click on its edge"); await t.mouse(l + 60, y + 40, 15, 400); assert.ok(await open(), "a drag that ends outside"); await t.mouse(15, 400); assert.ok(!await open()); pass("a click beside a dialog closes it, one inside doesn't");
  await t.press("New list"); await t.run(`const a = document.querySelector("dialog textarea"); a.value = "Ramen"; a.dispatchEvent(new Event("input", { bubbles: true })); return 1;`); await t.mouse(15, 400); assert.ok(await open()); assert.ok(await t.says("Close without saving")); await t.shot("start-unsaved"); await t.mouse(15, 400); assert.ok(!await open()); await t.press("New list"); assert.ok(!await t.says("Close without saving")); await t.mouse(15, 400); assert.ok(!await open()); pass("a longer text being written takes a second click");
  const jo = await Tab.at("start-jo", 1280); await jo.front(); await jo.go("/"); await jo.press("Log in"); await jo.press("Create an account"); await jo.run(`const d = document.querySelector("dialog"), i = d.querySelectorAll("input"); for (const e of i) e.value = e.type === "password" ? "long enough pass" : "jo${stamp}"; d.querySelector("form").requestSubmit(); return 1;`); await jo.until("Save your recovery code"); assert.ok(await jo.says("gone for good")); const first = await jo.run(`return document.querySelector("dialog .code").textContent;`); await jo.shot("start-code"); await jo.size(390); assert.ok(await jo.fits()); await jo.shot("start-code-phone"); await jo.size(1280); await jo.mouse(15, 400); assert.ok(await jo.says("Save your recovery code")); await jo.press("I've saved it"); assert.ok(!await jo.says("Save your recovery code"));
  // Lost it, but still know the password: a new code, and the old one is dead.
  await jo.press("jo" + stamp); await jo.press("New recovery code"); await jo.shot("start-recode"); await jo.type({ password: "not my password" }); await wait(1500); assert.ok(!await jo.says("Save your recovery code")); assert.ok(await jo.run(`return !!document.querySelector("dialog .error").textContent;`));
  await jo.type({ password: "long enough pass" }); await jo.until("Save your recovery code"); const newer = await jo.run(`return document.querySelector("dialog .code").textContent;`); assert.notEqual(newer, first); await jo.press("I've saved it");
  assert.equal((await t.post("recode", { key: "cd".repeat(32) })).error, "wrong_password"); const lost = await Tab.at("start-lost", 390); await lost.go("/"); assert.equal((await lost.post("recode", { key: KEY })).error, "account_first");
  assert.equal((await lost.post("reset", { login: "jo" + stamp, code: first, key: KEY })).error, "wrong"); assert.equal((await lost.post("reset", { login: "jo" + stamp, code: newer, key: KEY })).login, "jo" + stamp); await lost.post("forget", {}); pass("a new recovery code takes the password, and ends the old one"); await t.front(); pass("the recovery code, shown once, waits for its button");
  await t.run(`[...document.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Start a wheel with Friday dinners").click(); return 1;`); await wait(1500); assert.ok(await t.run(`return location.pathname.startsWith("/r/");`)); pass("a list spins straight from the start page");
  await bo.go("/"); assert.deepEqual(await heads(bo), ["Friends"]); for (const p of [bo, t]) await p.post("forget", {}); await t.go("/"); assert.deepEqual(await heads(t), []); assert.ok(await t.says("Example")); pass("forgotten, the page is as new again");
  assert.deepEqual(errors, []); pass("no errors on the page");
} catch (e) { console.error("FAILED:", e.message, errors); process.exitCode = 1; }
await finish();
