import test from "node:test";
import assert from "node:assert/strict";
import { drops, weightOf, cutWheel, land, random } from "../src/odds.js";

const shares = (sl) => sl.reduce((m, s) => ({ ...m, [s.e]: (m[s.e] || 0) + s.f }), {});

test("votes move the weight the way they should", () => {
  assert.equal(weightOf(0, 0), 1);
  assert.equal(weightOf(1, 0), 2);
  assert.equal(weightOf(2, 0), 3);
  assert.equal(weightOf(0, 1), 1 / 2);
  assert.equal(weightOf(3, 3), 1);
  for (const s of ["gentle", "normal", "strong"]) for (let n = 0; n < 50; n++) {
    assert.ok(weightOf(n + 1, 2, s) > weightOf(n, 2, s));
    assert.ok(weightOf(2, n + 1, s) < weightOf(2, n, s) && weightOf(0, n + 1, s) > 0);
  }
});

test("a downvote counts double where two people disagree", () => { assert.equal(weightOf(0, 1, "normal", 2), 1 / 3); assert.equal(weightOf(1, 0, "normal", 2), 2); });

test("an item is dropped by more than half, from three people on", () => {
  const votes = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["p" + (i + 1), -1])), here = (n) => Array.from({ length: n }, (_, i) => "p" + i);
  for (let n = 1; n <= 12; n++) for (let against = 0; against < n; against++) {
    assert.equal(drops("half", here(n), "p0", votes(against)), n >= 3 && against > n / 2, `${against} of ${n}`);
    assert.equal(drops("all", here(n), "p0", votes(against)), n >= 3 && against === n - 1); assert.equal(drops("never", here(n), "p0", votes(against)), false);
  }
});

test("four entries with no votes get 25% each", () => {
  assert.deepEqual(shares(cutWheel(["a", "b", "c", "d"].map(id => ({ id, w: 1 })))), { a: .25, b: .25, c: .25, d: .25 });
});

test("cutting an entry into several slices never changes its share", () => {
  for (let r = 0; r < 300; r++) {
    const items = Array.from({ length: 2 + r % 60 }, (_, i) => ({ id: "e" + i, w: weightOf(r % 9 * random() | 0, random() * 5 | 0) }));
    const total = items.reduce((n, i) => n + i.w, 0), got = shares(cutWheel(items));
    for (const i of items) assert.ok(Math.abs(got[i.id] - i.w / total) < 1e-9);
  }
});

test("200,000 spins land in proportion, and the pointer agrees with the winner", () => {
  const items = [{ id: "a", w: 3 }, { id: "b", w: 1 }, { id: "c", w: 1 }, { id: "d", w: .5 }], sl = cutWheel(items), n = 200000, hits = {};
  for (let i = 0; i < n; i++) {
    const { e, at } = land(sl);
    hits[e] = (hits[e] || 0) + 1;
    let from = 0; const under = sl.find(s => (from += s.f) > at);
    assert.equal(under.e, e);
  }
  for (const i of items) { const p = i.w / 5.5; assert.ok(Math.abs(hits[i.id] / n - p) < 5 * Math.sqrt(p * (1 - p) / n), `${i.id} ${hits[i.id] / n} vs ${p}`); }
});
