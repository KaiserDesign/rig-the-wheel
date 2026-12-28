// The settings of the feedback module: one list, changed on the desk (or by an AI, by the same rules) and followed by the server and the page.
// They live in the project's database, so replacing the module's files never touches them.
//
// Rules: off means hidden, never deleted. A tag or status that is left out of a change is turned off, not removed. A lower limit only counts for new posts.

const list = (o) => Object.entries(o).map(([id, name]) => ({ id, name, on: true }));
export const STANDARD = {
  private: true,          // people can send a post only the admin reads
  tags: list({ idea: "Idea", problem: "Problem", review: "Review", general: "General" }),
  states: list({ unreviewed: "Unreviewed", interested: "Interested", planned: "Planned", doing: "In progress", done: "Done", declined: "Not planned" }).map(s => ({ ...s, finished: s.id === "done" || s.id === "declined" })),
  start: "unreviewed",    // the status new posts start with
  longest: 1000,          // letters in a post
  aDay: 10,               // posts by one person in a day
  wait: 60,               // seconds between two posts by one person
  perPage: 10,            // posts on one page of the list; everyone can choose another number for themselves
  votes: true, down: true,
  guestsWait: true,       // a post from someone without an account waits until the admin shows it
  label: "Your feedback", // over the box
  hint: "Something broke? Had a shower thought? Love it, hate it, or not sure yet? Do tell.",      // in the empty box, in gray
  send: "Send",           // on the button
  thanks: "Thanks! We got it.",      // on the same button after sending, until the next one can be sent
};
const ONE_OF = { perPage: [10, 25, 50, 100] };
const RANGE = { longest: [50, 2000], aDay: [1, 100], wait: [0, 3600] }, WORDS = { label: 60, hint: 120, send: 24, thanks: 60 }, NAMES = { tags: "tag", states: "status" };
const MOST = 20, NAME = 24, FIELDS = { id: 1, name: 1, on: 1, finished: 1 };
const line = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
const newId = () => "own" + [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, "0")).join("");

// What was saved, completed with the standard for anything a newer version added.
export const full = (saved) => ({ ...STANDARD, ...saved });
export const settingsOf = async (db) => { const s = await db.prepare("SELECT value FROM feedback_settings WHERE name = 'settings'").first("value"); return full(s ? JSON.parse(s) : {}); };

// A change checked against the settings of now. Gives { settings }, or { why } in words for a person or an AI.
export function change(current, wish) {
  if (!wish || typeof wish !== "object" || Array.isArray(wish)) return { why: "This should be a list of settings in curly brackets." };
  const next = { ...current };
  for (const [key, value] of Object.entries(wish)) {
    if (!Object.hasOwn(STANDARD, key)) return { why: `There is no setting called “${line(key).slice(0, 40)}”.` };
    if (typeof STANDARD[key] === "boolean") {
      if (typeof value !== "boolean") return { why: `“${key}” is either true or false.` };
      next[key] = value;
    } else if (ONE_OF[key]) {
      if (!ONE_OF[key].includes(value)) return { why: `“${key}” is one of these numbers: ${ONE_OF[key].join(", ")}.` };
      next[key] = value;
    } else if (RANGE[key]) {
      const [low, high] = RANGE[key];
      if (!Number.isInteger(value) || value < low || value > high) return { why: `“${key}” is a whole number from ${low} to ${high}.` };
      next[key] = value;
    } else if (WORDS[key]) {
      const text = typeof value === "string" ? line(value) : null;
      if (text === null || text.length > WORDS[key]) return { why: `“${key}” is a text of up to ${WORDS[key]} letters.` };
      next[key] = text || STANDARD[key];
    } else if (NAMES[key]) {
      const what = NAMES[key], had = new Map(current[key].map(x => [x.id, x])), out = [], names = new Set();
      if (!Array.isArray(value)) return { why: `“${key}” is a list.` };
      for (const x of value) {
        const name = line(x?.name ?? had.get(x?.id)?.name ?? "");
        if (!name || name.length > NAME) return { why: `Every ${what} needs a name of up to ${NAME} letters.` };
        const extra = Object.keys(x).find(k => !FIELDS[k]); if (extra) return { why: `A ${what} has no “${line(extra).slice(0, 40)}”.` };
        if (x.id !== undefined && !had.has(x.id)) return { why: `There is no ${what} with the id “${line(x.id).slice(0, 40)}”. Leave the id out to add a new one.` };
        if (x.id !== undefined && out.some(o => o.id === x.id)) return { why: `“${name}” is in the list twice.` };
        if ([x.on, x.finished].some(v => v !== undefined && typeof v !== "boolean")) return { why: `“on” and “finished” are either true or false.` };
        const was = had.get(x.id) || { on: true }, on = x.on ?? was.on;
        if (on && names.has(name.toLowerCase())) return { why: `Two of them are called “${name}”.` };
        if (on) names.add(name.toLowerCase());
        out.push({ id: x.id ?? newId(), name, on, ...(key === "states" ? { finished: x.finished ?? was.finished ?? false } : {}) });
      }
      for (const x of current[key]) if (!out.some(o => o.id === x.id)) out.push({ ...x, on: false });
      if (out.length > MOST) return { why: `That's more than ${MOST}, counting the ones that are off. Rename one that is off instead of adding one.` };
      next[key] = out;
    } else next[key] = String(value);      // start: checked below, against the list it belongs to
  }
  if (!next.states.some(s => s.id === next.start && s.on)) return { why: "New posts need a status to start with. Choose one that is on." };
  return { settings: next };
}
