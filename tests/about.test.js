// Descriptions, characters left and two-line names, through the real page, as a host and a guest on a phone.
// Usage: node tests/about.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures of each step)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

try {
  const host = await Tab.at("about-host", 1200), guest = await Tab.at("about-guest", 390);
  for (const [t, name] of [[host, "Hana"], [guest, "Gus"]]) { await t.go("/"); await t.post("name", { name }); }
  const code = (await host.post("room", { title: "Dinner on Friday" })).code;
  await host.go("/r/" + code); await guest.go("/r/" + code);
  const left = (t, box) => t.run(`const b = [...document.querySelectorAll(".compose [name=${box}]")].at(-1).parentElement.querySelector(".chars"); return { n: b.textContent, few: b.classList.contains("few") };`);
  const write = (t, box, text) => t.run(`const b = [...document.querySelectorAll(".compose [name=${box}]")].at(-1); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event("input", { bubbles: true })); return 1;`);
  const submit = (t) => t.run(`[...document.querySelectorAll("form.compose")].at(-1).requestSubmit(); return 1;`).then(() => wait(500));
  // The page's parts: none may lie on top of another.
  const apart = (t) => t.run(`const parts = [...document.querySelectorAll("#main .card, #main .entries, #main .compose, #main .wheel, #main h1")].filter(e => e.checkVisibility()), hit = []; for (const a of parts) for (const b of parts) if (a !== b && !a.contains(b) && !b.contains(a)) { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) hit.push(a.className + " / " + b.className); } return hit;`);
  const long = "The thin crust at Lucali is the best in town, and they have a table for six at eight. It's cash only, so bring some. The calzone feeds two people, and there's a bakery next door that stays open late if anyone still wants dessert after all of that.";

  assert.deepEqual(await left(guest, "text"), { n: "50", few: false }); await write(guest, "text", "Lucali"); assert.equal((await left(guest, "text")).n, "44");
  await write(guest, "text", "The Lord of the Rings: The Fellowship of the Ring"); assert.deepEqual(await left(guest, "text"), { n: "1", few: true }); await guest.shot("about-few");
  assert.ok(await guest.run(`const b = document.querySelector(".compose [name=text]"), l = b.parentElement.querySelector(".chars").getBoundingClientRect(), r = b.getBoundingClientRect(); return l.right <= r.right && l.bottom <= r.bottom && l.left >= r.right - parseFloat(getComputedStyle(b).paddingRight);`), "the count sits in the box, clear of the text");
  pass("the name's box counts down from 50, and stands out near the end");

  await write(guest, "text", "Lucali"); await guest.press("+ Description"); assert.equal((await left(guest, "about")).n, "300"); await write(guest, "about", long); assert.equal((await left(guest, "about")).n, String(300 - long.length)); assert.ok(await guest.fits()); await guest.shot("about-writing");
  await submit(guest); assert.ok(await host.says("thin crust at Lucali")); assert.equal((await left(guest, "text")).n, "50"); assert.ok(!await guest.run(`return document.querySelector(".compose [name=about]").checkVisibility();`)); pass("a guest adds a description, everyone sees it, and the form starts again empty");

  const shown = (t) => t.run(`const b = document.querySelector(".about"), s = b.querySelector("span"); return { open: b.getAttribute("aria-expanded"), cut: s.scrollHeight > s.clientHeight + 1, lines: Math.round(s.clientHeight / parseFloat(getComputedStyle(s).lineHeight)) };`);
  assert.deepEqual(await shown(guest), { open: "false", cut: true, lines: 2 }); await guest.run(`document.querySelector(".about").click(); return 1;`); await wait(200);
  let s = await shown(guest); assert.ok(s.open === "true" && !s.cut && s.lines > 2); await host.add("Ramen"); s = await shown(guest); assert.ok(s.open === "true" && !s.cut); await guest.shot("about-open"); assert.ok(await guest.fits()); for (const t of [guest, host]) assert.deepEqual(await apart(t), []); pass("two lines show, a tap opens the rest, and it stays open when the list changes");

  await host.add("The Cheesecake Factory"); await host.add("Spirited Away and Totoro"); await guest.press("Edit"); assert.equal(await guest.run(`return document.querySelector("dialog [name=about]").value;`), long);
  await write(guest, "about", "Best thin crust in town."); await submit(guest); assert.ok(await host.says("Best thin crust in town.") && !await host.says("cash only")); pass("whoever added it can change it");

  await guest.press("I'm ready"); await host.press("Everyone's ready"); await wait(500); assert.ok(await guest.says("Best thin crust")); assert.ok(await guest.fits()); await guest.shot("about-voting"); await host.shot("about-voting-wide"); for (const t of [guest, host]) assert.deepEqual(await apart(t), []); pass("it's there while voting");
  await guest.press("▲"); await guest.press("Submit my votes"); await host.press("Everyone's ready"); await wait(700);
  const wheel = await host.run(`return [...document.querySelectorAll(".wheel .slice text")].map(t => { const g = t.closest(".wheel").querySelector("svg"), b = t.getBBox(); return { lines: [...t.querySelectorAll("tspan")].map(s => s.textContent), long: b.width }; });`);
  assert.ok(wheel.some(w => w.lines.join("|") === "The Cheesecake|Factory"), JSON.stringify(wheel)); assert.ok(wheel.every(w => w.long < 80)); assert.ok(!wheel.some(w => /thin crust/.test(w.lines.join(" ")))); await host.shot("about-wheel"); await guest.shot("about-wheel-phone"); for (const t of [guest, host]) assert.deepEqual(await apart(t), []); pass("the wheel shows long names on two lines, and never a description");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 4).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
