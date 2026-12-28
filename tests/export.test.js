import { test } from "node:test";
import assert from "node:assert/strict";
import { fileName, toSheet, toText } from "../public/export.js";
import { rules } from "../src/odds.js";

const heads = ["List", "Option", "Description", "Link", "Odds"], sheet = (...items) => toSheet([{ name: "Food", items }], heads).slice(1).split("\r\n").slice(1, -1);
test("a list becomes one row per option, readable by Excel in any language", () => {
  assert.ok(toSheet([], heads).startsWith("\ufeffList,Option")); assert.deepEqual(sheet({ text: "Ramen", about: "The good one", link: "https://a.example/", w: 2 }, { text: "寿司" }), ["Food,Ramen,The good one,https://a.example/,2", "Food,寿司,,,1"]);
});
test("commas, quotes and line breaks stay inside their cell", () => assert.deepEqual(sheet({ text: 'Joe\'s "best", really' }), ['Food,"Joe\'s ""best"", really",,,1']));
test("nobody's option can run as a formula", () => { for (const t of ["=1+1", "+1", "-1", "@x"]) assert.equal(sheet({ text: t })[0], `Food,'${t},,,1`); });
test("plain lines paste back into a new list", () => assert.equal(toText({ items: [{ text: "A" }, { text: "B, C" }] }), "A\nB, C"));
test("a list's name makes a file name every system takes", () => assert.deepEqual(["Fri/Sat: food?", "...", "寿司"].map(fileName), ["Fri Sat food.csv", "list.csv", "寿司.csv"]));
test("settings: anything unknown becomes the usual", () => {
  const usual = { mode: "votes", strength: "normal", spinBy: "host", ownVotes: false, dropWinners: false, drop: "half", takeover: 10 };
  for (const v of [null, undefined, "x", [], { mode: "x", strength: "constructor", spinBy: 1, ownVotes: "yes", more: 1 }]) assert.deepEqual(rules(v), usual);
  const other = { mode: "hand", strength: "strong", spinBy: "any", ownVotes: true, dropWinners: true, drop: "never", takeover: 30 }; assert.equal(rules({ takeover: 7 }).takeover, 10); assert.equal(rules({ takeover: "5" }).takeover, 10); assert.deepEqual(rules({ ...other, dropOuts: true }), other);
});
