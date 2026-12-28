// Everyone's own link back into a wheel: the address in their browser. Against a running copy, in a hidden browser.
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";

try {
  const ana = await Tab.at("bk-ana", 1200), gus = await Tab.at("bk-gus", 390), stamp = Date.now().toString(36);
  const at = (t) => t.run("return location.pathname + location.hash;"), who = (t) => t.run(`return [...document.querySelectorAll(".people b")].map(b => b.textContent);`);
  const join = async (t, name) => { await t.until("Join"); await t.run(`const f = document.querySelector("[name=name]"); f.value = ${JSON.stringify(name)}; f.form.requestSubmit(); return 1;`); await t.until("Who's here"); };
  await ana.go("/"); await ana.post("name", { name: "Ana" }); const { code } = await ana.post("room", { title: "Dinner" }); await ana.go("/r/" + code); await ana.add("Tacos"); await ana.add("Ramen");

  await gus.go("/r/" + code); await join(gus, "Gus"); const own = await at(gus); assert.match(own, new RegExp(`^/r/${code}#[a-z2-9]{8}$`)); assert.notEqual(own, await at(ana)); await gus.press("▲");
  for (const t of [ana, gus]) assert.ok(!await t.has("My way back in")); assert.ok(await gus.fits()); await gus.shot("back-in"); pass("joining turns the address into your own link, and there is no button for it");
  await gus.go("/"); await gus.go(own); await gus.until("Who's here"); assert.deepEqual(await who(gus), ["Ana", "Gus"]); await gus.go("/"); await gus.go("/r/" + code); await gus.until("Who's here"); assert.equal(await at(gus), own); pass("the same browser walks straight in, by its own link or the invite");
  await ana.press("Invite"); assert.ok(await ana.run(`return document.querySelector(".copybox span").textContent.endsWith("/r/${code}");`)); await ana.press("Close"); pass("Invite still gives the plain link");

  // Gus passes on what is in the address bar.
  const pat = await Tab.at("bk-pat", 390); await pat.go(own); assert.ok(await pat.says("Are you Gus?")); assert.ok(await pat.fits()); await pat.shot("back-ask"); await pat.press("Yes, I'm Gus"); assert.ok(await pat.says("That person is on this wheel right now")); assert.deepEqual(await who(gus), ["Ana", "Gus"]);
  await pat.press("No, I'm someone else"); await join(pat, "Pat"); assert.deepEqual(await who(ana), ["Ana", "Gus", "Pat"]); assert.notEqual(await at(pat), own); pass("a friend who gets that link is asked, can't take the place while Gus is there, and joins as someone new");
  await pat.go(own); await pat.until("Who's here"); assert.deepEqual(await who(pat), ["Ana", "Gus", "Pat"]); assert.ok(await pat.says("Pat you")); pass("opened by someone who is on the wheel already, it is just the wheel");

  // Another phone, without an account.
  await gus.go("/about"); const phone = await Tab.at("bk-phone", 320); await phone.go("/"); await phone.run(`const f = document.querySelector("[name=code]"); f.value = ${JSON.stringify("https://x.example" + own)}; f.form.requestSubmit(); return 1;`); await phone.until("Are you Gus?"); assert.ok(await phone.fits()); await phone.press("Yes, I'm Gus"); await phone.until("Who's here");
  assert.ok(await phone.says("Gus you")); assert.deepEqual(await who(ana), ["Ana", "Gus", "Pat"]); assert.ok(await phone.run(`return !!document.querySelector(".vote.up.on");`)); assert.equal(await at(phone), own); pass("on another phone it asks once, and the place, the name and the votes are back");
  await gus.go(own); assert.ok(await gus.says("Are you Gus?")); pass("the old phone is asked from then on");

  // No link at all: someone away with the same name is asked about first, by name; the others are a second step.
  { const { code } = await ana.post("room", { title: "Lost" }); const kim = await Tab.at("bk-kim", 390), lou = await Tab.at("bk-lou", 390), back = await Tab.at("bk-back", 390); await ana.go("/r/" + code); await ana.add("One"); for (const [t, n] of [[kim, "Kim"], [lou, "Lou"]]) { await t.go("/r/" + code); await join(t, n); await t.press("▲"); } for (const t of [kim, lou]) await t.go("/about");
    await wait(300); await back.go("/r/" + code); await back.until("I was here before, on another device"); await back.run(`const f = document.querySelector("[name=name]"); f.value = "kim"; f.form.requestSubmit(); return 1;`); await back.until("Are you Kim?"); assert.ok(await back.fits()); await back.shot("back-twin"); await back.press("No, I'm someone else"); await back.until("Were you one of them?"); assert.ok(await back.has("Lou") && !await back.has("Kim")); await back.shot("back-list"); await back.press("Lou"); await back.until("Who's here"); assert.ok(await back.says("Lou you") && await back.run(`return !!document.querySelector(".vote.up.on");`)); assert.deepEqual(await who(ana), ["Ana", "Kim", "Lou"]);
    const neu = await Tab.at("bk-new", 390); await neu.go("/r/" + code); await join(neu, "Neu"); assert.deepEqual(await who(ana), ["Ana", "Kim", "Lou", "Neu"]); pass("without a link: asked by name first, then from a short list, and someone new just walks in"); await ana.go("/r/" + own.split("/")[2].split("#")[0]); }

  // With an account, a link alone gives nothing away.
  await phone.press("Gus"); await phone.press("Create an account"); await phone.type({ login: "gus" + stamp, password: "a long password" }); await phone.until("I've saved it"); await phone.press("I've saved it"); await phone.go("/");
  await gus.go("/"); await gus.go(own); await gus.until("with an account"); await gus.shot("back-account"); assert.ok(!await gus.has("Yes, I'm Gus")); const key = own.split("#")[1]; assert.equal((await gus.post("return", { code, key })).error, "log_in_first");
  await gus.press("Yes, log in"); await gus.type({ login: "gus" + stamp, password: "a long password" }); await gus.until("Who's here"); assert.ok(await gus.says("Gus you")); assert.deepEqual(await who(ana), ["Ana", "Gus", "Pat"]); pass("a place that belongs to an account comes back by logging in, on the spot");
  const lee = await Tab.at("bk-lee", 390); await lee.go("/r/" + code); await lee.until("Join"); await lee.press("Log in"); await lee.type({ login: "gus" + stamp, password: "a long password" }); await lee.until("Who's here"); assert.deepEqual(await who(ana), ["Ana", "Gus", "Pat"]); pass("the invite link and then logging in ends in the same place");
  const kay = await Tab.at("bk-kay", 390); await kay.go(`/r/${code}#zzzz9999`); await kay.until("Join"); assert.ok(!await kay.says("Are you")); pass("a link nobody owns works like the invite");

  // Lists are saved beside the list, while the wheel is there to spin.
  assert.ok(!await ana.has("Save list")); await ana.press("Spin before everyone's ready"); await ana.until("Save list"); assert.ok(await ana.says("The list") && !await ana.says("The odds")); await ana.shot("list-computer"); for (const w of [390, 320]) { await ana.size(w); assert.ok(await ana.fits()); await ana.run(`document.querySelector("[data-key=save]").scrollIntoView({ block: "center" }); return 1;`); await wait(200); await ana.shot("list-" + w); } await ana.size(1200);
  await ana.press("Save list"); await ana.press("Remember this device"); await ana.until("Items, one per line"); await ana.type({ title: "Dinners" }); await ana.until("List saved."); await ana.press("Spin"); await wait(8500); assert.ok(await ana.says("Winning spin 01")); assert.equal(await ana.run(`return [...document.querySelectorAll("button")].filter(b => b.textContent.startsWith("Save") && b.checkVisibility()).length;`), 1);
  await ana.go("/"); assert.ok(await ana.says("Saved lists") && await ana.says("Dinners") && await ana.says("2 items") && await ana.says("won last time")); assert.ok(!await ana.says("aved wheel")); await ana.size(390); await ana.shot("home-lists"); pass("the list is saved from beside it, before any spin, and the start page calls it a list");
  assert.deepEqual(errors, []);
} catch (e) { console.error(e); process.exitCode = 1; }
await finish();
