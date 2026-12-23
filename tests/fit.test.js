import test from "node:test";
import assert from "node:assert/strict";
import { fitName } from "../public/fit.js";

const lines = (text, room = 60) => fitName(text, room).lines;
test("a short name stays on one line, at full size", () => assert.deepEqual(fitName("Tacos", 60), { size: 11, lines: ["Tacos"] }));
test("a longer name takes a second line before it is cut", () => {
  assert.deepEqual(lines("The Cheesecake Factory"), ["The Cheesecake", "Factory"]);
  assert.deepEqual(lines("Spirited Away and Totoro"), ["Spirited Away", "and Totoro"]);
});
test("a very long name fills the first line and cuts the second", () => {
  const [a, b] = lines("The Lord of the Rings: The Fellowship of the Ring");
  assert.equal(a, "The Lord of the"); assert.match(b, /^Rings: The .*…$/);
});
test("one long word, or a slice with no room for two lines, is cut on one", () => {
  assert.match(lines("Donaudampfschifffahrtsgesellschaft")[0], /^Donau.*…$/); assert.equal(lines("Donaudampfschifffahrtsgesellschaft").length, 1);
  assert.equal(lines("The Cheesecake Factory", 9).length, 1); assert.equal(fitName("Tacos", 1), null);
});
test("Japanese breaks without spaces, and its wide letters are counted as wide", () => assert.deepEqual(lines("千と千尋の神隠しと魔女"), ["千と千尋の", "神隠しと魔女"]));
test("nothing is ever written past the slice, or taller than it", () => {
  for (const text of ["a", "Pizza", "The Cheesecake Factory", "千と千尋の神隠し", "🍕 pizza and 🍣 sushi", "x".repeat(80), "ab ".repeat(26)]) for (const room of [3, 7, 14.4, 20, 60]) {
    const f = fitName(text, room); assert.ok(f.size * (f.lines.length > 1 ? 2.2 : 1) <= room + 0.01, text + room);
    for (const l of f.lines) assert.ok([...l].reduce((n, c) => n + (/[\u3000-\u9fff]|\p{Extended_Pictographic}/u.test(c) ? 1 : 0.55), 0) * f.size <= 58.1, `${l} at ${f.size}`);
  }
});
