import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { LANGS, ON, say } from "../public/words.js";
import { language, sentences } from "./sentences.js";

const all = sentences(), codes = Object.keys(LANGS).filter(c => c !== "en"), holes = (s) => [...new Set(s.match(/\{\d\}/g) || [])].sort().join();

test("the sentences are found in the code", () => {
  assert.ok(all.length > 380);
  for (const s of ["Start a wheel", "{0} joined", "{0} option|{0} options", "Voting is closed.", "{0} is hosting now."]) assert.ok(all.includes(s), s);
});
test("every language in the menu has its file, and the other way round", () => assert.deepEqual(readdirSync(new URL("../public/lang", import.meta.url)).sort(), codes.map(c => c + ".json").sort()));
// Languages that are switched off (ON in words.js) wait: their files are allowed to lag behind until they come back.
for (const code of codes.filter(c => ON.includes(c))) test(`${code}: every sentence is there, none left over, and what gets filled in is kept`, () => {
  const has = language(code);
  assert.deepEqual(all.filter(s => !(s in has)), [], "missing"); assert.deepEqual(Object.keys(has).filter(s => !all.includes(s)), [], "no longer used");
  for (const [key, own] of Object.entries(has)) for (const form of typeof own === "string" ? [own] : Object.values(own)) {
    assert.equal(holes(form), holes(key), key); assert.equal(form.includes("|"), key.includes("|"), key);
    assert.deepEqual([/^ /.test(form), / $/.test(form)], [/^ /.test(key), / $/.test(key)], key);
  }
});
test("English is always on, and what is on exists", () => assert.ok(ON.includes("en") && ON.every(c => c in LANGS)));
test("the server's sentences carry what a page needs to translate them", () => assert.deepEqual(say`${"Ana {1}"} won ${3} times`, { text: "Ana {1} won 3 times", k: "{0} won {1} times", a: ["Ana {1}", 3] }));
