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
  await guest.add("Ramen", "Our page https://www.notion.so/Menu-0123"); assert.ok(await host.run(`return !!document.querySelector('.extra[title="notion.so"]');`)); pass("a guest adds an option; a bad link says why, a pasted title and link works");

  assert.ok(await host.says("0 of 1 ready"));
  await guest.press("Ready to spin"); assert.ok(await host.says("1 of 1 ready")); pass("a guest says they're ready, and the host sees it");
  assert.ok(!await guest.run(`return seen(document.querySelector("form.compose"));`)); await guest.press("Change my votes"); assert.ok(await guest.says("Hana is told")); await guest.press("Stay ready"); assert.ok(await host.says("1 of 1 ready"));
  await guest.press("▲"); assert.ok(await guest.says("Go back?") && await host.says("1 of 1 ready")); await guest.press("Go back"); assert.ok(await host.says("0 of 1 ready")); assert.ok(await host.run(`return document.querySelector("#toast").textContent.includes("Gus went back to change something");`)); assert.ok(await guest.run(`return document.querySelector(".vote.up").getAttribute("aria-pressed") === "true";`));
  await guest.press("▲"); await guest.press("Ready to spin"); pass("going back takes a warning first, the host is told, and the vote that asked for it counts");
  // what this round took away, and where it went
  for (const gone of ["Leave", "Settings", "Save all as a list", "Code "]) assert.ok(!await host.has(gone) && !await host.run(`return seen(document.querySelector(".facts") || document.createElement("i"));`), gone); assert.ok(await host.says("Who's here") && await host.has("Wheel settings") && !await guest.has("Wheel settings")); await host.press("Wheel settings"); assert.ok(await host.run(`const b = document.querySelector("[data-key=rules]"), box = document.getElementById("rules"); return !document.querySelector("dialog").open && box.checkVisibility() && b.getAttribute("aria-expanded") === "true" && b.getBoundingClientRect().bottom < document.querySelector(".side").getBoundingClientRect().top && box.querySelectorAll("select").length === 2 && box.querySelectorAll("[role=switch]").length === 2;`)); await host.press("Wheel settings"); assert.ok(!await host.run(`return document.getElementById("rules").checkVisibility();`));
  await host.press("Invite"); assert.ok(await host.says("Wheel code") && await host.says(code)); await host.press("Close"); pass("the code sits behind Invite; the settings open in place above Who's here, for the host, and only three choices or more get a menu");

  // the first stage: what can be added, then the list to vote on. The wheel waits for the spin, because its slices would show votes that are still secret
  const order = (t) => t.run(`const y = (q) => document.querySelector(q).getBoundingClientRect().top; return !document.querySelector(".dial").checkVisibility() && y(".compose") < y(".room .left .entries") && !document.querySelector("canvas");`); assert.ok(await order(host)); for (const t of [host, guest]) assert.ok(!await t.run(`return document.querySelector(".dial").checkVisibility();`) && await t.says("Votes are hidden from the others until the spin"));
  await host.press("Paste several"); assert.ok(!await host.run(`return document.querySelector("form.compose").checkVisibility();`)); await host.press("Single"); assert.ok(await host.run(`return document.querySelector("form.compose").checkVisibility();`)); pass("three tabs to add options, and no wheel while the votes are secret");
  await host.add("Soup"); assert.ok(await guest.says("New")); pass("the list stays open for the rest, and what comes after your ready is marked");
  const arrow = (t, d) => t.run(`const b = document.querySelector(".vote.${d}"); await new Promise(r => setTimeout(r, 400)); const c = getComputedStyle(b); return [c.color, c.borderTopColor, c.backgroundColor];`), G = "rgb(47, 163, 107)", O = "rgb(255, 90, 31)", W = "rgb(255, 255, 255)";
  assert.deepEqual((await arrow(guest, "up")).slice(0, 2), [G, G]); assert.deepEqual((await arrow(guest, "down")).slice(0, 2), [O, O]);
  await guest.press("▼"); await guest.press("Go back"); assert.deepEqual(await arrow(guest, "down"), [W, W, O]); await guest.press("▲"); assert.deepEqual(await arrow(guest, "up"), [W, W, G]); assert.deepEqual((await arrow(guest, "down")).slice(0, 2), [O, O]); pass("the arrows: green and orange outlines, filled with white once pressed");
  assert.ok(!await host.run(`return /▲\\d|%/.test(document.querySelector(".room .left").innerText);`)); pass("the host sees no votes either");
  assert.ok(await guest.fits() && await host.fits());
  // on a phone: the arrows sit side by side, and a short option takes one low line (the host's too)
  const lines = (t) => t.run(`return [...document.querySelectorAll(".entries li")].map(li => { const v = [...li.querySelectorAll(".vote")].map(b => Math.round(b.getBoundingClientRect().top)); return { level: !v.length || Math.max(...v) - Math.min(...v) < 10, tall: li.querySelector(".extra") ? 0 : Math.round(li.getBoundingClientRect().height) }; });`);
  await guest.shot("list-phone"); await host.shot("list-wide"); await guest.run(`document.querySelector(".look").click(); return 1;`); await wait(400); await guest.shot("list-phone-light"); await guest.run(`document.querySelector(".look").click(); return 1;`);
  await host.size(375); for (const w of [375, 320]) { await guest.size(w); await wait(200); for (const t of [guest, host]) for (const l of await lines(t)) assert.ok(l.level && l.tall <= 80, `${w}: ${JSON.stringify(l)}`); assert.ok(await guest.fits() && await host.fits()); }
  await guest.size(390); await host.size(1200); pass("voting on a phone: arrows side by side and low lines");

  await guest.press("Ready to spin"); await wait(300); await host.press("Ready to spin"); await wait(700); assert.ok(!await guest.has("Suggest a late option") && !await host.has("Add a late option") && !await guest.has("Ask to remove"));
  assert.ok(!await guest.has("Spin")  || await guest.run(`return button("Spin").disabled;`)); await host.press("Spin"); await wait(8500);
  for (const t of [host, guest]) assert.ok(await t.says("Winning spin 01")); // Everyone is in on Tacos: when it wins there is nothing to run off yet; when another item wins, those two can go.
  const tacos = (await host.run(`return document.querySelector(".verdict").textContent;`)).includes("Tacos"); assert.ok(await host.run(tacos ? `return button("A runoff needs two different winners").disabled;` : `return !button("Make a runoff wheel").disabled;`), `Tacos won: ${tacos}`); assert.ok(!await guest.has("A runoff") && !await guest.has("Make a runoff wheel")); assert.ok(await guest.run(`return button("Host will spin").disabled;`) && !await host.has("Undo") && !await host.has("Go with this")); assert.ok(await guest.run(`return document.querySelector(".verdict").getBoundingClientRect().height < 330;`)); pass("every spin has a winner at once, with its number; the guest sees it and can't spin");
  await host.press("Spin again"); await wait(8500); assert.ok(await guest.says("Winning spin 02") && await guest.says("#1")); assert.ok(!await guest.has("Remove"));
  const rm = () => host.run(`document.querySelector('.log-of-spins li button').click(); return document.querySelector('.log-of-spins li button').textContent;`); assert.equal(await rm(), "Sure?"); await rm(); await wait(400); assert.ok(!await guest.says("Winning spin") && !await guest.says("#2") && await guest.says("#1")); await host.press("Spin"); await wait(8500); assert.ok(await guest.says("Winning spin 03")); pass("the host takes a result out, and the numbers count on");
  await host.press("Save list"); assert.ok(await host.says("Remember this device?")); await host.press("Close");
  assert.ok(await guest.fits() && await host.fits()); pass("nothing runs off the side of a phone or a laptop");

  const bg = (t) => t.run(`return getComputedStyle(document.body).backgroundColor;`), dark = await bg(host);
  assert.ok(!await host.has("Back to add and vote")); await host.press("1Add and vote"); assert.ok(await host.says("Go back?")); await host.press("Stay here"); assert.ok(await guest.run(`return document.querySelector(".dial").checkVisibility();`)); await host.run("history.back(); return 1;"); await wait(500); assert.ok(await host.says("Go back?"), "the browser's back button asks the same"); assert.equal(await host.run("return location.pathname;"), "/r/" + code); await host.press("Go back"); await wait(500); assert.ok(await guest.says("Votes are hidden from the others")); assert.equal(await bg(host), dark); await host.run(`document.querySelector(".look").click(); return 1;`); const light = await bg(host); assert.notEqual(light, dark);
  const fills = await host.run(`await new Promise(r => setTimeout(r, 200)); const el = document.createElement("i"); document.body.append(el); const all = [0, 1, 2].map(p => { el.className = "k5 p" + p; return getComputedStyle(el).getPropertyValue("--c").trim(); }); el.remove(); return all;`); assert.deepEqual(fills, ["#ffc845", "#fbf7ec", "#2b2f36"]);
  await host.run(`document.querySelector("[data-key=tabspin]").click(); return 1;`); assert.ok(await host.says("Still busy: Gus")); await host.press("Wait"); await host.press("Spin before everyone's ready"); await wait(500); assert.equal(await bg(host), light);
  // the light look keeps its three colours on a wheel that has landed, and its big button has the same edge as the others
  const seen = await host.run(`const box = document.createElement("div"); box.innerHTML = '<div class="wheel"><svg><g class="turn">' + [0, 1, 2].map(p => '<g class="slice k0 p' + p + (p ? " lost" : "") + '"><path d="M0 0L9 0L9 9Z"/></g>').join("") + '</g></svg></div><button class="main">a</button><button class="main lever">b</button>'; document.body.append(box); await new Promise(r => setTimeout(r, 300));
    const css = (e) => getComputedStyle(e), out = { fills: [...box.querySelectorAll("path")].map(e => css(e).fill), edges: [...box.querySelectorAll("button")].map(e => css(e).boxShadow.match(/rgba?\\([^)]*\\)/)[0]) }; box.remove(); return out;`);
  assert.deepEqual(seen.fills, ["rgb(255, 200, 69)", "rgb(251, 247, 236)", "rgb(43, 47, 54)"]); assert.equal(seen.edges[0], seen.edges[1]); pass("the light look: a landed wheel keeps gold, white and dark gray, and gold buttons share one edge"); await host.go("/"); assert.equal(await bg(host), light); assert.equal(await bg(guest), dark);
  await host.run(`document.querySelector(".look").click(); return 1;`); assert.equal(await bg(host), dark); pass("one look on every step; switching it lasts, and changes nobody else's");
  // the numbers in the list wear their slices' colours, on a real wheel in the light look
  const lit = (await host.post("room", { title: "Lit" })).code; await host.go("/r/" + lit); for (const x of ["One", "Two", "Three", "Four"]) await host.add(x); await host.press("Ready to spin"); await host.run(`document.querySelector(".look").click(); return 1;`); await wait(400);
  const match = await host.run(`const c = (e) => getComputedStyle(e).getPropertyValue("--c").trim(), wheel = [...document.querySelectorAll(".dial .slice")].map(c), boxes = [...document.querySelectorAll(".room .left .num")]; return { wheel, boxes: boxes.map(c), fill: boxes.map(b => getComputedStyle(b).backgroundColor) };`);
  assert.deepEqual([...match.boxes].sort(), [...match.wheel].sort()); assert.equal(match.boxes.length, 4); assert.ok(match.fill.includes("rgb(255, 200, 69)") && match.fill.includes("rgb(43, 47, 54)")); pass("the light look: each number in the list wears its slice's colour");
  await host.run(`document.querySelector(".look").click(); return 1;`);
  // someone on their own wheel, then a visitor
  await host.go("/"); const own = await host.run(`return (await fetch("/api/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Mine" }) }).then(r => r.json())).code;`);
  await host.go("/r/" + own); await host.add("Tea"); await host.add("Coffee"); await host.press("▲"); await host.press("▲"); await host.press("▲"); assert.ok(await host.says("+3")); await host.press("Ready to spin"); await wait(700); assert.ok(await host.says("80%")); pass("alone, three votes on your own option count");
  await guest.go("/r/" + own); for (let i = 0; i < 20 && !await host.says("Gus joined"); i++) await wait(200); assert.ok(await host.says("80%") && !await host.has("Remove them")); pass("a visitor who walks in while the wheel is up changes nothing on it");
  await host.press("1Add and vote"); await host.press("Go back"); await host.until("Keep those votes?"); assert.ok(!await guest.says("Keep them")); await host.press("Close"); await host.press("Spin before everyone's ready"); assert.ok(await host.says("Before the wheel shows") && await guest.says("Votes are hidden from the others")); await host.press("Remove them"); await host.until("50%"); await guest.until("50%"); pass("votes on one's own items are settled before the wheel shows, never after");
  assert.ok(!await host.says("hortlist")); assert.ok(await guest.fits() && await host.fits());

  assert.deepEqual(await buttons(guest), ["Start a wheel", "Gus"]); await guest.press("Gus"); await guest.run(`document.querySelector("dialog [name=name]").value = "Gus Tāne " + Date.now().toString(36); return 1;`); await guest.press("Create an account");
  assert.match(await guest.run(`return document.querySelector("dialog [name=login]").value;`), /^gus_tane_[a-z0-9]+$/); await guest.run(`const d = document.querySelector("dialog"); d.querySelector("[name=password]").value = "a long password"; d.querySelector("form").requestSubmit(); return 1;`);
  for (let i = 0; i < 20 && !await guest.has("I've saved it"); i++) await wait(300);
  const saved = await guest.run(`return document.querySelector("dialog .code").textContent;`);
  await guest.press("I've saved it"); assert.equal((await buttons(guest)).length, 2); assert.ok(await host.says("Gus Tāne")); await guest.go("/"); assert.ok(await guest.says("with Hana")); assert.ok(await guest.fits()); pass("one account button everywhere; an account starts with the name filled in, and keeps the wheel and its people");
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
