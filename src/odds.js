// The vote math, and how a wheel is cut. No storage, no network: tests import this file directly.
//
//   weight = (1 + s * up) / (1 + s * down)      s = how much one vote counts (STRENGTH): one upvote is 1.5x, 2x or 3x, one downvote 1/1.5, 1/2 or 1/3
//
// At normal strength: no votes 1x, one up 2x, two up 3x, one down 1/2, two down 1/3.
// One up and one down cancel out. No number of downvotes reaches zero, so nothing is ever impossible.
// Between two people who disagree about an item, `harder` makes the downvote count double: nothing can be dropped there, so it says more.

export const STRENGTH = { gentle: 0.5, normal: 1, strong: 2 };

export const weightOf = (up, down, strength = "normal", harder = 1) => {
  const s = STRENGTH[strength] ?? 1;
  return (1 + s * up) / (1 + s * harder * down);
};

// When votes take an item off the wheel: more than half of the people here voted against it ("half"), everyone but whoever added it ("all"), or never.
// It takes three people: with two, one vote would decide for both.
export const DROPS = ["half", "all", "never"], DROP_FROM = 3;
export const drops = (rule, here, adder, votes) => {
  const against = here.filter(p => votes[p] < 0), rest = here.filter(p => p !== adder);
  return here.length >= DROP_FROM && (rule === "half" ? against.length * 2 > here.length : rule === "all" && rest.every(p => votes[p] < 0));
};

// A random number from 0 up to (not including) 1, from the system's secure source.
export const random = () => {
  const [a, b] = crypto.getRandomValues(new Uint32Array(2));
  return ((a >>> 5) * 67108864 + (b >>> 6)) / 9007199254740992;
};

const shuffle = (list, rnd) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// items: [{ id, w }] -> [{ e: id, f: fraction of the wheel }], in a shuffled order.
// A heavy entry is cut into several smaller slices spread around the wheel. Its total share is unchanged.
export function cutWheel(items, rnd = random) {
  const total = items.reduce((n, i) => n + i.w, 0);
  if (!items.length || !(total > 0)) return [];
  const average = total / items.length;
  const most = items.length > 40 ? 1 : 6;
  const slices = items.flatMap(({ id, w }) => {
    const n = Math.min(most, Math.max(1, Math.round(w / average)));
    return Array.from({ length: n }, () => ({ e: id, f: w / total / n }));
  });
  let best = null, fewest = Infinity;
  for (let i = 0; i < 40 && fewest > 0; i++) {
    const order = shuffle(slices, rnd);
    const touching = order.filter((s, k) => order.length > 1 && s.e === order[(k + 1) % order.length].e).length;
    if (touching < fewest) { best = order; fewest = touching; }
  }
  return best;
}

// Where the pointer lands: a point on the wheel from 0 to 1, and the slice it falls in.
export function land(slices, rnd = random) {
  const at = rnd();
  let start = 0;
  for (const s of slices) {
    if (at < start + s.f) return { e: s.e, at: start + s.f * (0.06 + 0.88 * ((at - start) / s.f)) };
    start += s.f;
  }
  const last = slices[slices.length - 1];     // only reached through rounding in the last digit
  return { e: last.e, at: 1 - last.f / 2 };
}

// How many minutes the host has to be gone before someone else can take over.
export const TAKEOVER = [1, 5, 10, 30, 60];

// A wheel's settings, from whatever was sent or saved: anything missing or unknown becomes the default.
export const rules = (v) => ({
  mode: v?.mode === "hand" ? "hand" : "votes",
  strength: Object.hasOwn(STRENGTH, v?.strength ?? "") ? v.strength : "normal",
  spinBy: v?.spinBy === "any" ? "any" : "host",
  ownVotes: v?.ownVotes === true, dropWinners: v?.dropWinners === true, drop: DROPS.includes(v?.drop) ? v.drop : "half", takeover: TAKEOVER.includes(v?.takeover) ? v.takeover : 10,
});
