// Friends, invitations and the username through the real page, in a hidden browser.
// Usage: node tests/people.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures of each step)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

const stamp = Date.now().toString(36);
const account = async (host, width, name) => {
  const t = await Tab.at(host, width); await t.go("/"); t.login = name.toLowerCase() + stamp;
  await t.type({ login: t.login, password: "a long password" }, async () => { await t.press("Log in"); await t.press("Create an account"); });
  await t.until("I've saved it"); await t.press("I've saved it");
  await t.post("name", { name }); await t.go("/"); return t;
};

try {
  const [ana, bo] = await Promise.all([account("ana", 1200, "Ana"), account("bo", 390, "Bo")]);
  await ana.press("Ana"); await ana.press("Friends"); await ana.type({ who: "nobody" + stamp }); await ana.until("Nobody has that username");
  await ana.type({ who: bo.login.toUpperCase() }); await ana.until("Add"); await ana.shot("friends-search");
  await ana.press("Add"); await ana.until("Waiting for an answer"); pass("a friend is found by username and asked");
  await bo.go("/"); assert.ok(await bo.says("Ana wants to be friends")); assert.ok(await bo.run(`const c = document.querySelector("#top .count"), b = c.closest("button").getBoundingClientRect(), r = c.getBoundingClientRect(); return c.textContent === "1" && r.right <= b.right && c.scrollWidth <= c.clientWidth + 1;`), "the count is whole"); assert.ok(await bo.fits()); await bo.shot("request-phone");
  await bo.press("Accept"); await bo.until("You and Ana are friends now"); assert.ok(!await bo.says("wants to be friends")); assert.equal(await bo.run(`return document.querySelectorAll("#top .count").length;`), 0); pass("the request waits on the start page with a count, and one press accepts it");

  await ana.go("/"); assert.ok(await ana.says("Bo")); await ana.press("Start a wheel"); await ana.until("Invite");
  await ana.press("Invite"); await ana.until("Your friends"); await ana.shot("invite"); await ana.run(`[...document.querySelectorAll("dialog .entries button")][0].click(); return 1;`); await ana.until("Invited");
  await bo.go("/"); assert.ok(await bo.says("Ana invited you to this wheel")); await bo.shot("invitation-phone"); await bo.press("Open"); await bo.until("Add an item", true); await ana.until("Bo not ready"); await bo.go("/"); assert.ok(!await bo.says("invited you")); pass("a friend is invited by name, opens the wheel from the start page, and the invitation is gone");

  await ana.go("/"); await ana.press("Add or change"); await ana.until("Send your friend link"); await ana.shot("friends");
  const link = (await ana.post("friend", { do: "link" })).code, cy = await Tab.at("cy", 390);
  await cy.go("/f/" + link); assert.ok(await cy.says("Ana wants to be friends")); await cy.shot("friend-link-phone"); await cy.press("Create an account"); await cy.type({ login: "cy" + stamp, password: "a long password" }); await cy.until("I've saved it"); await cy.press("I've saved it");
  await cy.until("Accept"); assert.ok(await cy.says("Decline")); await cy.press("Accept"); await cy.until("You and Ana are friends now"); assert.ok((await ana.get("friends")).friends.some(f => f.login === "cy" + stamp)); pass("a friend link asks who's opening it, makes them an account on the way, and takes a yes");
  await ana.go("/f/" + link); assert.ok(await ana.says("your own friend link")); await ana.go("/f/aaaaaaaaaaaa"); assert.ok(await ana.says("doesn't work any more")); pass("your own link and a dead one say so");

  await bo.go("/"); await bo.press("Bo"); await bo.press("Change username"); await bo.type({ login: "new" + bo.login, password: "not the password" }); await bo.until("That password isn't right");
  await bo.type({ login: "new" + bo.login, password: "a long password" }); await bo.until("Username changed"); await bo.press("Bo"); assert.ok(await bo.says("new" + bo.login)); await bo.press("Log out"); await wait(400);
  await bo.press("Log in"); await bo.type({ login: "new" + bo.login, password: "a long password" }); await wait(1500); assert.equal((await bo.get("me")).login, "new" + bo.login); pass("the username changes through the page, and the new one logs in");

  // What a recent wheel says: what it waits for, and whether that's you.
  const { code } = await ana.post("room", { title: "Film" }); await ana.go("/r/" + code); await bo.go("/r/" + code); await ana.add("One"); await ana.add("Two"); await bo.go("/"); assert.ok(await bo.says("you haven't said you're ready")); await bo.shot("recent-todo"); await ana.go("/"); assert.ok(await ana.says("0 of 1 ready"));
  await bo.go("/r/" + code); await bo.press("Ready to spin"); await bo.go("/"); assert.ok(await bo.says("waiting for Ana")); await ana.go("/"); assert.ok(await ana.says("everyone's ready")); await ana.go("/r/" + code); await ana.press("Ready to spin"); await ana.press("Spin"); await wait(8000); await bo.go("/"); assert.ok(await bo.says("One won") || await bo.says("Two won")); pass("a recent wheel says what it waits for, and what won");
  // Options of another wheel, saved or only recent.
  const next = (await ana.post("room", {})).code; await ana.go("/r/" + next); await ana.press("From a list"); assert.ok(await ana.says("From a recent wheel") && !await ana.says("Your saved lists")); await ana.press("Film (2)"); await ana.until("Tick all"); await ana.press("Add to the wheel"); await wait(500); assert.ok(await ana.says("Items (2)")); pass("the options of a recent wheel go onto a new one");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 4).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
