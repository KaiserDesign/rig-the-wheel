// The wheel under a finger, the flag, and "everyone's out", through the real page in a hidden browser.
// Usage: node tests/wheel.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures of each step)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

try {
  const [host, guest] = await Promise.all([Tab.at("wheelhost", 1200), Tab.at("wheelguest", 390)]);
  for (const [t, name] of [[host, "Hana"], [guest, "Gus"]]) { await t.go("/"); await t.post("name", { name }); }
  await guest.go("/"); assert.ok(await guest.run(`const all = [...document.querySelectorAll("#top > *")].map(e => e.getBoundingClientRect()); return all.length === 4 && all.every((r, i) => r.right <= innerWidth && (!i || r.left >= all[i - 1].right)) && !document.querySelector("main select");`)); assert.ok(await guest.fits()); await guest.shot("top-phone");
  await guest.run(`document.querySelector("#top .tongue").click(); return 1;`); await wait(300); assert.equal(await guest.run(`return document.querySelectorAll("dialog .langs svg.flag > *").length > 10 && document.querySelectorAll("dialog .langs button").length;`), 5); assert.equal(await guest.run(`return document.querySelectorAll("dialog .langs button:not(:disabled)").length;`), 1); assert.ok(await guest.says("Only English for now")); await guest.shot("flags-phone"); await guest.press("Close");
  await guest.press("Gus"); assert.ok(!await guest.run(`return !!document.querySelector("dialog select");`)); await guest.press("Close"); pass("the language is a flag at the top, and gone from the start page and the account box");

  // where a point of the wheel is on the page, and what is really there to be pressed
  const tap = (t, far) => t.front().then(() => t.run(`const w = [...document.querySelectorAll(".wheel")].find(seen); w.scrollIntoView({ block: "center" }); await new Promise(r => setTimeout(r, 100)); const b = w.getBoundingClientRect(), x = b.left + b.width / 2 + b.width * ${far}, y = b.top + b.height * 0.509, hit = document.elementFromPoint(x, y); hit.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y })); return hit.tagName;`));
  const turned = (t, part) => t.front().then(() => t.run(`const w = [...document.querySelectorAll(".wheel")].find(seen), m = () => getComputedStyle(w.querySelector("${part}")).transform; const a = m(); await new Promise(r => setTimeout(r, 250)); return a !== m();`));
  const code = (await host.post("room", { title: "Dinner" })).code; await host.go("/r/" + code); await guest.go("/r/" + code);
  for (const x of ["Tacos", "Pizza", "Liver"]) await host.add(x); await wait(400);
  for (const t of [host, guest]) assert.ok(!await t.run(`return [...document.querySelectorAll(".wheel")].some(seen);`)); pass("while the list is open there is no wheel to give the votes away");
  await guest.run(`document.querySelector('[aria-label="Downvote: Liver"]').click(); return 1;`); await wait(300); await guest.press("Ready to spin"); await host.press("Ready to spin"); await wait(700);
  assert.ok(await host.run(`return document.querySelector("dialog").open;`)); assert.ok(await host.says("Drop it?") && await host.says("Everyone else voted against it.")); assert.ok(!await guest.run(`return document.querySelector("dialog").open;`)); assert.ok(await host.run(`const [a, b] = [...document.querySelectorAll("dialog .answers button")].map(x => x.getBoundingClientRect()); return Math.abs(a.top - b.top) < 2 && a.right < b.left && a.top > document.querySelector("dialog .drop p").getBoundingClientRect().bottom - 1;`), "side by side, under the words"); await host.shot("drop"); await host.press("Close");
  assert.ok(await host.says("Drop Liver?")); assert.ok(await host.says("Everyone's out") && await guest.says("Everyone's out")); assert.ok(await guest.fits()); await guest.shot("out-phone"); pass("everyone against it: a tag for all, a box for the host, and the question stays until it's answered");
  await host.press("Drop it"); assert.ok(!await host.says("Drop Liver?")); assert.ok(await guest.says("Sitting this one out")); assert.ok(await guest.says("Everyone's out")); await host.run(`document.querySelector("dialog").open && document.querySelector("dialog").close(); return 1;`); pass("dropping it sits it out");

  await tap(guest, 0.3); await wait(400); assert.ok(await guest.says("Only the host spins in this room.")); assert.ok(!await turned(host, ".turn"));
  await tap(guest, 0); assert.ok(await turned(guest, ".well")); assert.ok(!await turned(guest, ".turn") && !await turned(host, ".well") && !await turned(host, ".turn")); pass("a guest's press on the wheel says who spins; the middle spins for them alone");
  const under = await tap(host, 0.3); await wait(300); await host.shot("host-press"); const both = [await turned(host, ".turn"), await turned(guest, ".turn")]; assert.deepEqual(both, [true, true], "pressed " + under); assert.ok(!await turned(host, ".well")); pass("the host's press on the wheel spins it for everyone, and the middle stays out of it");
  await wait(7500); await host.shot("landed"); const plate = () => host.run(`return getComputedStyle([...document.querySelectorAll(".wheel .hubnum")].find(e => e.closest(".wheel").checkVisibility())).visibility;`);
  assert.equal(await plate(), "visible"); await tap(host, 0); await wait(100); assert.equal(await plate(), "hidden"); await wait(11000); assert.equal(await plate(), "visible"); pass("the winner's number steps aside while the middle spins, and comes back");
  await host.press("Wheel settings"); await host.run(`document.querySelector('[data-key="sdropOuts"]').click(); return 1;`); await wait(300); await host.shot("settings"); assert.ok(await host.run(`return document.querySelector('[data-key="sdropOuts"]').checked;`)); await host.press("Wheel settings"); pass("the setting is there and sticks");
  assert.deepEqual(errors, []); pass("no errors on either page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 4).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
