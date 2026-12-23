// Friends, invitations, the username and the languages through the real page, in a hidden browser.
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
  await ana.press("Add friends"); await ana.type({ who: "nobody" + stamp }); await ana.until("Nobody has that username");
  await ana.type({ who: bo.login.toUpperCase() }); await ana.until("Add"); await ana.shot("friends-search");
  await ana.press("Add"); await ana.until("Waiting for an answer"); pass("a friend is found by username and asked");
  await bo.go("/"); assert.ok(await bo.says("Ana wants to be friends")); assert.ok(await bo.run(`const c = document.querySelector("#top .count"), b = c.closest("button").getBoundingClientRect(), r = c.getBoundingClientRect(); return c.textContent === "1" && r.right <= b.right && c.scrollWidth <= c.clientWidth + 1;`), "the count is whole"); assert.ok(await bo.fits()); await bo.shot("request-phone");
  await bo.press("Accept"); await bo.until("You and Ana are friends now"); assert.ok(!await bo.says("wants to be friends")); assert.equal(await bo.run(`return document.querySelectorAll("#top .count").length;`), 0); pass("the request waits on the start page with a count, and one press accepts it");

  await ana.go("/"); assert.ok(await ana.says("Bo")); await ana.run(`document.querySelector("form [name=title]").value = "Dinner"; return 1;`); await ana.press("Start a wheel"); await ana.until("Invite");
  await ana.press("Invite"); await ana.until("Your friends"); await ana.shot("invite"); await ana.run(`[...document.querySelectorAll("dialog .entries button")][0].click(); return 1;`); await ana.until("Invited");
  await bo.go("/"); assert.ok(await bo.says("Ana invited you to this wheel")); await bo.shot("invitation-phone"); await bo.press("Open"); await bo.until("Add an option", true); await ana.until("2 people"); await bo.go("/"); assert.ok(!await bo.says("invited you")); pass("a friend is invited by name, opens the wheel from the start page, and the invitation is gone");

  await ana.go("/"); await ana.press("Add or change"); await ana.until("Send your friend link"); await ana.shot("friends");
  const link = (await ana.post("friend", { do: "link" })).code, cy = await Tab.at("cy", 390);
  await cy.go("/f/" + link); assert.ok(await cy.says("Ana wants to be friends")); await cy.shot("friend-link-phone"); await cy.press("Create an account"); await cy.type({ login: "cy" + stamp, password: "a long password" }); await cy.until("I've saved it"); await cy.press("I've saved it");
  await cy.until("Accept"); assert.ok(await cy.says("Decline")); await cy.press("Accept"); await cy.until("You and Ana are friends now"); assert.ok((await ana.get("friends")).friends.some(f => f.login === "cy" + stamp)); pass("a friend link asks who's opening it, makes them an account on the way, and takes a yes");
  await ana.go("/f/" + link); assert.ok(await ana.says("your own friend link")); await ana.go("/f/aaaaaaaaaaaa"); assert.ok(await ana.says("doesn't work any more")); pass("your own link and a dead one say so");

  await bo.go("/"); await bo.press("Bo"); await bo.press("Change username"); await bo.type({ login: "new" + bo.login, password: "not the password" }); await bo.until("That password isn't right");
  await bo.type({ login: "new" + bo.login, password: "a long password" }); await bo.until("Username changed"); await bo.press("Bo"); assert.ok(await bo.says("new" + bo.login)); await bo.press("Log out"); await wait(400);
  await bo.press("Log in"); await bo.type({ login: "new" + bo.login, password: "a long password" }); await wait(1500); assert.equal((await bo.get("me")).login, "new" + bo.login); pass("the username changes through the page, and the new one logs in");

  // One wheel, five languages: each person reads it in their own, what the server says included.
  const say = { es: ["Crear una ruleta", "La votación está abierta.", "Enviar mis votos", "Girar"], fr: ["Lancer une roue", "Le vote est ouvert.", "Envoyer mes votes", "Tourner"], pt: ["Criar uma roleta", "A votação está aberta.", "Enviar meus votos", "Girar"], ja: ["ルーレットを作る", "投票が始まりました。", "投票を確定", "回す"] };
  const code = (await ana.post("room", { title: "Film" })).code; await ana.go("/r/" + code); await ana.add("One"); await ana.add("Two");
  const others = await Promise.all(Object.keys(say).map(async (l) => { const t = await Tab.at("lang-" + l, 390); t.lang = l; await t.go("/"); await t.run(`document.querySelector("#top .tongue").click(); await new Promise(r => setTimeout(r, 200)); document.querySelector('dialog [lang="${l}"]').click(); return 1;`); await wait(1500); return t; }));
  for (const t of others) { assert.ok(await t.has(say[t.lang][0]), t.lang); assert.ok(await t.fits(), t.lang + " start"); assert.ok(await t.run(`const b = document.querySelector("#top .who"); return b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth;`), t.lang + ": the login button is whole"); assert.equal(await t.run("return document.documentElement.lang.slice(0, 2);"), t.lang); await t.shot("start-" + t.lang); await t.post("name", { name: t.lang.toUpperCase() }); await t.go("/r/" + code); assert.ok(await t.fits(), t.lang + " adding"); await t.shot("add-" + t.lang); }
  pass("the menu changes the language, and it stays");
  await ana.press("Start voting"); await wait(400);
  for (const t of others) { assert.ok(await t.run(`return document.querySelector(".log").textContent.includes("${say[t.lang][1]}");`), t.lang + " chat"); await t.press("▲"); assert.ok(await t.fits(), t.lang + " voting"); await t.shot("vote-" + t.lang); await t.press(say[t.lang][2]); }
  await ana.press("Everyone's ready"); await wait(500); await ana.press("Spin"); await wait(8000); await ana.press("Go with this"); await wait(400);
  for (const t of others) { assert.ok(await t.fits(), t.lang + " decided"); await t.shot("decided-" + t.lang); const left = await t.run(`return document.body.innerText.replaceAll("Rig the Wheel", "").match(/\\b(the|wheel|options?|votes in|people)\\b/i)?.[0] || "";`); assert.ok(!left || (t.lang === "fr" && /^options?$/i.test(left)), t.lang + " still says " + left); }
  assert.ok(await ana.says("ecided")); pass("one wheel in five languages at once, chat lines included, and nothing runs off a phone");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.stack.split("\n").slice(0, 4).join("\n"), errors.length ? "\nOn the page: " + errors.join("\n") : ""); process.exitCode = 1; }
finally { await finish(); }
