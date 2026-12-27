// The chat: a box under "Who's here" on a computer, and behind its button on a phone, through the real page in a hidden browser.
// Usage: node tests/chat.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures of each step)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

try {
  const [host, guest, small] = await Promise.all([Tab.at("chathost", 1280), Tab.at("chatguest", 390), Tab.at("chatsmall", 900)]);
  for (const [t, name] of [[host, "Hana"], [guest, "Gus"], [small, "Sam"]]) { await t.go("/"); await t.post("name", { name }); }
  const code = (await host.post("room", { title: "Dinner" })).code; await Promise.all([host, guest, small].map(t => t.go("/r/" + code))); await host.until("Who's here"); await guest.until("Ready to spin"); await small.until("Ready to spin");
  for (const x of ["Tacos", "Pizza", "Ramen"]) await host.add(x);
  const chat = (t) => t.run(`return seen(document.querySelector(".chat"));`), button = (t) => t.run(`return seen(document.querySelector(".chatbtn"));`), top = (t) => t.run("scrollTo(0, 0); return 1;").then(() => wait(300));
  const under = (t) => t.run(`const c = document.querySelector(".chat").getBoundingClientRect(), h = document.querySelector(".side").getBoundingClientRect(); return c.top >= h.bottom && c.top - h.bottom < 60 && Math.abs(c.left - h.left) < 2 && Math.abs(c.right - h.right) < 2 && c.height <= 520;`);
  assert.deepEqual([await chat(host), await chat(small), await chat(guest)], [true, true, false]); assert.ok(await under(host) && await under(small)); assert.ok(await host.fits() && await small.fits() && await guest.fits());
  assert.ok(await host.run(`return !document.querySelector(".chat").contains(document.activeElement) && scrollY === 0 && getComputedStyle(document.body).paddingRight === "0px";`)); await host.shot("box-top"); pass("a box right under Here with two columns, without moving the page or taking the keyboard; behind a button on a phone");

  const say = (t, text) => t.run(`const f = document.querySelector(".chat form"); f.querySelector("input").value = ${JSON.stringify(text)}; f.requestSubmit(); return 1;`).then(() => wait(400));
  const popped = (t, text) => t.run(`return document.querySelector("#toast").textContent.includes(${JSON.stringify(text)});`), count = (t) => t.run(`return document.querySelector(".chatbtn .count")?.textContent || "";`);
  await top(host); await top(small); assert.ok(await button(host)); await guest.press("Chat"); assert.ok(await guest.run(`return document.querySelector(".chat").contains(document.activeElement);`)); await say(guest, "Anything but pizza"); await guest.shot("box-phone");
  assert.ok(await popped(host, "Anything but pizza")); assert.equal(await count(host), "1"); await host.shot("box-unread"); pass("out of sight: the button counts it and it pops up");
  await host.press("Chat"); for (let i = 0; i < 20 && await button(host); i++) await wait(100); assert.ok(!await button(host)); assert.equal(await count(host), ""); assert.ok(await host.run(`const c = document.querySelector(".chat").getBoundingClientRect(); return c.top >= 0 && c.bottom <= innerHeight && document.querySelector(".chat").contains(document.activeElement);`)); await host.shot("box-seen");
  await say(guest, "Second thoughts"); assert.ok(await host.says("Second thoughts")); assert.ok(!await popped(host, "Second thoughts")); assert.equal(await count(host), ""); pass("the button jumps to the box and steps aside, and what you can see doesn't pop up");

  for (let i = 0; i < 4; i++) { await say(host, "Line " + i + " that is long enough to take two lines in the chat box"); await say(guest, "Reply " + i); }
  const low = (t) => t.run(`const l = document.querySelector(".log"); return l.scrollHeight > l.clientHeight && l.scrollHeight - l.scrollTop - l.clientHeight < 3;`);
  assert.ok(await low(host)); await host.shot("box-full"); await host.run(`document.querySelector(".log").scrollTop = 0; return 1;`); await wait(6000); await say(guest, "Still there?"); assert.equal(await host.run(`return document.querySelector(".log").scrollTop;`), 0); await say(host, "Yes"); assert.ok(await low(host)); pass("it follows the newest line, but leaves you alone while you read back");

  await host.run(`document.querySelector(".chat input").value = "half a thought"; return 1;`); await host.size(800); assert.ok(!await chat(host) && await button(host)); await host.press("Chat"); assert.ok(await chat(host) && await low(host)); await host.run(`document.querySelector(".chat .bar button").click(); return 1;`); await wait(200); assert.ok(!await chat(host) && await button(host));
  await host.size(1280); assert.ok(await chat(host) && await under(host)); assert.equal(await host.run(`return document.querySelector(".chat input").value;`), "half a thought"); pass("a window made narrower and wider again swaps the two, and keeps what you were typing");
  await guest.run(`document.querySelector(".chat .bar button").click(); return 1;`); await guest.press("Ready to spin"); await small.press("Ready to spin"); await host.press("Ready to spin"); await wait(600); assert.ok(await under(host)); await host.run(`document.querySelector(".chat").scrollIntoView({ block: "end" }); document.querySelector(".look").click(); return 1;`); await wait(300); await host.shot("box-wheel"); await top(host); await host.shot("box-wheel-top"); await small.run(`document.querySelector(".chat").scrollIntoView({ block: "end" }); return 1;`); await wait(200); await small.shot("box-small"); pass("it stays under Who's here at every step");
  await host.go("/"); assert.ok(await host.run(`return !document.querySelector(".chat, .dock");`)); pass("leaving the wheel takes the chat with it");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 4).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
