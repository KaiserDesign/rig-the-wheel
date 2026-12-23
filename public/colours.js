// The light look has three colours for any number of options. Each option gets one of them, for all its slices,
// so its number and its bar in the list can wear the same one. Slices side by side differ wherever that's possible.
// The same wheel always gives the same answer, so everyone in a room sees the same colours.
export function threeColours(slices) {
  const ids = [...new Set(slices.map(s => s.e))], n = slices.length, spots = new Map(ids.map(id => [id, []]));
  slices.forEach((s, i) => spots.get(s.e).push(i));
  let best = null, least = Infinity;
  for (let start = 0; start < 8 && least >= 1; start++) {
    const of = new Map(ids.map((id, i) => [id, (i * (1 + start % 2) + (start >> 1) * (i >> 1)) % 3])), count = [0, 0, 0];
    for (const s of slices) count[of.get(s.e)]++;
    // How badly a colour suits an option: neighbours that share it come first, then how much of the wheel already has it.
    const cost = (id, c) => {
      let same = 0;
      for (const i of spots.get(id)) for (const j of [(i + 1) % n, (i + n - 1) % n]) if (slices[j].e !== id && of.get(slices[j].e) === c) same++;
      return same + (count[c] - (of.get(id) === c ? spots.get(id).length : 0)) / (n * 2);
    };
    for (let round = 0, moved = true; moved && round < 30; round++) {
      moved = false;
      for (const id of [...ids].reverse()) {          // the last ones give way first, so a wheel starts gold, white, dark gray
        const was = of.get(id), to = [0, 1, 2].reduce((a, c) => cost(id, c) < cost(id, a) - 1e-9 ? c : a, was);
        if (to !== was) { of.set(id, to); count[was] -= spots.get(id).length; count[to] += spots.get(id).length; moved = true; }
      }
    }
    const clashes = slices.filter((s, i) => { const t = slices[(i + 1) % n]; return t.e !== s.e && of.get(t.e) === of.get(s.e); }).length;
    const total = clashes + (Math.max(...count) - Math.min(...count)) / (n + 1);
    if (total < least) { best = of; least = total; }
  }
  return best || new Map();
}
