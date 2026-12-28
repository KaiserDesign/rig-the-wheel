// The host goes away: the others see a button that counts down, and can take over only once the time is up. Also: Back between pop-ups, and buttons that stay on one line.
// Usage: node tests/host.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures). It waits a real minute.
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";
try {
  const [hana, gus, kim] = await Promise.all([Tab.at("ho-hana", 1280), Tab.at("ho-gus", 390), Tab.at("ho-kim", 1280)]);
  for (const [t, name] of [[hana, "Hana"], [gus, "Gus"], [kim, "Kim"]]) { await t.go("/"); await t.post("name", { name }); }
  const { code } = await hana.post("room", { title: "Takeover" }); await hana.go("/r/" + code); await hana.add("Tacos", "https://example.com/menu"); await hana.add("Ramen"); await gus.go("/r/" + code); await kim.go("/r/" + code);
  const claim = (t) => t.run(`const b = document.querySelector("[data-key=claim]"); return b && [b.textContent, b.disabled];`), setting = `document.querySelector("[data-key=stakeover]")`;

  await hana.press("Wheel settings"); assert.equal(await hana.run(`return ${setting}.value;`), "10"); assert.equal(await claim(gus), null);
  // It is ten minutes unless the host says otherwise; the count follows the setting.
  await hana.go("/"); await gus.until("Take over as host in"); const [ten, off] = await claim(gus); assert.match(ten, /^Take over as host in (10:00|9:5\d)$/); assert.ok(off); await gus.run(`document.querySelector("[data-key=claim]").scrollIntoView({ block: "center" }); return 1;`); await gus.shot("host-gone-phone"); await kim.shot("host-gone");
  await hana.go("/r/" + code); await wait(500); assert.equal(await claim(gus), null); pass("while the host is gone, the button is there but off, and counts down from ten minutes; it goes when they are back");
  await hana.press("Wheel settings"); await hana.run(`const s = ${setting}; s.value = "1"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await wait(400); assert.ok(await gus.says("someone else can take over after a minute now"));
  await hana.go("/"); await gus.until("Take over as host in 0:"); const from = Date.now(), [one] = await claim(gus); await wait(2100); const [later] = await claim(gus); assert.ok(Number(later.slice(-2)) < Number(one.slice(-2)), `${one} then ${later}`);
  // The server holds the time, whatever the page says.
  await gus.run(`const b = document.querySelector("[data-key=claim]"); b.disabled = false; b.click(); return 1;`); await wait(400); assert.ok(await gus.says("still has some time")); pass("the host sets the time, everyone reads it in the chat, and the server refuses anyone who is early");

  // Meanwhile: every pop-up that opened from another one has a way back to it.
  const heads = (t) => t.run(`return [document.getElementById("dialog-title").textContent, ...[...document.querySelectorAll("dialog .stack > .row.tight:first-child button")].map(b => b.textContent)];`);
  await kim.press("Kim"); assert.deepEqual(await heads(kim), ["Guest profile", "Close"]); await kim.run(`document.querySelector("dialog [name=name]").value = "Kimberly"; return 1;`);
  await kim.press("Remember this device"); assert.deepEqual(await heads(kim), ["Remember this device?", "Back", "Close"]); await kim.press("Create an account"); assert.deepEqual(await heads(kim), ["Create an account", "Back", "Close"]); await kim.shot("back-button");
  await kim.press("Back"); await kim.press("Back"); assert.deepEqual(await heads(kim), ["Guest profile", "Close"]); assert.equal(await kim.run(`return document.querySelector("dialog [name=name]").value;`), "Kimberly");
  await kim.press("Log in"); await kim.press("Create an account"); await kim.press("I already have an account"); assert.deepEqual(await heads(kim), ["Log in", "Back", "Close"]); await kim.press("Back"); assert.deepEqual(await heads(kim), ["Guest profile", "Close"]); await kim.press("Log in"); await kim.press("Close"); assert.ok(!await kim.run(`return document.querySelector("dialog").open;`));
  await kim.press("Kim"); assert.deepEqual(await heads(kim), ["Guest profile", "Close"]); await kim.press("Create an account");
  await kim.type({ login: "kim" + Date.now().toString(36), password: "a long password 1" }); await kim.until("Save your recovery code"); assert.deepEqual(await heads(kim), ["Save your recovery code", "Close"]); await kim.press("I've saved it"); await wait(600);
  await kim.press("Kim"); await kim.press("New recovery code"); assert.deepEqual(await heads(kim), ["New recovery code", "Back", "Close"]); await kim.shot("back-recovery"); await kim.press("Back"); assert.deepEqual(await heads(kim), ["Your account", "Close"]); await kim.press("Close"); pass("a pop-up opened from another one has Back beside Close; what was typed before is still there; a new recovery code can't be left by mistake");

  // An item's link shows that it leaves the site.
  assert.ok(await kim.run(`const p = document.querySelector("[data-key^=l] svg path").getAttribute("d"); document.querySelector("[data-key^=l]").click(); await new Promise(r => setTimeout(r, 300)); return document.querySelector("dialog a.button svg path").getAttribute("d") === p;`)); await kim.shot("leaving"); await kim.press("Close"); pass("the button of a link has the arrow out of a box, and so does the one that opens it");

  // No button's words take two lines, at any width. The runoff has the longest ones.
  const tall = (t) => t.run(`return [...document.querySelectorAll("button, a.button")].filter(b => b.checkVisibility() && b.textContent.trim() && !b.matches(".copybox, .steps button, .about, .look, .people button")).filter(b => { const r = document.createRange(); r.selectNodeContents(b); const tops = [...r.getClientRects()].filter(x => x.width > 1); return tops.length && Math.max(...tops.map(x => x.bottom)) - Math.min(...tops.map(x => x.top)) > 1.9 * parseFloat(getComputedStyle(b).fontSize) || b.scrollWidth > b.clientWidth + 1; }).map(b => b.textContent);`);
  const lee = await Tab.at("ho-lee", 390); await lee.go("/"); await lee.post("name", { name: "Lee" }); const own = await lee.post("room", { title: "One line" }); await lee.go("/r/" + own.code); for (const x of ["Tacos", "Ramen", "Pizza"]) await lee.add(x);
  const at = async (what) => { for (const w of [320, 390, 900, 1000, 1280]) { await lee.size(w); assert.deepEqual(await tall(lee), [], `${what}, ${w}`); assert.ok(await lee.fits(), `${what} fits ${w}`); } };
  await at("the list"); await lee.press("Ready to spin"); await at("the wheel"); await lee.size(1000); await lee.front();
  await lee.run(`document.querySelector("[data-key=sdropWinners]").click(); return 1;`); for (const _ of [1, 2]) { await lee.press("Spin"); await wait(8000); }
  await lee.press("Make a runoff wheel"); await wait(300); await lee.run(`const b = [...document.querySelectorAll("dialog button.main")].at(-1); b.click(); return 1;`); await wait(600); await lee.until("Spin the runoff"); await at("a runoff"); await lee.size(1000); await lee.press("Spin the runoff"); await wait(8000); await lee.until("Spin the runoff again"); await at("after a runoff"); await lee.shot("runoff-again"); await lee.size(320); await lee.shot("runoff-again-320"); pass("the words on a button stay on one line, from 320 to 1280 px");

  await wait(Math.max(0, 60500 - (Date.now() - from))); assert.deepEqual(await claim(kim), ["Take over as host", false]); await kim.press("Take over as host"); await kim.until("Wheel settings"); await hana.go("/r/" + code); await wait(500); assert.ok(!await hana.has("Wheel settings")); pass("after the time anyone can take over, and the old host comes back as a guest");
  assert.deepEqual(errors, []);
} catch (e) { console.error("FAILED:", e.message); process.exitCode = 1; }
await finish();
