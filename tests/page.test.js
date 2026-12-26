// Plays one whole wheel through the real page, as a host and a guest, in a hidden browser. Any error on the page fails it.
// Usage: node tests/page.test.js http://127.0.0.1:8795   (BROWSER=path to Edge or Chrome, if it isn't found)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

try {
  const host = await Tab.at("host", 1200), guest = await Tab.at("guest", 390), join = async (t, name, path) => { await t.go("/"); await t.run(`await fetch("/api/name", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "${name}" }) }); return 1;`); await t.go(path); };
  const buttons = (t) => t.run(`return [...document.querySelectorAll("#top button:not(.look)")].map(b => b.textContent);`);
  await host.go("/"); assert.deepEqual(await buttons(host), ["Log in"]);
  await join(host, "Hana", "/"); assert.deepEqual(await buttons(host), ["Hana"]);
  const code = await host.run(`return (await fetch("/api/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Page test" }) }).then(r => r.json())).code;`);
  await host.go("/r/" + code); await join(guest, "Gus", "/r/" + code);

  await host.add("Tacos"); await host.add("Pizza");
  await guest.add("Ramen", "banana"); assert.ok(await guest.says("isn't a web address"));
  await guest.add("Ramen", "Our page https://www.notion.so/Menu-0123"); assert.ok(await host.says("notion.so")); pass("a guest adds an option; a bad link says why, a pasted title and link works");

  assert.ok(await host.says("0 of 1") || await host.says("0/1"));
  await guest.press("I'm ready"); assert.ok(await host.says("1 of 1") || await host.says("1/1")); pass("a guest says they're ready while adding, and the host sees it");
  await guest.press("Not ready"); assert.ok(await host.says("0 of 1") || await host.says("0/1")); await guest.press("I'm ready"); pass("and can take it back");

  await host.press("Everyone's ready"); await wait(700);
  await guest.press("▲"); await guest.press("Submit my votes"); assert.ok(await host.says("votes in")); assert.ok(await guest.has("Change my votes")); pass("a guest votes and submits, and the host sees it");
  assert.ok(await guest.fits() && await host.fits());
  // on a phone: the arrows sit side by side, a short option takes one low line (the host's too), and the grid scrolls away
  const lines = (t) => t.run(`return [...document.querySelectorAll(".entries li")].map(li => { const v = [...li.querySelectorAll(".vote")].map(b => Math.round(b.getBoundingClientRect().top)); return { level: !v.length || Math.max(...v) - Math.min(...v) < 10, tall: li.querySelector(".site") ? 0 : Math.round(li.getBoundingClientRect().height) }; });`);
  await host.size(375); for (const w of [375, 320]) { await guest.size(w); await wait(200); for (const t of [guest, host]) for (const l of await lines(t)) assert.ok(l.level && l.tall <= 80, `${w}: ${JSON.stringify(l)}`); assert.ok(await guest.fits() && await host.fits()); }
  await guest.run(`scrollTo(0, document.body.scrollHeight); return 1;`); await wait(200); assert.ok(await guest.run(`return document.querySelector(".pull").getBoundingClientRect().bottom < innerHeight && getComputedStyle(document.querySelector(".pull")).position !== "sticky";`)); await guest.run(`scrollTo(0, 0); return 1;`);
  await guest.size(390); await host.size(1200); pass("voting on a phone: arrows side by side, low lines, and the grid scrolls away");

  await host.press("Everyone's ready"); await wait(700);
  assert.ok(!await guest.has("Spin")  || await guest.run(`return button("Spin").disabled;`)); await host.press("Spin"); await wait(8500);
  await host.press("Go with this"); assert.ok(await guest.says("ecided")); pass("the host spins and decides; the guest sees the result and can't spin");
  assert.ok(await guest.fits() && await host.fits()); pass("nothing runs off the side of a phone or a laptop");

  const bg = (t) => t.run(`return getComputedStyle(document.body).backgroundColor;`), dark = await bg(host);
  await host.press("Back to adding"); await wait(500); assert.equal(await bg(host), dark); await host.run(`document.querySelector(".look").click(); return 1;`); const light = await bg(host); assert.notEqual(light, dark);
  const fills = await host.run(`await new Promise(r => setTimeout(r, 200)); const el = document.createElement("i"); document.body.append(el); const all = [0, 1, 2].map(p => { el.className = "k5 p" + p; return getComputedStyle(el).getPropertyValue("--c").trim(); }); el.remove(); return all;`); assert.deepEqual(fills, ["#ffc845", "#fbf7ec", "#2b2f36"]);
  await host.press("Start voting"); await wait(500); assert.equal(await bg(host), light);
  // the light look keeps its three colours on a wheel that has landed, and its big button has the same edge as the others
  const seen = await host.run(`const box = document.createElement("div"); box.innerHTML = '<div class="wheel"><svg><g class="turn">' + [0, 1, 2].map(p => '<g class="slice k0 p' + p + (p ? " lost" : "") + '"><path d="M0 0L9 0L9 9Z"/></g>').join("") + '</g></svg></div><button class="main">a</button><button class="main lever">b</button>'; document.body.append(box); await new Promise(r => setTimeout(r, 300));
    const css = (e) => getComputedStyle(e), out = { fills: [...box.querySelectorAll("path")].map(e => css(e).fill), edges: [...box.querySelectorAll("button")].map(e => css(e).boxShadow.match(/rgba?\\([^)]*\\)/)[0]) }; box.remove(); return out;`);
  assert.deepEqual(seen.fills, ["rgb(255, 200, 69)", "rgb(251, 247, 236)", "rgb(43, 47, 54)"]); assert.equal(seen.edges[0], seen.edges[1]); pass("the light look: a landed wheel keeps gold, white and dark gray, and gold buttons share one edge"); await host.go("/"); assert.equal(await bg(host), light); assert.equal(await bg(guest), dark);
  const match = await host.run(`const c = (e) => getComputedStyle(e).getPropertyValue("--c").trim(), wheel = [...document.querySelectorAll(".try .slice")].map(c), boxes = [...document.querySelectorAll(".try .num")]; return { wheel, boxes: boxes.map(c), fill: boxes.map(b => getComputedStyle(b).backgroundColor) };`);
  assert.deepEqual(match.boxes, match.wheel); assert.ok(match.fill.includes("rgb(255, 200, 69)") && match.fill.includes("rgb(43, 47, 54)")); pass("the light look: each number in the list wears its slice's colour");
  await host.run(`document.querySelector(".look").click(); return 1;`); assert.equal(await bg(host), dark); pass("one look on every step; switching it lasts, and changes nobody else's");
  // someone on their own wheel, then a visitor
  await host.go("/"); const own = await host.run(`return (await fetch("/api/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Mine" }) }).then(r => r.json())).code;`);
  await host.go("/r/" + own); await host.add("Tea"); await host.add("Coffee"); assert.ok(!await host.has("Skip voting")); await host.press("Next: vote"); await wait(700);
  assert.ok(await host.has("Skip voting")); await host.press("▲"); await host.press("▲"); await host.press("▲"); assert.ok(await host.says("+3")); assert.ok(!await host.has("Skip voting")); await host.press("Build the wheel"); await wait(700); assert.ok(await host.says("80%")); pass("alone, adding leads to voting, and three votes on your own option count");
  await guest.go("/r/" + own); for (let i = 0; i < 20 && !await host.says("Gus joined"); i++) await wait(200); assert.ok(await host.says("Gus joined")); assert.ok(!await guest.says("Keep them")); await host.press("Remove them"); assert.ok(await host.says("50%") && !await host.says("Gus joined")); pass("a visitor joins, and one press takes the extra votes off");
  assert.ok(!await host.says("hortlist")); assert.ok(await guest.fits() && await host.fits());

  assert.deepEqual(await buttons(guest), ["Gus"]); await guest.press("Gus"); await guest.run(`document.querySelector("dialog [name=name]").value = "Gus Tāne " + Date.now().toString(36); return 1;`); await guest.press("Create an account");
  assert.match(await guest.run(`return document.querySelector("dialog [name=login]").value;`), /^gus_tane_[a-z0-9]+$/); await guest.run(`const d = document.querySelector("dialog"); d.querySelector("[name=password]").value = "a long password"; d.querySelector("form").requestSubmit(); return 1;`);
  for (let i = 0; i < 20 && !await guest.has("I've saved it"); i++) await wait(300);
  const saved = await guest.run(`return document.querySelector("dialog .code").textContent;`);
  await guest.press("I've saved it"); assert.equal((await buttons(guest)).length, 1); assert.ok(await host.says("Gus Tāne")); await guest.go("/"); assert.ok(await guest.says("with Hana")); assert.ok(await guest.fits()); pass("one account button everywhere; an account starts with the name filled in, and keeps the wheel and its people");
  // the name others see can change; the username, which logs in, stays, and the page says so
  const login = await guest.run(`return (await fetch("/api/me").then(r => r.json())).login;`), type = (o) => guest.run(`const d = document.querySelector("dialog"); for (const [k, v] of Object.entries(${JSON.stringify(o)})) d.querySelector("[name=" + k + "]").value = v; d.querySelector("form").requestSubmit(); return 1;`);
  await guest.run(`document.querySelector("#top button:not(.look)").click(); return 1;`); await wait(300); assert.ok(await guest.says("Username: " + login)); await type({ name: "Gus the Second" }); await wait(500); assert.ok(await guest.says("You still log in as " + login)); pass("changing the shown name says the username stays the same");
  await guest.run(`document.querySelector("#top button:not(.look)").click(); return 1;`); await wait(300); await guest.press("Log out"); await wait(500);
  await guest.press("Log in"); await guest.press("Use your recovery code"); assert.ok(saved); await type({ login, code: saved, password: "another long password" });
  for (let i = 0; i < 20 && !await guest.has("I've saved it"); i++) await wait(300);
  assert.ok(!await guest.says(saved)); await guest.press("I've saved it"); assert.deepEqual(await buttons(guest), ["Gus the Second"]); pass("the recovery code from sign-up sets a new password through the page, and hands over a new code");
  await guest.run(`await fetch("/api/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return 1;`);
  assert.deepEqual(errors, []); pass("no errors on either page");
} catch (e) { console.error("FAILED:", e.message, errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
