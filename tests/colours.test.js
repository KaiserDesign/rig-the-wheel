import { test } from "node:test";
import assert from "node:assert/strict";
import { threeColours } from "../public/colours.js";
import { cutWheel } from "../src/odds.js";

const clashes = (slices, of) => slices.filter((s, i) => { const t = slices[(i + 1) % slices.length]; return t.e !== s.e && of.get(t.e) === of.get(s.e); }).length;

test("one slice each: neighbours always differ, and all three colours show", () => {
  for (let n = 3; n <= 60; n++) {
    const slices = Array.from({ length: n }, (_, i) => ({ e: "o" + i, f: 1 / n })), of = threeColours(slices);
    assert.equal(clashes(slices, of), 0, n + " options");
    assert.equal(new Set(of.values()).size, 3);
  }
});

test("real wheels with split slices: every option has one colour, the same every time, and neighbours seldom match", () => {
  let touching = 0, all = 0;
  for (let k = 0; k < 300; k++) {
    const slices = cutWheel(Array.from({ length: 3 + k % 12 }, (_, i) => ({ id: "o" + i, w: 0.2 + (i * 7 + k) % 6 }))), of = threeColours(slices);
    assert.equal(of.size, new Set(slices.map(s => s.e)).size);
    assert.deepEqual([...threeColours(slices)], [...of]);
    touching += clashes(slices, of); all += slices.length;
  }
  assert.ok(touching / all < 0.08, `${(touching / all * 100).toFixed(1)}% of neighbours match`);
});

test("nothing on the wheel is fine", () => assert.equal(threeColours([]).size, 0));

test("the front page's wheel keeps its balance: gold, white, dark gray, white", () => {
  assert.deepEqual([...threeColours([{ e: "0", f: .47 }, { e: "1", f: .32 }, { e: "2", f: .16 }, { e: "3", f: .05 }]).values()], [0, 1, 2, 1]);
});
