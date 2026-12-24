// The feedback module, page side. It draws itself into <div id="feedback" class="fb">, in the site's own look.
//   data-api    where the server side answers (/api/feedback)
//   data-maker  who reads it, for the sentences that name them
//   data-view   "desk" makes it the admin's desk: the list and the tools, no box to write in. Without it, it is the page for everyone, and has no tools
//   data-desk   on the page for everyone: where the desk is. Only the admin gets to see the link
// After each load it sends the site a "feedback" event with everything the server said.
const at = document.getElementById("feedback"), { api = "/api/feedback", maker = "the maker", desk: deskAt = "" } = at.dataset, DESK = at.dataset.view === "desk";
const TAG = { idea: "Idea", problem: "Problem", review: "Review", general: "General" };
const STATE = { unreviewed: "Unreviewed", interested: "Interested", planned: "Planned", doing: "In progress", done: "Done", declined: "Not planned" };
const WHY = {
  too_soon: "One post a minute. Give it a moment, then press Send again.", day_full: "That's ten posts today, the most for one day. Come back tomorrow.",
  slow_down: "That's a lot from here. Try again later.", empty: "Write something first.", own_post: "You can't vote on your own.", not_found: "That one is gone. Reload the page.",
  too_long: "That's more than 2000 characters. Shorten it first.", changed_since: "Something newer changed the same thing. Undo that first.",
};
const editor = "the maker";
const LONGEST = 2000;      // the most the admin can write in a post
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

// Makes an element. Text is only ever placed as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
async function call(body) {
  let r;
  try { r = await fetch(api, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); } catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(WHY[d.error] || "Something went wrong. Try again.");
  return d;
}

const said = h("p", { class: "fb-said", role: "status" }), say = (text) => { said.textContent = text; };
let busy = false, account = false, logins = true;          // busy: one thing at a time, so a double tap is never two votes. logins: whether the project has any
const run = (fn) => async (e) => { e?.preventDefault(); if (busy) return; busy = true; try { await fn(e); } catch (x) { say(x.message); said.scrollIntoView({ block: "nearest" }); } finally { busy = false; } };
const btn = (label, onclick, props) => h("button", { type: "button", onclick: run(onclick), ...props }, label);
const pick = (label, options, props) => h("select", { "aria-label": label, ...props }, Object.entries(options).map(([value, text]) => h("option", { value }, text)));
const tagBoxes = (on = []) => Object.entries(TAG).map(([value, text]) => h("label", { class: "fb-check" }, h("input", { type: "checkbox", name: "tag", value, checked: on.includes(value) }), text));
const ticked = (el) => [...el.querySelectorAll("[name=tag]:checked")].map(i => i.value);

// ---- finding what is already there ----

// Words that say nothing about what a post is about.
const FILLER = new Set("the and for you your are was were has have had not but with this that these those there their they them its it's from when what which who how why can could would should will just like also more some any all out please add make made get got want need wish really very maybe think use using one".split(" "));
const cutter = globalThis.Intl?.Segmenter && new Intl.Segmenter(undefined, { granularity: "word" });      // finds words in Japanese too, which has no spaces
const plain = (t) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (t) => [...new Set((cutter ? [...cutter.segment(plain(t))].filter(x => x.isWordLike).map(x => x.segment) : plain(t).split(/[^\p{L}\p{N}]+/u)).filter(w => w && !FILLER.has(w) && !/^[a-z0-9]{1,2}$/.test(w)))];
// "spin", "spins" and "spinning" are one word here: the same start, and no more than a short ending apart.
const alike = (a, b) => a === b || (Math.min(a.length, b.length) > 3 && Math.abs(a.length - b.length) < 5 && (a.startsWith(b) || b.startsWith(a)));
// Up to five posts that share the most telling words with a text. A word many posts have counts for less.
function similar(text, among = [...all.keys()].filter(everyone)) {
  const asked = words(text), posts = among.map(p => ({ p, has: words([p.text, ...p.more.map(m => m.text)].join(" ")) }));
  const worth = asked.map(w => Math.log(1 + posts.length / (1 + posts.filter(x => x.has.some(y => alike(w, y))).length)));
  const found = posts.map(({ p, has }) => { const hit = asked.map(w => has.some(y => alike(w, y))); return { p, n: hit.filter(Boolean).length, score: hit.reduce((sum, yes, i) => sum + (yes ? worth[i] : 0), 0) }; });
  return found.filter(x => x.n >= (asked.length > 3 ? 2 : 1)).sort((a, b) => b.score - a.score).slice(0, 5).map(x => x.p);
}
// A post's number: pressing it copies the link to that post.
const numbered = (p) => p.n && h("a", { class: "fb-no", href: "#" + p.n, title: "Copy the link to this post", "aria-label": `Number ${p.n}, copy the link to it`, onclick: async (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;      // opening it in a new tab still works
  e.preventDefault(); const link = e.currentTarget; history.replaceState(null, "", "#" + p.n);
  const done = await navigator.clipboard.writeText(location.href).then(() => "link copied", () => "its link is in the address bar");
  link.textContent = `#${p.n} ${done}`; say(`Number ${p.n}: ${done}.`); setTimeout(() => { link.textContent = "#" + p.n; }, 2500);
} }, "#" + p.n);
// The small line over a post: its number, then what there is to say about it.
const heading = (p, ...parts) => [numbered(p), (p.n ? " · " : "") + parts.filter(Boolean).join(" · ")];
const short = (t, max = 140) => (t.length > max ? t.slice(0, max).trimEnd() + "…" : t);

// ---- writing ----

const box = h("textarea", { name: "text", maxlength: 600, required: true, "aria-describedby": "fb-left" }), left = h("p", { id: "fb-left", class: "fb-small" });
const send = h("button", { class: "fb-send main" }), quiet = h("input", { type: "checkbox", role: "switch", class: "fb-switch", name: "quiet", "aria-describedby": "fb-who" }), who = h("p", { id: "fb-who", class: "fb-small" });
const tell = () => {
  left.textContent = `${box.maxLength - box.value.length} characters left`;
  send.textContent = quiet.checked ? "Send privately" : "Send";
  who.textContent = quiet.checked ? `Only you and ${maker} can read it.` : "Everyone can read it, without your name." + (account ? "" : `${logins ? " You're not logged in, so it" : " It"} shows up once ${maker} has checked it.`);
};
async function deliver(to) {
  const hush = quiet.checked, { waiting } = await call({ do: "post", tags: ticked(form), text: box.value, quiet: hush, to });
  form.reset(); tell(); look(); say(hush ? "Sent, and it stays private." : waiting ? "Thanks. Others see it once it's been checked." : to ? "Thanks. Your words are under that post." : "Thanks. It's on the list below.");
  await draw();
}
const unsent = h("p", { class: "fb-small", role: "status" });      // after a vote took the place of what was typed
const matches = h("ul", { class: "fb-posts" }), near = h("div", { class: "fb-near", hidden: true }, h("p", { role: "status" }), matches);
function look() {
  const found = box.value.trim() ? similar(box.value) : [], [head] = near.children;
  unsent.replaceChildren(); near.hidden = !found.length; head.textContent = found.length ? "Did someone say it already? Vote for theirs instead of sending yours, or send yours under it." : "";
  matches.replaceChildren(...found.map(p => {
    const instead = btn("Vote for this instead", async () => {
      Object.assign(p, await call({ do: "vote", id: p.id, v: 1 })); p.paint();
      const typed = box.value; box.value = ""; tell(); look();
      unsent.replaceChildren("You voted for it. What you typed wasn't sent. ", btn("Put my text back", () => { box.value = typed; tell(); look(); box.focus(); }, { class: "mini" }));
    }, { class: "mini", "aria-label": `Vote for this instead: ${short(p.text, 60)}` });
    return h("li", {}, h("p", { class: "fb-words" }, short(p.text)), h("div", { class: "fb-votes" }, !p.mine && (p.my === 1 ? h("span", { class: "fb-small" }, "You voted for this") : instead), btn("Send mine under this", () => deliver(p.id), { class: "mini", "aria-label": `Send mine under this: ${short(p.text, 60)}` }), h("span", { class: "fb-small" }, STATE[p.state])));
  }));
}
let soon; const later = () => { clearTimeout(soon); soon = setTimeout(look, 400); };
const form = h("form", { class: "fb-form", method: "post", oninput: (e) => { tell(); if (e.target === box) later(); }, onsubmit: run(() => deliver()) },
  h("label", {}, "Your feedback", box), left, near, unsent,
  h("fieldset", { class: "fb-tags" }, h("legend", {}, "Tags ", h("span", { class: "fb-small" }, "Pick all that fit")), tagBoxes()),
  send, h("label", { class: "fb-check" }, quiet, "Make feedback private"), who);

// ---- the list ----

function votes(p) {
  if (p.quiet || p.waiting) return h("span", { class: "fb-small" }, p.quiet ? "Private" : "Not public yet");
  const guests = h("span", { class: "fb-small" }), one = (v, name) => btn("", async () => { Object.assign(p, await call({ do: "vote", id: p.id, v: p.my === v ? 0 : v })); paint(); }, { class: "fb-vote mini", "data-name": name, disabled: p.mine });
  const up = one(1, "Upvote"), down = one(-1, "Downvote");
  function paint() {
    for (const [b, v, sign, n] of [[up, 1, "▲", p.up], [down, -1, "▼", p.down]]) { b.textContent = `${sign} ${n}`; b.setAttribute("aria-pressed", String(p.my === v)); b.setAttribute("aria-label", `${b.dataset.name}, ${n}${logins ? " from accounts" : ""}`); }
    guests.textContent = p.guestUp || p.guestDown ? `Guests: ▲ ${p.guestUp} ▼ ${p.guestDown}` : "";
  }
  paint(); p.paint = paint;
  return h("span", { class: "fb-votes" }, up, down, guests);
}
function remove(p) {
  const b = btn("Delete", async () => { if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to delete"; return; } await call({ do: "drop", id: p.id }); await draw(); }, { class: "fb-delete link danger" });
  return b;
}
// What was merged into a post, or added to it.
function below(m, admin) {
  const save = (hidden) => async () => { await call({ do: "mark", id: m.id, state: m.state, tags: m.tags, reply: m.reply, hidden }); await draw(); };
  return h("li", {}, h("p", { class: "fb-small" }, heading(m, day.format(m.ts * 1000), !m.quiet && !m.waiting && `▲ ${m.up + m.guestUp} ▼ ${m.down + m.guestDown}`, m.mine && "yours", m.edited && `edited by ${editor}`, m.quiet ? "private" : m.waiting && "not public yet", admin && logins && (m.guest ? "guest" : "account"), m.hidden && "hidden")), h("p", { class: "fb-words" }, m.text), m.reply && h("p", { class: "fb-words fb-answer" }, h("b", {}, "Answer: "), m.reply),
    (admin || m.mine) && h("div", { class: admin ? "fb-bar" : "fb-votes" }, admin && !m.quiet && (m.waiting || m.hidden ? btn("Show", save(false), { class: "mini" }) : btn("Hide", save(true), { class: "mini" })), admin && btn("Take out", async () => { await call({ do: "merge", id: m.id }); await draw(); say("It's a post of its own again."); }, { class: "mini" }), remove(m)));
}
// The admin's tools for a post: one line of them, and each choice saves itself. What is needed less often is behind More.
function tools(p, retitle) {
  const note = h("span", { class: "fb-small", role: "status" }); let clear, line = Promise.resolve();
  const hint = (text, line) => { note.replaceChildren(text, ...(line ? [" ", undo(line)] : [])); clearTimeout(clear); clear = setTimeout(() => { note.textContent = ""; }, 8000); };
  // Shown at once, sent one after the other so that quick choices never overtake each other, and put back if it fails.
  function save(change, text = "Saved") {
    const was = { state: p.state, tags: p.tags, reply: p.reply, hidden: p.hidden, waiting: p.waiting, topic: p.topic, pinned: p.pinned, archived: p.archived }, { waiting, ...now } = { ...was, hidden: p.hidden || p.waiting, ...change };
    if (waiting && !p.quiet && change.state && change.state !== "unreviewed") { now.hidden = false; text = "Saved. Everyone can see it now"; }      // where it stands is news for everyone
    Object.assign(p, now, { tags: now.tags.length ? now.tags : ["general"], hidden: now.hidden && !waiting, waiting: now.hidden && waiting }); paint();
    return line = line.then(() => call({ do: "mark", id: p.id, ...now })).then(({ line }) => { if (line) { log.unshift(line); told(); } hint(text, line); return true; }, (x) => { Object.assign(p, was); paint(); hint(x.message); return false; });
  }
  const state = pick("Where it stands", STATE, { onchange: () => { save({ state: state.value }); } }), tags = h("div", { class: "fb-tags", onchange: () => { save({ tags: ticked(tags) }); } }, tagBoxes(p.tags));
  const show = btn("", () => { const out = p.hidden || p.waiting; save({ hidden: !out }, out ? "Everyone can see it" : "Hidden from everyone else"); });
  const pin = btn("", () => { save({ pinned: !p.pinned }, p.pinned ? "Unpinned" : "Pinned"); arrange(); });
  const edit = btn("Edit", () => work(p), { class: "fb-edit", "aria-pressed": String(bench.has(p.id)) });
  const away = btn("", () => { save({ archived: !p.archived }, p.archived ? "Back on the list" : "Archived"); topics(); all.get(p)?.classList.toggle("fb-away", p.archived); });      // it stays as one line, to put back, until the list is next arranged
  // A button that opens a part under the line.
  const opens = (label, part, then) => { const b = btn(label, () => { part.hidden = !part.hidden; b.setAttribute("aria-expanded", String(!part.hidden)); if (!part.hidden) then?.(); }, { "aria-expanded": "false" }); return b; };
  const reply = h("input", { "aria-label": "Answer, everyone who sees the post sees it", placeholder: "Answer", maxlength: 600, value: p.reply });
  const answer = h("form", { class: "fb-answering", hidden: true, onsubmit: (e) => { e.preventDefault(); save({ reply: reply.value.trim() }, "Answer saved").then(ok => { if (ok && !answer.hidden) replies.click(); }); } }, reply, h("button", { class: "mini" }, "Save")), replies = opens("Answer", answer, () => reply.focus());
  const topic = h("input", { "aria-label": "Topic, only you see it", placeholder: "Topic, only you see it", maxlength: 40, list: "fb-topics", value: p.topic, onchange: () => { save({ topic: topic.value.replace(/\s+/g, " ").trim() }); topics(); } });
  const rest = h("div", { class: "fb-rest", hidden: true }, tags, topic, h("div", { class: "fb-row" }, remove(p)));
  function paint() {
    state.value = p.state; for (const i of tags.querySelectorAll("input")) i.checked = p.tags.includes(i.value);
    show.textContent = p.hidden || p.waiting ? "Show" : "Hide"; pin.textContent = p.pinned ? "Unpin" : "Pin"; away.textContent = p.archived ? "Put back" : "Archive"; away.className = "fb-back"; retitle();
  }
  paint();
  return { bar: [state, replies, edit, !p.quiet && show, pin, away, opens("More", rest), note], under: [answer, rest] };
}
function row(p, admin) {
  const head = h("p", { class: "fb-small" }), reply = h("p", { class: "fb-words fb-answer" }); let vote = votes(p);
  // Where a post stands is already on the admin's line of tools, so it isn't said twice there.
  const title = () => {
    head.replaceChildren(...heading(p, p.pinned && "Pinned", p.tags.map(t => TAG[t]).join(", "), !admin && STATE[p.state], day.format(p.ts * 1000), p.made ? `written by ${editor}` : p.mine && "yours", p.edited && `edited by ${editor}`, admin && logins && !p.made && (p.guest ? "guest" : "account"), p.hidden && "hidden", p.archived && "archived", p.topic).filter(Boolean));
    reply.replaceChildren(h("b", {}, "Answer: "), p.reply); reply.hidden = !p.reply; const fresh = votes(p); vote.replaceWith(fresh); vote = fresh;
  };
  title();
  const own = admin && tools(p, title);
  return h("li", { class: admin && "fb-kept" }, head, h("p", { class: "fb-words" }, p.text), reply,
    admin ? h("div", { class: "fb-bar" }, vote, own.bar) : h("div", { class: "fb-row" }, vote, p.mine && remove(p)), admin && own.under,
    (p.more.length > 0 || p.kept > 0) && under(p, admin));
}
// What lies under a post: always folded away at first. What someone opened stays open while the list is drawn again, until they reload.
const unfolded = new Set();
function under(p, admin) {
  const n = p.more.length + (p.kept || 0), asks = admin ? p.more.filter(m => m.waiting && !m.quiet).length : 0;
  const fold = h("details", { class: "fb-under", open: unfolded.has(p.id), ontoggle: () => { unfolded[fold.open ? "add" : "delete"](p.id); } }, h("summary", {}, `${n} ${n === 1 ? "post" : "posts"} ${p.made ? "in this entry" : "under this"}` + (p.kept ? `, ${p.kept} private` : "") + (asks ? `, ${asks} to check` : "")),
    h("ul", { class: "fb-posts fb-more" }, p.more.map(m => below(m, admin))));
  return fold;
}

// ---- the log ----

let log = [];
const lines = h("ul", { class: "fb-log" }), logged = h("section", { class: "fb-logged", hidden: true }, h("h2", {}, "Log"), lines);
const undo = (l) => btn("Undo", async () => { await call({ do: "undo", id: l.id }); await draw(); say(`Undone: ${did(l)}.`); }, { class: "mini fb-undo", "aria-label": `Undo: ${did(l)}` });
// One line of the log in words.
function did({ n, kind, was, set }) {
  const who = n ? "#" + n : "A post", has = (k) => Object.hasOwn(set, k);
  if (kind === "drop") return `${who} deleted`; if (kind === "split") return `${who} split in two`; if (kind === "edit") return `${who} reworded`; if (kind === "group") return `${who} made from ${set.from.map(n => "#" + n).join(", ")}`; if (kind === "merge") return set.under ? `${who} merged into #${set.n}` : `${who} taken out again`;
  return who + " " + [has("state") && `moved to ${STATE[set.state]}`, has("reply") && (set.reply ? (was.reply ? "answer changed" : "answered") : "answer removed"), has("waiting") ? !set.waiting && "shown to everyone" : has("hidden") && (set.hidden ? "hidden" : "shown again"),
    has("pinned") && (set.pinned ? "pinned" : "unpinned"), has("archived") && (set.archived ? "archived" : "put back"), has("tags") && `tagged ${set.tags.split(" ").map(t => TAG[t]).join(", ")}`, has("topic") && (set.topic ? `topic “${set.topic}”` : "topic removed")].filter(Boolean).join(", ");
}
const time = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
let longer = false;
function told() {
  const some = longer ? log : log.slice(0, 5); logged.hidden = !DESK || !log.length;
  lines.replaceChildren(...some.map(l => h("li", { class: l.undone && "fb-undone" }, h("span", {}, did(l)), h("span", { class: "fb-small" }, time.format(l.ts * 1000)), l.undone ? h("span", { class: "fb-small" }, "undone") : l.kind !== "drop" && undo(l))),
    ...(log.length > some.length ? [h("li", {}, btn(`Show all ${log.length}`, async () => { longer = true; told(); }, { class: "mini fb-undo" }))] : []));
}

// ---- working on posts, one or several side by side ----

const bench = new Map();      // post id -> its card
const tidied = (t) => t.replace(/\s+/g, " ").trim();
const cards = h("div", { class: "fb-cards" }), together = h("div", { class: "fb-together" }), hits = h("ul", { class: "fb-posts" });
const find = h("input", { type: "search", "aria-label": "Find another post to work on", placeholder: "Find another post, or its number", oninput: () => look4() });
const old = h("input", { type: "checkbox", onchange: () => look4() });
const shop = h("section", { class: "fb-bench", hidden: true, "aria-label": "Posts you are working on" }, cards,
  h("div", { class: "fb-finder" }, find, h("label", { class: "fb-check" }, old, "Archived too")), hits, together);

function look4() {
  const n = Number(/^\s*#?(\d+)\s*$/.exec(find.value)?.[1]), open = [...all.keys()].filter(p => !bench.has(p.id) && (old.checked || !p.archived));
  const found = !find.value.trim() ? [] : n ? open.filter(p => p.n === n) : similar(find.value, open);
  hits.replaceChildren(...found.map(p => h("li", {}, h("p", { class: "fb-small" }, about(p)), h("p", { class: "fb-words" }, short(p.text)), btn("Add", () => { work(p); find.value = ""; look4(); }, { class: "mini", "aria-label": `Add: ${short(p.text, 60)}` }))));
  if (find.value.trim() && !found.length) hits.append(h("li", { class: "fb-small" }, "Nothing like it." + (old.checked ? "" : " It may be archived.")));
}
const about = (p) => heading(p, p.tags.map(t => TAG[t]).join(", "), day.format(p.ts * 1000), p.quiet ? "private" : p.waiting && "not public yet", p.hidden && "hidden", p.archived && "archived", `▲ ${p.up + p.guestUp} ▼ ${p.down + p.guestDown}`);

// Opens a post on the bench. The first one brings you there; the next ones join it where you are.
function work(p) {
  if (!bench.has(p.id)) { bench.set(p.id, card(p)); settle(); }
  if (bench.size === 1) { shop.scrollIntoView({ block: "start" }); bench.get(p.id).words.focus({ preventScroll: true }); } else say(`${bench.size} posts are open side by side, above the list.`);
}
function close(id) { bench.delete(id); settle(); }
// Puts the bench in order after a post joined it or left it.
function settle() {
  shop.hidden = !bench.size;
  const open = [...bench.values()];
  cards.replaceChildren(...open.map(c => c.el));
  for (const c of open) c.others.hidden = open.length < 2 || !everyone(c.post());
  together.hidden = open.length < 2;
  gather.textContent = `Create and group these ${open.length}`;
  for (const [p, li] of all) li.querySelector(".fb-edit")?.setAttribute("aria-pressed", String(bench.has(p.id)));
}
const everyone = (p) => !(p.quiet || p.waiting || p.hidden || p.archived);      // on the list for everyone
const keepAll = async () => { for (const c of bench.values()) await c.keep(); };

// One post on the bench: its words to change, and what it said before.
function card(p) {
  const head = h("p", { class: "fb-small" }), left = h("span", { class: "fb-small", role: "status" }), before = h("details", { class: "fb-before" });
  const words = h("textarea", { rows: 2, "aria-label": `The words of number ${p.n}`, value: p.text, oninput: () => count() });
  const changed = () => tidied(words.value) !== p.text;
  const save = btn("Save", async () => { await c.keep(); await draw(); say(`Number ${p.n} is saved. Everyone sees that you edited it.`); }, { class: "mini" });
  const cut = btn("Split off highlighted words", async () => {
    const { selectionStart: from, selectionEnd: to } = words, piece = words.value.slice(from, to), text = tidied(piece);
    if (!text) return say("First highlight the words in the box.");
    if (text === tidied(words.value)) return say("That's the whole post. Highlight only a part of it.");
    const start = tidied(words.value.slice(0, from) + (/^\s/.test(piece) ? " " : "") + "|").length - 1;      // where the words begin once double spaces are gone
    await c.keep();
    await call({ do: "split", id: p.id, from: start, to: start + text.length }); await draw(); say("It's a post of its own now. Both keep the votes.");
  }, { class: "mini" });
  const others = btn("Put others under this", async () => {
    await keepAll();
    for (const id of [...bench.keys()]) if (id !== p.id) { await call({ do: "merge", id, to: p.id }); bench.delete(id); }
    close(p.id); await draw(); reveal(p.n); say("They're under it now, with their votes. Undo is in the log.");
  }, { class: "mini" });
  const shut = btn("Close", () => { if (changed() && !shut.dataset.sure) { shut.dataset.sure = "1"; shut.textContent = "Drop your changes?"; return; } close(p.id); }, { class: "mini" });
  const count = () => { left.textContent = changed() ? `${LONGEST - words.value.length} left` : ""; save.hidden = !changed(); delete shut.dataset.sure; shut.textContent = "Close"; };
  const c = {
    words, others, post: () => p,
    el: h("div", { class: "fb-card" }, h("div", { class: "fb-row" }, head, shut), words, h("div", { class: "fb-row" }, save, cut, others, left), before),
    async keep() { if (!changed()) return; await call({ do: "edit", id: p.id, text: words.value }); p.text = tidied(words.value); },
    // After the list was read again: new words from the server, unless something here isn't saved yet.
    renew(fresh) { const mine = changed(); p = fresh; if (!mine) words.value = p.text; paint(); },
  };
  function paint() {
    head.replaceChildren(...about(p).filter(Boolean)); count();
    const versions = p.versions || []; before.hidden = !versions.length;
    before.replaceChildren(h("summary", {}, `Earlier versions (${versions.length})`), ...versions.map(v => h("div", {}, h("p", { class: "fb-small" }, "Until " + time.format(v.ts * 1000)), h("p", { class: "fb-words" }, v.text), btn("Put this in the box", () => { words.value = v.text; count(); words.focus(); }, { class: "mini" }))));
  }
  paint();
  return c;
}
// One new entry that stands for all of them.
const summary = h("textarea", { rows: 2, placeholder: "Your words for all of them", "aria-label": "Your words for all of them" }), kinds = h("div", { class: "fb-tags" }, tagBoxes());
const gather = btn("", async () => {
  if (!tidied(summary.value)) return say("First write what they have in common.");
  await keepAll();
  const { id } = await call({ do: "group", ids: [...bench.keys()], text: summary.value, tags: ticked(kinds) });
  bench.clear(); settle(); summary.value = ""; for (const i of kinds.querySelectorAll("input")) i.checked = false;
  await draw(); reveal([...all.keys()].find(p => p.id === id)?.n); say("Done. They're under your new entry, with their votes. Undo is in the log.");
}, { class: "mini main" });
together.append(h("b", { class: "fb-small" }, "Or make one new entry from these"), summary, h("div", { class: "fb-row" }, kinds, gather));

// ---- the desk's sorting and filtering ----

const net = (p) => p.up - p.down, guestNet = (p) => p.guestUp - p.guestDown;
const ORDER = { newest: (a, b) => b.ts - a.ts, oldest: (a, b) => a.ts - b.ts, all: (a, b) => net(b) + guestNet(b) - net(a) - guestNet(a), accounts: (a, b) => net(b) - net(a), guests: (a, b) => guestNet(b) - guestNet(a) };
const list = h("ul", { class: "fb-posts" }), none = h("p", { class: "fb-small", hidden: true }), all = new Map();       // post -> its line
const by = {
  state: pick("State", { needs: "Needs you", "": "Any state", ...STATE, archived: "Archived" }), days: pick("Sent", { "": "Any time", "1 day": "Last 24 hours", "7 days": "Last 7 days", "30 days": "Last 30 days" }),
  from: pick("From", { "": "Accounts and guests", account: "Accounts only", guest: "Guests only" }), tag: pick("Tag", { "": "Any tag", ...TAG }),
  topic: pick("Topic", { "": "Any topic" }), sort: pick("Sort by", { newest: "Newest first", oldest: "Oldest first", all: "Most votes, all", accounts: "Most account votes", guests: "Most guest votes" }),
};
// The topics in use, with how many posts each has: where the problems pile up.
const known = h("datalist", { id: "fb-topics" });
function topics() {
  const n = new Map(), was = by.topic.value; for (const p of all.keys()) if (p.topic && !p.archived) n.set(p.topic, (n.get(p.topic) || 0) + 1 + p.more.length);
  const sorted = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  by.topic.replaceChildren(h("option", { value: "" }, "Any topic"), ...sorted.map(([t, c]) => h("option", { value: t }, `${t} (${c})`))); by.topic.value = n.has(was) ? was : ""; by.topic.hidden = !n.size;
  known.replaceChildren(...sorted.map(([t]) => h("option", { value: t })));
}
const shownOf = h("p", { class: "fb-small", role: "status" });
const clear = () => { for (const s of Object.values(by)) s.selectedIndex = 0; };
// Nothing was decided about it yet, or something under it still waits to be let in.
const needs = (p) => !p.archived && (p.state === "unreviewed" || p.more.some(m => m.waiting && !m.quiet));
const news = btn("Unreviewed this week", async () => { clear(); by.state.value = "unreviewed"; by.days.value = "7 days"; arrange(); });
const desk = h("div", { class: "fb-desk", hidden: true, onchange: () => arrange() }, h("div", { class: "fb-filters" }, Object.values(by)), h("div", { class: "fb-row" }, news, shownOf), known);
// Moves and hides lines instead of drawing them again, so nothing half typed is lost.
function arrange() {
  if (!desk.hidden) {
    const since = by.days.value && Date.now() / 1000 - parseInt(by.days.value) * 86400, fits = (p) => (by.state.value === "archived" ? p.archived : by.state.value === "needs" ? needs(p) : !p.archived && (!by.state.value || p.state === by.state.value)) && (!by.topic.value || p.topic === by.topic.value) && p.ts >= since && (!by.from.value || p.guest === (by.from.value === "guest")) && (!by.tag.value || p.tags.includes(by.tag.value));
    const posts = [...all.keys()].sort((a, b) => b.pinned - a.pinned || ORDER[by.sort.value](a, b) || b.ts - a.ts);
    let n = 0;
    for (const p of posts) { const li = all.get(p); li.hidden = !fits(p); li.classList.remove("fb-away"); if (!li.hidden) n++; list.append(li); }
    shownOf.textContent = `${n} of ${posts.length}`; none.hidden = n > 0;
    none.textContent = !posts.length ? "No feedback yet." : by.state.value === "needs" ? "Nothing needs you right now. “Any state” shows everything." : "Nothing here fits these filters.";
  } else none.hidden = all.size > 0;
}

// An address that ends in #12 opens number 12, whatever the filters say.
function jump() { const n = Number(/^#(\d+)$/.exec(location.hash)?.[1]); if (n) reveal(n); }
function reveal(n) {
  const p = [...all.keys()].find(p => p.n === n || p.more.some(m => m.n === n)); if (!p) return say(`Number ${n} isn't here.`);
  if (all.get(p).hidden) { clear(); by.state.value = p.archived ? "archived" : ""; arrange(); }
  for (const li of list.children) li.classList.toggle("fb-here", li === all.get(p));
  if (p.n !== n) all.get(p).querySelector(".fb-under").open = true;
  all.get(p).scrollIntoView({ block: "center" });
}
addEventListener("hashchange", jump);

const apart = h("p", { class: "fb-small", hidden: true }, "You can vote without an account. Guests' votes are counted separately.");
const door = h("p", { class: "fb-small", hidden: true }, h("a", { href: deskAt }, "Open your desk"), " to answer and sort. This page is what everyone sees.");
// On the page for everyone, the admin sees what everyone sees, and their own posts.
const everyones = (list) => list.filter(p => p.mine || !(p.hidden || p.waiting || p.quiet || p.archived)).map(({ hidden, archived, guest, topic, versions, ...p }) => ({ ...p, ...(p.more ? { more: everyones(p.more) } : {}) }));
let first = true;
async function draw() {
  const d = await call();
  if (DESK && !d.admin) { at.replaceChildren(h("p", {}, "This is the desk of whoever runs this site. Log in as them, then reload.")); return; }
  account = d.account; logins = d.logins !== false; tell(); apart.hidden = DESK || account || !logins || !d.posts.length; desk.hidden = !DESK; door.hidden = DESK || !d.admin || !deskAt; log = d.log || []; told();
  if (!logins) { by.from.hidden = true; for (const o of [...by.sort.options]) if (o.value === "accounts" || o.value === "guests") o.remove(); by.sort.querySelector("[value=all]").textContent = "Most votes"; }
  // A line that hasn't changed stays as it is, and a new one takes over a half typed answer: drawing again never costs anyone their words.
  const old = new Map([...all].map(([p, li]) => [p.id, [p, li]])), same = (p) => JSON.stringify([p.n, p.text, p.tags, p.state, p.reply, p.quiet, p.waiting, p.hidden, p.archived, p.pinned, p.topic, p.edited, p.kept, p.more]);
  all.clear();
  for (const p of DESK ? d.posts : everyones(d.posts)) {
    const [was, li] = old.get(p.id) || [], typed = li?.querySelector("[placeholder=Answer]")?.value;
    if (was && same(was) === same(p)) { all.set(Object.assign(was, p), li); was.paint?.(); continue; }
    const fresh = row(p, DESK); all.set(p, fresh);
    if (DESK && typed !== undefined && typed !== was.reply) { fresh.querySelector("[placeholder=Answer]").value = typed; fresh.querySelector(".fb-bar [aria-expanded]").click(); }
  }
  list.replaceChildren(...all.values()); none.textContent = "Nothing yet. Yours can be the first."; topics(); arrange();
  for (const [id, c] of bench) { const p = [...all.keys()].find(p => p.id === id); if (p) c.renew(p); else bench.delete(id); }
  settle(); look4(); if (first) { first = false; jump(); }
  at.dispatchEvent(new CustomEvent("feedback", { detail: d }));
}

at.replaceChildren(...(DESK ? [desk, said, shop, none, list, logged] : [door, form, said, h("h2", {}, "What people said"), apart, none, list]));
tell(); draw().catch((x) => say(x.message));
