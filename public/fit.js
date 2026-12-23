// How a name is written along a slice: its size, on one line or two. A long name takes a second line first, gets smaller next, and is cut short last.
// Lengths are in the wheel's own units (its radius is 100). `room` is how much height the slice has for writing.
const LONG = 58, HIGH = 11, LOW = 6.5, LEAST = 2.4;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;      // Japanese, Chinese, Korean and emoji are about twice as wide as other letters
const across = (chars) => chars.reduce((n, c) => n + (WIDE.test(c) ? 1 : 0.55), 0);
const cut = (all, size) => {
  const chars = [...all.join("").trim()];
  if (across(chars) * size <= LONG + 0.01) return chars.join("");
  let n = chars.length;
  while (n > 1 && (across(chars.slice(0, n)) + 0.55) * size > LONG) n--;
  return chars.slice(0, n).join("").trimEnd() + "…";
};

export function fitName(text, room) {
  const chars = [...text], sized = (space, longest) => Math.min(space, HIGH, Math.max(LOW, LONG / longest));
  if (room < LEAST || !chars.length) return null;
  const size = sized(room, across(chars)), one = { size, lines: [cut(chars, size)] };
  if (room < LOW * 2.2 || (size >= 8 && one.lines[0] === text)) return one;
  // Break after a space, or between two wide letters, where the first line fits and the two are most alike.
  let best = null;
  for (let i = 1; i < chars.length; i++) {
    if (chars[i - 1] !== " " && !(WIDE.test(chars[i - 1]) && WIDE.test(chars[i]))) continue;
    const a = chars.slice(0, i), b = chars.slice(i), first = across(chars[i - 1] === " " ? a.slice(0, -1) : a), longest = Math.max(first, across(b));
    if (first * LOW <= LONG && (!best || longest < best.longest)) best = { a, b, longest };
  }
  if (!best) return one;
  const both = sized(room / 2.2, best.longest);
  return { size: both, lines: [cut(best.a, both), cut(best.b, both)] };
}
