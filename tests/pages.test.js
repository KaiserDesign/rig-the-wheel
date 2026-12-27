// The small print: the footer, its pages, and what search engines and AIs are told.
// Usage: node tests/pages.test.js http://127.0.0.1:8795   (SHOTS=folder also saves pictures)
import assert from "node:assert/strict";
import { Tab, errors, finish, pass, wait } from "./browser.js";
const BASE = process.argv[2], SITE = "https://rig-the-wheel.bhk468.workers.dev", get = (p) => fetch(BASE + p, { redirect: "manual" });
try {
  const map = await (await get("/sitemap.xml")).text(), listed = [...map.matchAll(/<loc>(.+?)<\/loc>/g)].map(m => m[1]);
  assert.equal(listed.length, 6);
  for (const url of listed) { const path = url.slice(SITE.length), r = await get(path), html = await r.text(); assert.equal(r.status, 200, path); assert.ok(html.includes(`<link rel="canonical" href="${url}">`), path); assert.equal(r.headers.get("x-robots-tag"), null); }
  pass("every page in the sitemap opens and names its own address");
  assert.match(await (await get("/robots.txt")).text(), /Disallow: \/api\//); assert.match(await (await get("/llms.txt")).text(), /^# Rig the Wheel/);
  for (const p of ["/r/abcdefgh", "/f/abcdefghjkmn"]) { const r = await get(p); assert.equal(r.status, 200); assert.equal(r.headers.get("x-robots-tag"), "noindex", p); assert.ok(r.headers.get("content-security-policy"), p); }
  pass("wheels and friend links ask not to be listed, and keep the security header");
  const t = await Tab.at("pages", 390); await t.go("/"); await t.run(`localStorage.setItem("lang", "en"); return 1;`); await t.go("/");
  assert.equal(await t.run(`return JSON.parse(document.querySelector("script[type='application/ld+json']").textContent)["@type"];`), "WebApplication");
  for (const [path, title] of [["/about", "About"], ["/faq", "FAQ"], ["/feedback", "Feedback"], ["/ai", "For AI agents and assistants"], ["/privacy", "Privacy and terms"]]) {
    await t.go("/"); assert.ok(await t.run(`const a = document.querySelector('#foot a[href="${path}"]'); if (!a?.checkVisibility()) return false; a.click(); return true;`)); await wait(900);
    assert.equal(await t.run("return location.pathname;"), path); assert.equal(await t.run("return document.querySelector('h1').textContent;"), title);
    for (const w of [320, 390, 1280]) { await t.size(w); assert.ok(await t.fits(), path + " " + w); }
    await t.size(390);
  }
  pass("each link opens its page, and the pages fit 320, 390 and 1280 wide");
  await t.go("/"); await t.run(`localStorage.setItem("lang", "fr"); return 1;`); await t.go("/"); assert.ok(await t.says("Privacy and terms") && await t.has("Start a wheel")); await t.run(`localStorage.setItem("lang", "en"); return 1;`); pass("a language that is switched off leaves the page in English");
  await t.post("name", { name: "Ana" }); await t.go("/"); await t.press("Start a wheel"); await wait(800);
  for (const w of [390, 1280]) { await t.size(w); assert.ok(await t.run(`scrollTo(0, 99999); await new Promise(r => setTimeout(r, 200)); const f = document.getElementById("foot"), last = f.lastElementChild.getBoundingClientRect(), dock = document.querySelector(".dock").getBoundingClientRect(); return f.checkVisibility() && last.bottom <= innerHeight && (!dock.width || last.bottom <= dock.top || last.right <= dock.left);`), "on a wheel, " + w); }
  for (const [path, w] of [["/", 1280], ["/feedback", 390], ["/privacy", 390], ["/", 390]]) { await t.size(w); await t.go(path); assert.ok(await t.run(`const b = document.getElementById("foot").getBoundingClientRect().bottom + scrollY; return b >= innerHeight - 1 && Math.abs(b - document.documentElement.scrollHeight) < 2;`), path); } pass("the links are at the bottom of every page, on a wheel too, and never under the buttons");
  assert.deepEqual(errors, []); pass("no errors on any page");
} catch (e) { console.error("FAILED:", e.message, errors); process.exitCode = 1; } finally { await finish(); }
