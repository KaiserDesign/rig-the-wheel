// The feedback module, page side. It draws itself into <div id="feedback" class="fb">, in the site's own look.
//   data-api    where the server side answers (/api/feedback)
//   data-maker  who reads it, for the sentences that name them
//   data-view   "desk" makes it the admin's desk: the list and the tools, no box to write in. Without it, it is the page for everyone, and has no tools
//   data-desk   on the page for everyone: where the desk is. Only the admin gets to see the button, in the element with class "fb-head" if the page has one (its title), else at the top
// After each load it sends the site a "feedback" event with everything the server said.
const at = document.getElementById("feedback"), { api = "/api/feedback", maker = "the maker", desk: deskAt = "" } = at.dataset, DESK = at.dataset.view === "desk";
const WHY = {
  too_soon: () => `One post every ${span(SET.wait)}. Give it a moment, then press Send again.`, day_full: () => `That's ${SET.aDay} today, the most for one day. Come back tomorrow.`,
  slow_down: "That's a lot from here. Try again later.", empty: "Write something first.", no_tag: "Pick at least one tag first.", own_post: "You can't vote on your own.", not_found: "That one is gone. Reload the page.",
  too_long: (d) => `That's more than ${d.most || LONGEST} characters. Shorten it first.`, changed_since: "Something newer changed the same thing. Undo that first.",
  no_private: "Private posts are switched off here, so it wasn't sent. Reload the page to see how it is now.", no_votes: "Voting like that is switched off here. Reload the page.",
  bad_settings: (d) => "Not saved. " + d.why, moved: "The feedback here has moved. Reload the page to see where.", cant_reach: "That project's site doesn't answer right now. Nothing was changed. Try again later.", bad_key: "That project no longer lets this hub in. Connect it again.",
  other_project: "Those are from different projects. Only posts of the same project can go together.",
};
const NUMBER = /^#?((?:[a-z0-9-]+-)?\d+)$/;      // a post's number; where several projects share a list, the project's name comes first (carrd-5)
const editor = "the maker";
const LONGEST = 2000;      // the most the admin can write in a post
const tally = (p) => SET.votes && `▲ ${p.up + p.guestUp}` + (SET.down ? ` ▼ ${p.down + p.guestDown}` : "");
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
  if (!r.ok) { const why = WHY[d.error]; throw new Error(typeof why === "function" ? why(d) : why || "Something went wrong. Try again."); }
  return d;
}

const span = (n) => (n === 60 ? "minute" : n % 60 ? `${n} seconds` : `${n / 60} minutes`);

// The settings (settings.js), as the server has them: tags and statuses with their names, limits, and what is switched off.
const opened = await call().catch(() => null);
const SET = { private: true, tags: [], states: [], start: "", longest: 1000, aDay: 10, wait: 60, perPage: 10, votes: true, down: true, guestsWait: true, label: "Your feedback", hint: "", send: "Send", thanks: "Thanks! We got it.", ...opened?.settings };
const TAG = Object.fromEntries(SET.tags.map(t => [t.id, t.name])), STATE = Object.fromEntries(SET.states.map(s => [s.id, s.name])), named = (tags) => tags.map(t => TAG[t] || t).join(", ");
// What can be chosen: what is on, and what the post has already. On a desk for several projects, a tag can belong to some of them only (for).
const offered = (list, p, has = []) => list.filter(x => has.includes(x.id) || (x.on && (!x.for || !p || x.for.includes(p.in))));
const names = (list) => Object.fromEntries(list.map(x => [x.id, x.name]));
const starts = (p) => p.state === (SET.starts ? SET.starts[p.in] : SET.start);

const said = h("p", { class: "fb-said", role: "status" }), say = (text) => { said.textContent = text; };
let busy = false, account = false, logins = true;          // busy: one thing at a time, so a double tap is never two votes. logins: whether the project has any
const run = (fn) => async (e) => { e?.preventDefault(); if (busy) return; busy = true; try { await fn(e); } catch (x) { say(x.message); said.scrollIntoView({ block: "nearest" }); } finally { busy = false; } };
const btn = (label, onclick, props) => h("button", { type: "button", onclick: run(onclick), ...props }, label);
const pick = (label, options, props) => h("select", { "aria-label": label, ...props }, choices(options));
const choices = (options) => Object.entries(options).map(([value, text]) => h("option", { value }, text));
const tagBoxes = (on = [], p) => Object.entries(names(offered(SET.tags, p, on))).map(([value, text]) => h("label", { class: "fb-check" }, h("input", { type: "checkbox", name: "tag", value, checked: on.includes(value) }), text));
const ticked = (el) => [...el.querySelectorAll("[name=tag]:checked")].map(i => i.value);

// ---- finding what is already there ----

// Words that say nothing about what a post is about.
const FILLER = new Set("the and for you your are was were has have had not but with this that these those there their they them its it's from when what which who how why can could would should will just like also more some any all out please add make made get got want need wish really very maybe think use using one".split(" "));
const cutter = globalThis.Intl?.Segmenter && new Intl.Segmenter(undefined, { granularity: "word" });      // finds words in Japanese too, which has no spaces
const plain = (t) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const pieces = (t) => [...new Set((cutter ? [...cutter.segment(plain(t))].filter(x => x.isWordLike).map(x => x.segment) : plain(t).split(/[^\p{L}\p{N}]+/u)).filter(Boolean))];
const words = (t) => pieces(t).filter(w => !FILLER.has(w) && !/^[a-z0-9]{1,2}$/.test(w));
// Cutting a text into words is the slow part, so with thousands of posts it is done once for each text.
const cuts = new WeakMap(), once = (p, as, text, cut) => { const had = cuts.get(p) || {}; cuts.set(p, had); if (had[as]?.text !== text) had[as] = { text, is: cut(text) }; return had[as].is; };
// "spin", "spins" and "spinning" are one word here: the same start, and no more than a short ending apart.
const alike = (a, b) => a === b || (Math.min(a.length, b.length) > 3 && Math.abs(a.length - b.length) < 5 && (a.startsWith(b) || b.startsWith(a)));
// Up to five posts that share the most telling words with a text. A word many posts have counts for less.
function similar(text, among = [...all.keys()].filter(everyone)) {
  const asked = words(text), posts = among.map(p => ({ p, has: once(p, "near", [p.text, ...p.more.map(m => m.text)].join(" "), words) }));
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

const box = h("textarea", { name: "text", maxlength: SET.longest, required: true, placeholder: SET.hint || null, "aria-describedby": "fb-left" }), left = h("p", { id: "fb-left", class: "fb-small" });
const send = h("button", { class: "fb-send main" }, SET.send), quiet = h("input", { type: "checkbox", role: "switch", class: "fb-switch", name: "quiet" }), missing = h("p", { class: "fb-alert", role: "alert" }), some = SET.tags.some(t => t.on);
const tell = () => { left.textContent = `${box.maxLength - box.value.length} characters left`; };
// The button itself says thanks, for as long as nothing new can be sent anyway.
function thank() {
  send.disabled = true; send.classList.add("fb-sent"); send.textContent = SET.thanks;
  setTimeout(() => { send.disabled = false; send.classList.remove("fb-sent"); send.textContent = SET.send; }, Math.max(SET.wait, 4) * 1000);
}
async function deliver(to) {
  if (some && !ticked(form).length) { missing.textContent = "Pick at least one tag, then send."; form.querySelector("[name=tag]").focus(); return; }
  await call({ do: "post", tags: ticked(form), text: box.value, quiet: quiet.checked, to });
  form.reset(); tell(); look(); say(""); thank();
  await draw();
}
const unsent = h("p", { class: "fb-small", role: "status" });      // after a vote took the place of what was typed
const matches = h("ul", { class: "fb-posts" }), near = h("div", { class: "fb-near", hidden: true }, h("p", { role: "status" }), matches);
function look() {
  const found = box.value.trim() ? similar(box.value) : [], [head] = near.children;
  unsent.replaceChildren(); near.hidden = !found.length; head.textContent = found.length ? SET.votes ? "Did someone say it already? Vote for theirs instead of sending yours, or send yours under it." : "Did someone say it already? You can send yours under it." : "";
  matches.replaceChildren(...found.map(p => {
    const instead = btn("Vote for this instead", async () => {
      Object.assign(p, await call({ do: "vote", id: p.id, v: 1 })); p.paint();
      const typed = box.value; box.value = ""; tell(); look();
      unsent.replaceChildren("You voted for it. What you typed wasn't sent. ", btn("Put my text back", () => { box.value = typed; tell(); look(); box.focus(); }, { class: "mini" }));
    }, { class: "mini", "aria-label": `Vote for this instead: ${short(p.text, 60)}` });
    return h("li", {}, h("p", { class: "fb-words" }, short(p.text)), h("div", { class: "fb-votes" }, SET.votes && !p.mine && (p.my === 1 ? h("span", { class: "fb-small" }, "You voted for this") : instead), btn("Send mine under this", () => deliver(p.id), { class: "mini", "aria-label": `Send mine under this: ${short(p.text, 60)}` }), h("span", { class: "fb-small" }, STATE[p.state])));
  }));
}
let soon; const later = () => { clearTimeout(soon); soon = setTimeout(look, 400); };
const intro = h("p", { class: "fb-small" });
const part = (...kids) => h("div", { class: "fb-part" }, kids), rule = `Up to ${SET.aDay} a day${SET.wait ? `, at least ${SET.wait === 60 ? "a minute" : span(SET.wait)} apart` : ""}.`;
const form = h("form", { class: "fb-form", method: "post", oninput: (e) => { tell(); missing.textContent = ""; if (e.target === box) later(); }, onsubmit: run(() => deliver()) },
  part(h("label", {}, SET.label, box), left, near, unsent),
  some && h("fieldset", { class: "fb-tags" }, h("legend", {}, "Tags ", h("span", { class: "fb-small" }, "Pick at least one")), tagBoxes(), missing),
  part(SET.private && h("label", { class: "fb-check" }, quiet, h("span", {}, "Make feedback private? ", h("span", { class: "fb-small" }, `(only you and ${maker} can read it)`))),
    intro, h("div", { role: "status" }, send), h("p", { class: "fb-small" }, rule)));

// ---- the list ----

function votes(p) {
  if (p.quiet || p.waiting) return h("span", { class: "fb-small" }, p.quiet ? "Private" : "Not public yet");
  if (!SET.votes) return h("span", { class: "fb-votes", hidden: true });
  const guests = h("span", { class: "fb-small" }), one = (v, name) => btn("", async () => { Object.assign(p, await call({ do: "vote", id: p.id, v: p.my === v ? 0 : v })); paint(); }, { class: "fb-vote mini", "data-name": name, disabled: p.mine });
  const up = one(1, "Upvote"), down = one(-1, "Downvote"); down.hidden = !SET.down;
  function paint() {
    for (const [b, v, sign, n] of [[up, 1, "▲", p.up], [down, -1, "▼", p.down]]) { b.textContent = `${sign} ${n}`; b.setAttribute("aria-pressed", String(p.my === v)); b.setAttribute("aria-label", `${b.dataset.name}, ${n}${logins ? " from accounts" : ""}`); }
    guests.textContent = p.guestUp || p.guestDown ? `Guests: ▲ ${p.guestUp}${SET.down ? ` ▼ ${p.guestDown}` : ""}` : "";
  }
  paint(); p.paint = paint;
  return h("span", { class: "fb-votes" }, h("span", { class: "fb-pair" }, up, down), guests);
}
function remove(p) {
  const b = btn("Delete", async () => { if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to delete"; return; } await call({ do: "drop", id: p.id }); await draw(); }, { class: "fb-delete link danger" });
  return b;
}
// What was merged into a post, or added to it.
function below(m, admin) {
  const save = (hidden) => async () => { await call({ do: "mark", id: m.id, state: m.state, tags: m.tags, reply: m.reply, hidden }); await draw(); };
  return h("li", {}, h("p", { class: "fb-small" }, heading(m, day.format(m.ts * 1000), !m.quiet && !m.waiting && tally(m), m.mine && "yours", m.edited && `edited by ${editor}`, m.quiet ? "private" : m.waiting && "not public yet", admin && logins && byWhom(m), m.hidden && "hidden")), h("p", { class: "fb-words" }, m.text), m.reply && h("p", { class: "fb-words fb-answer" }, h("b", {}, "Answer: "), m.reply),
    (admin || m.mine) && h("div", { class: admin ? "fb-bar" : "fb-votes" }, admin && !m.quiet && (m.waiting || m.hidden ? btn("Show", save(false), { class: "mini" }) : btn("Hide", save(true), { class: "mini" })), admin && btn("Take out", async () => { await call({ do: "merge", id: m.id }); await draw(); say("It's a post of its own again."); }, { class: "mini" }), remove(m)));
}
// The admin's tools for a post: one line of them, and each choice saves itself. What is needed less often is behind More.
function tools(p, retitle) {
  const note = h("span", { class: "fb-small", role: "status" }); let clear, line = Promise.resolve();
  const hint = (text, line) => { note.replaceChildren(text, ...(line ? [" ", undo(line)] : [])); clearTimeout(clear); clear = setTimeout(() => { note.textContent = ""; }, 8000); };
  // Shown at once, sent one after the other so that quick choices never overtake each other, and put back if it fails.
  function save(change, text = "Saved") {
    const was = { state: p.state, tags: p.tags, reply: p.reply, hidden: p.hidden, waiting: p.waiting, topic: p.topic, pinned: p.pinned, archived: p.archived }, { waiting, ...now } = { ...was, hidden: p.hidden || p.waiting, ...change };
    if (waiting && !p.quiet && change.state && !starts(now.state ? { ...p, state: now.state } : p)) { now.hidden = false; text = "Saved. Everyone can see it now"; }      // where it stands is news for everyone
    Object.assign(p, now, { tags: now.tags.length || !SET.tags.some(t => t.id === "general" && t.on) ? now.tags : ["general"], hidden: now.hidden && !waiting, waiting: now.hidden && waiting }); paint();
    return line = line.then(() => call({ do: "mark", id: p.id, ...now })).then(({ line }) => { if (line) { logCount++; if (leaf === 1) log = [line, ...log].slice(0, LINES); told(); } hint(text, line); return true; }, (x) => { Object.assign(p, was); paint(); hint(x.message); return false; });
  }
  const state = pick("Where it stands", names(offered(SET.states, p, [p.state])), { onchange: () => { save({ state: state.value }); } }), tags = h("div", { class: "fb-tags", onchange: () => { save({ tags: ticked(tags) }); } }, tagBoxes(p.tags, p));
  const show = btn("", () => { const out = p.hidden || p.waiting; save({ hidden: !out }, out ? "Everyone can see it" : "Hidden from everyone else"); });
  const pin = btn("", () => { save({ pinned: !p.pinned }, p.pinned ? "Unpinned" : "Pinned"); arrange(); });
  const edit = btn("Edit", () => (benches.has(p.id) ? leave(p.id) : work(p)), { class: "fb-edit", "aria-expanded": String(benches.has(p.id)) });
  const away = btn("", () => { save({ archived: !p.archived }, p.archived ? "Back on the list" : "Archived"); topics(); all.get(p)?.classList.toggle("fb-away", p.archived); });      // it stays as one line, to put back, until the list is next arranged
  // A button that opens a part under the line.
  const opens = (label, part, then) => { const b = btn(label, () => { part.hidden = !part.hidden; b.setAttribute("aria-expanded", String(!part.hidden)); if (!part.hidden) then?.(); }, { "aria-expanded": "false" }); return b; };
  const reply = h("input", { "aria-label": "Answer, everyone who sees the post sees it", placeholder: "Answer", maxlength: 600, value: p.reply });
  const answer = h("form", { class: "fb-answering", hidden: true, onsubmit: (e) => { e.preventDefault(); save({ reply: reply.value.trim() }, "Answer saved").then(ok => { if (ok && !answer.hidden) replies.click(); }); } }, reply, h("button", { class: "mini" }, "Save")), replies = opens("Answer", answer, () => reply.focus());
  const topic = h("input", { "aria-label": "Topic, only you see it", placeholder: "Topic, only you see it", maxlength: 40, list: "fb-topics", value: p.topic, onchange: () => { save({ topic: topic.value.replace(/\s+/g, " ").trim() }); topics(); } });
  const rest = h("div", { class: "fb-rest", hidden: true }, tags, topic, h("div", { class: "fb-row" }, remove(p)));
  function paint() {
    state.value = p.state; for (const i of tags.querySelectorAll("input")) i.checked = p.tags.includes(i.value);
    show.textContent = p.hidden || p.waiting ? "Show" : "Hide"; show.className = p.waiting ? "fb-ask" : ""; pin.textContent = p.pinned ? "Unpin" : "Pin"; away.textContent = p.archived ? "Put back" : "Archive"; away.className = "fb-back"; retitle();
  }
  paint();
  return { bar: [state, replies, edit, !p.quiet && show, pin, away, opens("More", rest), note], under: [answer, rest] };
}
function row(p, admin) {
  const head = h("p", { class: "fb-small" }), reply = h("p", { class: "fb-words fb-answer" }); let vote = votes(p);
  // Where a post stands is already on the admin's line of tools, so it isn't said twice there.
  const title = () => {
    head.replaceChildren(...heading(p, p.pinned && "Pinned", named(p.tags), !admin && STATE[p.state], day.format(p.ts * 1000), p.made ? `written by ${editor}` : p.mine && "yours", p.edited && `edited by ${editor}`, admin && logins && !p.made && byWhom(p), p.hidden && "hidden", p.archived && "archived", p.topic).filter(Boolean));
    reply.replaceChildren(h("b", {}, "Answer: "), p.reply); reply.hidden = !p.reply; const fresh = votes(p); vote.replaceWith(fresh); vote = fresh;
  };
  title();
  const own = admin && tools(p, title);
  const line = h("div", { class: "fb-line" }, head, h("div", { class: "fb-side" }, vote)), fold = (p.more.length > 0 || p.kept > 0) && under(p, admin), text = h("p", { class: "fb-words" }, p.text);
  // One line for everything about it, the votes at its end; then the words. Your own can be deleted, at the bottom right: beside whatever comes last.
  if (admin) return h("li", { class: "fb-kept" }, line, text, reply, h("div", { class: "fb-bar" }, own.bar), own.under, fold);
  const parts = [text, p.reply && reply, fold].filter(Boolean), last = p.mine && parts.pop();
  return h("li", {}, line, parts, last && h("div", { class: "fb-foot" }, last, remove(p)));
}
// What lies under a post: always folded away at first. What someone opened stays open while the list is drawn again, until they reload.
const unfolded = new Set();
function under(p, admin) {
  const n = p.more.length + (p.kept || 0), asks = admin ? p.more.filter(m => m.waiting && !m.quiet).length : 0;
  const fold = h("details", { class: "fb-under", open: unfolded.has(p.id), ontoggle: () => { unfolded[fold.open ? "add" : "delete"](p.id); } }, h("summary", {}, `${n} ${n === 1 ? "post" : "posts"} ${p.made ? "in this entry" : "under this"}` + (p.kept ? `, ${p.kept} private` : "") + (asks ? `, ${asks} to check` : "")),
    h("ul", { class: "fb-posts fb-more" }, p.more.map(m => below(m, admin))));
  return fold;
}

// ---- pages, for the log and for the list ----

// Back, the page before, this one, the page after, forward, how many there are; with more than those, a small box to go straight to one.
function pageLine(nav, at, last, turn, [before, after]) {
  const to = (n, text, name) => btn(text, () => turn(n), { "aria-label": name, disabled: n < 1 || n > last }), near = (n) => n >= 1 && n <= last && to(n, String(n), `Page ${n}`);
  const box = h("input", { type: "number", min: 1, max: last, required: true, "aria-label": `Page, 1 to ${last}` });
  const go = h("form", { class: "fb-goto", novalidate: true, onsubmit: run(async () => { const n = Math.round(Number(box.value)); if (n) await turn(Math.min(Math.max(1, n), last)); else box.focus(); }) }, box, h("button", { "aria-label": "Go to that page" }, "Go"));
  nav.replaceChildren(...(last < 2 ? [] : [to(at - 1, "←", before), near(at - 1), h("b", { class: "fb-now", "aria-current": "page", "aria-label": `Page ${at}, this one` }, String(at)), near(at + 1), to(at + 1, "→", after), h("span", { class: "fb-small" }, `of ${count1(last)}`), last > 2 && go].filter(Boolean)));
}

// ---- the log ----

const LINES = 20;                         // on one page of it, as the server sends them
let log = [], logCount = 0, leaf = 1;
const lines = h("ul", { class: "fb-log" }), pager = h("nav", { class: "fb-pager", "aria-label": "Pages of the log" }), logged = h("section", { class: "fb-logged", hidden: true }, h("h2", {}, "Log"), lines, pager);
async function turnTo(n) { ({ log, logged: logCount } = await call({ do: "log", page: n })); leaf = n; told(); }
function pages() {
  const last = Math.max(1, Math.ceil(logCount / LINES)); pager.hidden = last < 2; pageLine(pager, leaf, last, turnTo, ["Newer lines", "Older lines"]);
}
const undo = (l) => btn("Undo", async () => { await call({ do: "undo", id: l.id }); await draw(); say(`Undone: ${did(l)}.`); }, { class: "mini fb-undo", "aria-label": `Undo: ${did(l)}` });
// One line of the log in words.
const ABOUT = { private: "private posts", tags: "tags", states: "statuses", start: "the first status", longest: "the longest post", aDay: "posts a day", wait: "the wait between posts", perPage: "posts on a page", votes: "voting", down: "down votes", guestsWait: "guests' posts waiting", label: "the words over the box", hint: "the words in the box", send: "the words on the button", thanks: "the thank-you on the button" };
function did({ n, kind, was, set, of }) {
  if (kind === "settings") return `Settings changed${of ? ` in ${of}` : ""}: ${Object.keys(set).map(k => ABOUT[k] || k).join(", ")}`;
  const who = n ? "#" + n : "A post", has = (k) => Object.hasOwn(set, k);
  if (kind === "drop") return `${who} deleted`; if (kind === "split") return `${who} split in two`; if (kind === "edit") return `${who} reworded`; if (kind === "group") return `${who} made from ${set.from.map(n => "#" + n).join(", ")}`; if (kind === "merge") return set.under ? `${who} merged into #${set.n}` : `${who} taken out again`;
  return who + " " + [has("state") && `moved to ${STATE[set.state]}`, has("reply") && (set.reply ? (was.reply ? "answer changed" : "answered") : "answer removed"), has("waiting") ? !set.waiting && "shown to everyone" : has("hidden") && (set.hidden ? "hidden" : "shown again"),
    has("pinned") && (set.pinned ? "pinned" : "unpinned"), has("archived") && (set.archived ? "archived" : "put back"), has("tags") && `tagged ${named(set.tags.split(" ").filter(Boolean)) || "nothing"}`, has("topic") && (set.topic ? `topic “${set.topic}”` : "topic removed")].filter(Boolean).join(", ");
}
const time = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function told() {
  logged.hidden = !DESK || !log.length; pages();
  lines.replaceChildren(...log.map(l => h("li", { class: l.undone && "fb-undone" }, h("span", {}, did(l)), h("span", { class: "fb-small" }, time.format(l.ts * 1000)), l.undone ? h("span", { class: "fb-small" }, "undone") : l.kind !== "drop" && undo(l))));
}

// ---- editing, inside the post itself; other posts can be brought in beside it ----

const benches = new Map();      // post id -> the bench that is open inside that post
const cards = new Map();        // post id -> its card, on whichever bench it is
const tidied = (t) => t.replace(/\s+/g, " ").trim();
const about = (p) => heading(p, named(p.tags), day.format(p.ts * 1000), p.quiet ? "private" : p.waiting && "not public yet", p.hidden && "hidden", p.archived && "archived", !p.quiet && !p.waiting && tally(p));
const everyone = (p) => !(p.quiet || p.waiting || p.hidden || p.archived);      // on the list for everyone
const post = (id) => [...all.keys()].find(p => p.id === id);

// Opens a post where it is. If it was brought in beside another one, it comes back from there, with what was typed.
function work(p) {
  for (const b of benches.values()) b.ids.delete(p.id);
  benches.set(p.id, bench(p)); settle(); cards.get(p.id).words.focus({ preventScroll: true });
}
// Closes a post's bench. Words that aren't saved are only dropped after a second press.
function leave(id) {
  const b = benches.get(id), open = [...b.ids].map(i => cards.get(i));
  if (open.some(c => c.changed()) && !b.sure) { b.sure = true; b.shut.textContent = "Drop your changes?"; return; }
  for (const i of b.ids) cards.delete(i);
  benches.delete(id); settle();
}
// Puts every bench in its post, and its cards in order, after something joined, left or was drawn again.
function settle() {
  for (const [id, b] of benches) if (!cards.has(id) && b.started) { for (const i of b.ids) cards.delete(i); benches.delete(id); }
  for (const p of all.keys()) {
    const b = benches.get(p.id), li = b ? lineOf(p) : all.get(p); if (!li) continue;
    const edit = li.querySelector(".fb-edit");
    li.classList.toggle("fb-open", !!b); edit?.setAttribute("aria-expanded", String(!!b));
    if (!b) li.querySelector(":scope > .fb-bench")?.remove();
    if (b) { b.order(); if (b.el.parentElement !== li) li.querySelector(":scope > .fb-words").after(b.el); }
  }
}

function bench(host) {
  const side = h("div", { class: "fb-cards" }), hits = h("ul", { class: "fb-posts" });
  const find = h("input", { type: "search", "aria-label": "Find another post", placeholder: "Find another post, or its number", oninput: () => look4() }), old = h("input", { type: "checkbox", onchange: () => look4() });
  const finder = h("div", { class: "fb-finder", hidden: true }, find, h("label", { class: "fb-check" }, old, "Archived too"));
  const more = btn("Bring in another post", () => { finder.hidden = !finder.hidden; hits.hidden = finder.hidden; more.setAttribute("aria-expanded", String(!finder.hidden)); if (!finder.hidden) find.focus(); }, { class: "mini", "aria-expanded": "false" });
  const shut = btn("Close", () => leave(host.id), { class: "mini" });
  // One new entry that stands for all of them.
  const summary = h("textarea", { rows: 2, placeholder: "Your words for all of them", "aria-label": "Your words for all of them" }), kinds = h("div", { class: "fb-tags" }, tagBoxes([], host));
  const gather = btn("", async () => {
    if (!tidied(summary.value)) return say("First write what they have in common.");
    for (const id of b.ids) await cards.get(id).keep();
    const { id } = await call({ do: "group", ids: [...b.ids], text: summary.value, tags: ticked(kinds) });
    for (const i of b.ids) cards.delete(i); benches.delete(host.id);
    await draw(); reveal(post(id)?.n); say("Done. They're under your new entry, with their votes. Undo is in the log.");
  }, { class: "mini main" });
  const together = h("div", { class: "fb-together", hidden: true }, h("b", { class: "fb-small" }, "Or make one new entry from these"), summary, h("div", { class: "fb-row" }, kinds, gather));
  function look4() {
    const n = NUMBER.exec(find.value.trim())?.[1], open = [...all.keys()].filter(p => !cards.has(p.id) && p.in === host.in && (old.checked || !p.archived));
    const found = !find.value.trim() ? [] : n ? open.filter(p => String(p.n) === n || String(p.n).endsWith("-" + n)) : similar(find.value, open);
    hits.replaceChildren(...found.map(p => h("li", {}, h("p", { class: "fb-small" }, about(p)), h("p", { class: "fb-words" }, short(p.text)), btn("Add", () => { b.ids.add(p.id); cards.set(p.id, card(p, b)); find.value = ""; look4(); settle(); }, { class: "mini", "aria-label": `Add: ${short(p.text, 60)}` }))));
    if (find.value.trim() && !found.length) hits.append(h("li", { class: "fb-small" }, "Nothing like it." + (old.checked ? "" : " It may be archived, or open already.")));
  }
  const b = {
    ids: new Set([host.id]), shut, sure: false, started: true,
    el: h("div", { class: "fb-bench" }, side, h("div", { class: "fb-row" }, more, shut), finder, hits, together),
    order() {
      const open = [...b.ids].map(id => cards.get(id)).filter(Boolean), many = open.length > 1, els = open.map(c => c.el);
      if (els.length !== side.children.length || els.some((el, i) => side.children[i] !== el)) side.replaceChildren(...els);      // left alone if nothing moved, so the cursor stays
      for (const c of open) { c.head.hidden = !many; c.others.hidden = !many || !everyone(c.post()); c.away.hidden = c.post().id === host.id; }
      together.hidden = !many; gather.textContent = `Create and group these ${open.length}`; look4();
    },
    calm() { b.sure = false; shut.textContent = "Close"; },
  };
  const was = cards.get(host.id); if (was) was.move(b); else cards.set(host.id, card(host, b));
  return b;
}

// One post on a bench: its words to change, and what it said before.
function card(p, b) {
  const head = h("p", { class: "fb-small" }), left = h("span", { class: "fb-small", role: "status" }), before = h("details", { class: "fb-before" });
  const words = h("textarea", { rows: 2, "aria-label": `The words of number ${p.n}`, value: p.text, oninput: () => count() });
  const changed = () => tidied(words.value) !== p.text;
  const save = btn("Save", async () => { await c.keep(); await draw(); say(""); left.textContent = "Saved. Everyone sees that you edited it."; }, { class: "mini" });
  const cut = btn("Split off highlighted words", async () => {
    const { selectionStart: from, selectionEnd: to } = words, piece = words.value.slice(from, to), text = tidied(piece);
    if (!text) { left.textContent = "First highlight the words in the box."; return; }
    if (text === tidied(words.value)) { left.textContent = "That's the whole post. Highlight only a part of it."; return; }
    const start = tidied(words.value.slice(0, from) + (/^\s/.test(piece) ? " " : "") + "|").length - 1;      // where the words begin once double spaces are gone
    await c.keep();
    await call({ do: "split", id: p.id, from: start, to: start + text.length }); await draw(); left.textContent = "It's a post of its own now. Both keep the votes.";
  }, { class: "mini" });
  const others = btn("Put the others under this", async () => {
    const ids = [...b.ids]; for (const id of ids) await cards.get(id).keep();
    for (const id of ids) if (id !== p.id) await call({ do: "merge", id, to: p.id });
    for (const [host, x] of benches) if (x === b) benches.delete(host);
    for (const id of ids) cards.delete(id);
    await draw(); reveal(p.n); say("They're under it now, with their votes. Undo is in the log.");
  }, { class: "mini" });
  const away = btn("Take off", () => { if (changed() && !away.dataset.sure) { away.dataset.sure = "1"; away.textContent = "Drop your changes?"; return; } b.ids.delete(p.id); cards.delete(p.id); settle(); }, { class: "mini" });
  const count = () => { left.textContent = changed() ? `${LONGEST - words.value.length} left` : ""; save.hidden = !changed(); delete away.dataset.sure; away.textContent = "Take off"; b.calm(); };
  const c = {
    words, head, others, away, changed, post: () => p, move(to) { b = to; count(); },
    el: h("div", { class: "fb-card" }, head, words, h("div", { class: "fb-row" }, save, cut, others, away, left), before),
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

// ---- searching, sorting and filtering: the same for everyone, and a little more on the desk ----

let writers = new Map();       // on the desk: who wrote something, by a short mark the server gives each of them
const nameOf = (w) => w?.name || `${w?.guest ? "guest" : "account"} ${w?.by.slice(0, 6)}`, byWhom = (p) => (writers.has(p.by) ? nameOf(writers.get(p.by)) : p.guest ? "guest" : "account");
const net = (p) => p.up - p.down, guestNet = (p) => p.guestUp - p.guestDown;
const ORDER = { top: (a, b) => a.at - b.at, newest: (a, b) => b.ts - a.ts, oldest: (a, b) => a.ts - b.ts, all: (a, b) => net(b) + guestNet(b) - net(a) - guestNet(a), accounts: (a, b) => net(b) - net(a), guests: (a, b) => guestNet(b) - guestNet(a) };
const list = h("ul", { class: "fb-posts" }), none = h("p", { class: "fb-small", hidden: true }), all = new Map();       // post -> its line, once it was shown
// A line is only made when it is about to be shown, so a list of thousands opens as fast as a short one.
const lineOf = (p) => { if (!all.get(p)) all.set(p, row(p, DESK)); return all.get(p); };
// A menu in which more than one can be ticked; with many names in it, one that can be searched.
function many(name, search) {
  const on = new Set(), title = h("summary", {}, name), rows = h("div", { class: "fb-choices" }), find = search && h("input", { type: "search", placeholder: search, "aria-label": search, oninput: () => narrow() });
  const narrow = () => { for (const l of rows.children) l.hidden = !!find && !plain(l.textContent).includes(plain(find.value.trim())); };
  const paint = () => { const has = [...rows.querySelectorAll("input")].filter(i => (i.checked = on.has(i.value))); title.textContent = !on.size ? name : has.length === 1 ? has[0].parentElement.textContent : `${name}: ${on.size}`; el.classList.toggle("fb-on", on.size > 0); };
  const el = h("details", { class: "fb-menu", "data-name": name, onkeydown: (e) => { if (e.key === "Escape" && el.open) { el.open = false; title.focus(); } } }, title, h("div", { class: "fb-panel" }, find, rows));
  let filled = "";
  return { el, on, set(values) { on.clear(); for (const v of values) on.add(v); paint(); }, fill(options) {
    if (filled === JSON.stringify(options)) return; filled = JSON.stringify(options);
    for (const v of [...on]) if (!options.some(o => o[0] === v)) on.delete(v);
    rows.replaceChildren(...options.map(([value, text]) => h("label", { class: "fb-check" }, h("input", { type: "checkbox", value, onchange: (e) => { on[e.target.checked ? "add" : "delete"](value); paint(); } }), h("span", {}, text)))); paint(); narrow();
  } };
}
addEventListener("pointerdown", (e) => { for (const m of at.querySelectorAll(".fb-menu[open]")) if (!m.contains(e.target)) m.open = false; });
const picks = { state: many("State"), tag: many("Tag"), who: many("Sent by", "Find a person") };
picks.state.fill([...Object.entries(STATE), ...(DESK ? [["archived", "Archived"]] : [])]); picks.tag.fill(Object.entries(TAG));
const by = {
  days: pick("Sent", { "": "Any time", "1 day": "Last 24 hours", "7 days": "Last 7 days", "30 days": "Last 30 days" }),
  from: pick("From", { "": "Accounts and guests", account: "Accounts only", guest: "Guests only" }), topic: pick("Topic", { "": "Any topic" }),
  sort: pick("Sort by", DESK ? { newest: "Newest first", oldest: "Oldest first", all: "Most votes, all", accounts: "Most account votes", guests: "Most guest votes" } : { ...(SET.votes ? { top: "Most votes" } : {}), newest: "Newest first", oldest: "Oldest first" }),
};
// A button that stays pressed for as long as it counts.
const press = (b, on) => b.setAttribute("aria-pressed", String(on)), pressed = (b) => b?.getAttribute("aria-pressed") === "true";
const mine = btn("Only mine", () => { press(mine, !pressed(mine)); changed(); }, { "aria-pressed": "false" });

// The list itself follows what is typed, together with the filters and the order that are set.
let locked = "", typing;
const seek = h("input", { type: "search", placeholder: DESK ? "Search every post, archived too" : "Search the posts", "aria-label": "Search the posts", autocomplete: "off", oninput: () => { clearTimeout(typing); typing = setTimeout(follow, 150); }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); follow(); } } });
const follow = () => { clearTimeout(typing); if (locked !== seek.value.trim()) { locked = seek.value.trim(); changed(); } };
const search = h("div", { class: "fb-search" }, seek);
const hay = (p) => [p.text, p.reply, p.topic, named(p.tags), STATE[p.state], DESK && byWhom(p), ...p.more.map(m => m.text)].filter(Boolean).join(" ");
// The words that count in what was typed, and whether a word in a post is one of them. The last one may be half typed still.
const askedFor = (text) => { const typed = pieces(text), real = typed.filter(w => !FILLER.has(w)); return real.length ? real : typed; };
const same = (asked, w, last) => w === asked || ((last || asked.length > 2) && w.startsWith(asked)) || alike(w, asked);
// Every post with one of the words, and how close it is: rare words weigh more. Of a longer sentence, two words have to be there.
function hits(text) {
  const asked = askedFor(text), number = NUMBER.exec(text)?.[1], n = asked.length, posts = [...all.keys()].map(p => {
    const { full, has } = once(p, "all", hay(p), (t) => ({ full: plain(t), has: pieces(t) }));
    return { p, hit: asked.map((a, i) => has.some(w => same(a, w, i === n - 1)) || (a.length > 3 && full.includes(a))), here: !!number && [p, ...p.more].some(x => String(x.n) === number) };
  });
  const worth = asked.map((_, i) => Math.log(1 + posts.length / (1 + posts.filter(x => x.hit[i]).length))), found = new Map();
  for (const least of n > 3 ? [2, 1] : [1]) {
    for (const { p, hit, here } of posts) { const many = hit.filter(Boolean).length; if (here || many >= least) found.set(p, { every: here || many === n, score: here ? Infinity : hit.reduce((sum, yes, i) => sum + (yes ? worth[i] : 0), 0) }); }
    if (found.size) break;
  }
  return found;
}
// Marks the words that were found, without touching the text.
function glow() {
  if (!globalThis.CSS?.highlights) return; CSS.highlights.delete("fb-found"); if (!locked) return;
  const asked = askedFor(locked), ranges = [];
  for (const el of list.querySelectorAll(".fb-words")) for (const node of el.childNodes) if (node.nodeType === 3) for (const m of node.data.matchAll(/[\p{L}\p{N}]+/gu)) if (asked.some((a, i) => same(a, plain(m[0]), i === asked.length - 1))) { const r = new Range(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length); ranges.push(r); }
  if (ranges.length) CSS.highlights.set("fb-found", new Highlight(...ranges));
}
// While there is a search, "Best match" is one of the orders, and the one it starts with. After it, the order is what it was.
const best = h("option", { value: "best" }, "Best match"); let sortWas = "";
function matching(on) {
  if (on === !!best.parentNode) return; const is = by.sort.value;
  if (on) { sortWas = is; by.sort.append(best); by.sort.value = "best"; } else { best.remove(); by.sort.value = is === "best" ? sortWas : is; }
}
// The topics in use, with how many posts each has: where the problems pile up.
const known = h("datalist", { id: "fb-topics" });
function topics() {
  const n = new Map(), was = by.topic.value; for (const p of all.keys()) if (p.topic && !p.archived) n.set(p.topic, (n.get(p.topic) || 0) + 1 + p.more.length);
  const sorted = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  by.topic.replaceChildren(h("option", { value: "" }, "Any topic"), ...sorted.map(([t, c]) => h("option", { value: t }, `${t} (${c})`))); by.topic.value = n.has(was) ? was : ""; by.topic.hidden = !n.size;
  known.replaceChildren(...sorted.map(([t]) => h("option", { value: t })));
}
const shownOf = h("span", { class: "fb-count", role: "status" }), meant = h("p", { class: "fb-small fb-meant", role: "status", hidden: true }), undoAll = btn("Clear", () => { clear(); sheetNo = 1; arrange(); }, { class: "mini fb-undo", "aria-label": "Clear the search and all filters" });
const clear = () => { for (const s of Object.values(by)) s.selectedIndex = 0; for (const m of Object.values(picks)) m.set([]); press(mine, false); locked = seek.value = ""; if (news) press(news, false); };
const filtered = () => !!(locked || pressed(mine) || by.days.value || by.from.value || by.topic.value || Object.values(picks).some(m => m.on.size));
// What was set by hand before "this week" was pressed, to go back to when it is pressed again.
let before = null;
const count1 = (n) => n.toLocaleString("en");
const now = () => ({ by: Object.fromEntries(Object.entries(by).map(([k, s]) => [k, s.value])), picks: Object.fromEntries(Object.entries(picks).map(([k, m]) => [k, [...m.on]])), locked });
const news = DESK && SET.start && btn(`${STATE[SET.start]} this week`, () => {
  if (pressed(news)) { const was = before; clear(); locked = seek.value = was.locked; matching(!!locked); for (const [k, v] of Object.entries(was.by)) by[k].value = v; for (const [k, v] of Object.entries(was.picks)) picks[k].set(v); }
  else { before = now(); const sort = by.sort.value; clear(); by.sort.value = sort; picks.state.set([SET.start]); by.days.value = "7 days"; press(news, true); }
  sheetNo = 1; arrange();
}, { "aria-pressed": "false" });
// The list in pages. How many posts are on one is a setting; anyone can take another number for as long as this page is open.
const SIZES = [10, 25, 50, 100]; let per = SET.perPage, sheetNo = 1, order = [];
const leaves = ["over", "under"].map(where => {
  const line = h("div", { class: "fb-pager" }), size = pick("Posts per page", Object.fromEntries(SIZES.map(n => [n, String(n)])), { onchange: () => { const first = (sheetNo - 1) * per; per = Number(size.value); sheetNo = Math.floor(first / per) + 1; arrange(); } });
  return { where, line, size, el: h("nav", { class: "fb-leaves", "aria-label": `Pages of the posts, ${where} them`, hidden: true }, line, h("label", { class: "fb-size" }, size, " posts per page")) };
});
// From the pages under the list, the next page starts at its top.
const turnList = (n, where) => { sheetNo = n; arrange(); if (where === "under") leaves[0].el.scrollIntoView({ block: "start" }); };
const changed = () => { if (news) press(news, false); sheetNo = 1; arrange(); };
const finder = h("div", { class: "fb-find", hidden: true, onchange: (e) => { if (e.target.closest(".fb-filters") && !e.target.matches("[type=search]")) changed(); } }, search,
  h("div", { class: "fb-filters" }, DESK ? [news, picks.state.el, picks.tag.el, picks.who.el, by.from, by.days, by.topic, by.sort] : [mine, picks.state.el, SET.tags.length > 0 && picks.tag.el, by.days, by.sort], h("span", { class: "fb-end" }, undoAll, shownOf)), meant, DESK && known);
// The desk in numbers, in a box over everything else. A site can add its own numbers to it (.fb-stats).
const sums = h("ul", { class: "fb-sums", "aria-label": "The feedback in numbers" }), stats = h("section", { class: "fb-stats", "aria-label": "Statistics", hidden: true }, h("div", {}, h("h3", {}, "Feedback"), sums));
function count(gone) {
  const posts = [...all.keys()], every = posts.flatMap(p => [p, ...p.more]), sum = (f) => every.reduce((n, p) => n + f(p), 0);
  const cell = (n, what) => h("li", {}, h("b", {}, String(n)), " ", what), kept = SET.states.map(s => [every.filter(p => p.state === s.id).length, s.name.toLowerCase(), s.on]).filter(([n, , on]) => n || on);
  sums.replaceChildren(cell(every.length, every.length === 1 ? "post" : "posts"), ...kept.map(([n, name]) => cell(n, name)), cell(posts.filter(p => p.archived).length, "archived"), ...(gone === undefined ? [] : [cell(gone, "deleted")]),
    ...(SET.votes ? [cell("▲ " + sum(p => p.up + p.guestUp), "up"), ...(SET.down ? [cell("▼ " + sum(p => p.down + p.guestDown), "down")] : [])] : []), ...(writers.size ? [cell(writers.size, writers.size === 1 ? "person" : "people")] : []));
}
// Moves and hides lines instead of drawing them again, so nothing half typed is lost.
// When fewer posts make the page shorter, it keeps just enough height for what is on the screen to stay where it is.
function arrange() {
  const y = scrollY; at.style.minHeight = at.offsetHeight + "px"; sift(); at.style.minHeight = "";
  // More than once, because a page that is shorter than the window hides how much is missing.
  for (let i = 0, short; y && i < 3 && (short = Math.ceil(y + innerHeight - document.documentElement.scrollHeight)) > 0; i++) at.style.minHeight = at.offsetHeight + short + "px";
  if (scrollY !== y) scrollTo(0, y);
}
function sift() {
  matching(!!locked);
  const { state, tag, who } = picks, since = by.days.value && Date.now() / 1000 - parseInt(by.days.value) * 86400, found = locked && hits(locked), old = state.on.size ? state.on.has("archived") : !!found;      // a search looks through the archived ones too, unless a state was picked
  const under = (p, f) => f(p) || p.more.some(f);      // what lies under a post counts for who wrote it
  const fits = (p) => (p.archived ? old : !state.on.size || state.on.has(p.state)) && (!tag.on.size || p.tags.some(t => tag.on.has(t))) && (!who.on.size || under(p, x => who.on.has(x.by))) && (!found || found.has(p))
    && (!pressed(mine) || under(p, x => x.mine)) && (!by.topic.value || p.topic === by.topic.value) && p.ts >= since && (!by.from.value || p.guest === (by.from.value === "guest"));
  const closest = (a, b) => { const [x, y] = [found.get(a), found.get(b)]; return !x || !y ? !x - !y : y.every - x.every || (y.score === x.score ? 0 : y.score - x.score); };
  const kept = [...all.keys()].filter(p => fits(p) || benches.has(p.id)).sort(by.sort.value === "best" ? (a, b) => closest(a, b) || b.ts - a.ts : (a, b) => b.pinned - a.pinned || ORDER[by.sort.value](a, b) || b.ts - a.ts), some = filtered(), n = kept.length;
  // A post that is being edited stays, whatever page it belongs to.
  const last = Math.max(1, Math.ceil(n / per)); sheetNo = Math.min(sheetNo, last); order = kept;
  const lines = kept.filter((p, i) => Math.floor(i / per) === sheetNo - 1 || benches.has(p.id)).map(lineOf);
  for (const li of lines) li.classList.remove("fb-away");
  if (lines.length !== list.children.length || lines.some((li, i) => list.children[i] !== li)) list.replaceChildren(...lines);      // left alone if nothing moved, so the cursor stays
  for (const { where, line, size, el } of leaves) { el.hidden = n <= SIZES[0]; size.value = String(per); pageLine(line, sheetNo, last, (to) => turnList(to, where), ["Page before", "Next page"]); }
  const posts = [...all.keys()], total = old ? posts.length : posts.filter(p => !p.archived).length;
  shownOf.textContent = `${some ? count1(n) + " of " : ""}${count1(total)} ${total === 1 ? "post" : "posts"}`; undoAll.hidden = !some;
  // What the search did, in words, and what the filters keep out of it.
  meant.hidden = !found;
  if (found) {
    const here = kept.filter(p => found.has(p)), whole = here.filter(p => found.get(p).every).length, out = [...found.keys()].filter(p => !here.includes(p)).length, one = askedFor(locked).length < 2;
    meant.replaceChildren(!here.length ? "" : one ? `${count1(here.length)} with “${short(locked, 40)}”.` : whole === here.length ? `${count1(whole)} with every word.` : `${whole ? count1(whole) + " with every word, then " : "None with every word. "}${count1(here.length - whole)} with some of them.`,
      ...(out ? [` ${count1(out)} more outside your filters. `, btn("Search without filters", () => { const text = locked; clear(); locked = seek.value = text; by.sort.value = "best"; sheetNo = 1; arrange(); }, { class: "mini fb-undo" })] : []));
    meant.hidden = !meant.textContent;
  }
  glow();
  none.hidden = n > 0; none.textContent = posts.length ? "Nothing fits this search and these filters." : DESK ? "No feedback yet." : "Nothing yet. Yours can be the first.";
}

// An address that ends in #12 opens number 12, whatever the filters say.
function jump() { const n = location.hash && NUMBER.exec(location.hash)?.[1]; if (n) reveal(n); }
function reveal(number) {
  const n = String(number), p = [...all.keys()].find(p => String(p.n) === n || p.more.some(m => String(m.n) === n)); if (!p) return say(`Number ${n} isn't here.`);
  if (!lineOf(p).isConnected) { clear(); if (p.archived) picks.state.set(["archived"]); arrange(); sheetNo = Math.floor(order.indexOf(p) / per) + 1; arrange(); }
  for (const li of all.values()) li?.classList.toggle("fb-here", li === all.get(p));
  if (String(p.n) !== n) all.get(p).querySelector(".fb-under").open = true;
  all.get(p).scrollIntoView({ block: "center" });
}
addEventListener("hashchange", () => { if (location.hash.startsWith("#feedback-hub=")) return location.reload(); if (!turn()) jump(); });

const apart = h("p", { class: "fb-small", hidden: true }, "You can vote without an account. Guests' votes are counted separately.");
const door = h("a", { class: "fb-door", href: deskAt, hidden: true }, "Admin desk");
// On the page for everyone, the admin sees what everyone sees, and their own posts.
const everyones = (list) => list.filter(p => p.mine || !(p.hidden || p.waiting || p.quiet || p.archived)).map(({ hidden, archived, guest, topic, versions, ...p }) => ({ ...p, ...(p.more ? { more: everyones(p.more) } : {}) }));
let first = true;
async function draw(d) {
  d ||= await call();
  if (DESK && !d.admin) { at.replaceChildren(h("p", {}, asked ? "A feedback hub wants to connect to this desk. Log in as whoever runs this site first, then go back to the hub and follow its link again." : "This is the desk of whoever runs this site. Log in as them, then reload.")); return; }
  if (d.moved) { at.replaceChildren(h("p", {}, "The feedback has moved. ", h("a", { href: d.moved }, "Go to the new page"), "."), ...(!DESK ? [] : [h("p", { class: "fb-small" }, "What was here is still here, closed: nobody can write or vote in two places. ", btn("Open it here again", async () => { await call({ do: "moved" }); location.reload(); }, { class: "mini" }), said)])); return; }
  account = d.account; logins = d.logins !== false; tell(); apart.hidden = DESK || account || !logins || !d.posts.length; finder.hidden = false; door.hidden = DESK || !d.admin || !deskAt; log = d.log || []; logCount = d.logged ?? log.length; if (leaf > 1) await turnTo(Math.min(leaf, Math.ceil(logCount / LINES) || 1)); else told();
  intro.textContent = "All feedback is posted publicly, without your name." + (account || !SET.guestsWait ? "" : `${logins ? " You're not logged in, so it" : " It"} shows up once ${maker} checked it.`);
  writers = new Map((d.writers || []).map(w => [w.by, w])); picks.who.el.hidden = !logins || writers.size < 2;
  picks.who.fill([...writers.values()].map(w => [w.by, nameOf(w)]).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true, sensitivity: "base" })));
  if (!logins && DESK) { by.from.hidden = true; for (const o of [...by.sort.options]) if (o.value === "accounts" || o.value === "guests") o.remove(); const o = by.sort.querySelector("[value=all]"); if (o) o.textContent = "Most votes"; }
  if (!SET.votes) for (const o of [...by.sort.options]) if (/^(all|accounts|guests)$/.test(o.value)) o.remove();
  hubs = d.hubs || []; if (d.standard) standard = d.standard; if (d.note) say(d.note);
  // A line that hasn't changed stays as it is, and a new one takes over a half typed answer: drawing again never costs anyone their words.
  const old = new Map([...all].map(([p, li]) => [p.id, [p, li]])), alikes = (p) => JSON.stringify([p.n, p.text, p.tags, p.state, p.reply, p.quiet, p.waiting, p.hidden, p.archived, p.pinned, p.topic, p.edited, p.kept, p.more]);
  all.clear();
  for (const [i, p] of (DESK ? d.posts : everyones(d.posts)).entries()) {
    p.at = i;
    const [was, li] = old.get(p.id) || [], typed = li?.querySelector("[placeholder=Answer]")?.value;
    if (was && alikes(was) === alikes(p)) { all.set(Object.assign(was, p), li); if (li) was.paint?.(); continue; }
    all.set(p, null);
    if (DESK && typed !== undefined && typed !== was.reply) { const fresh = lineOf(p); fresh.querySelector("[placeholder=Answer]").value = typed; fresh.querySelector(".fb-bar [aria-expanded]").click(); }
  }
  topics(); arrange(); if (DESK) { count(d.gone); stats.hidden = false; if (gear) gear.hidden = !panes.hidden; }
  mine.hidden = ![...all.keys()].some(p => p.mine || p.more.some(m => m.mine)) && !pressed(mine);
  for (const [id, c] of cards) { const p = post(id); if (p) c.renew(p); else { cards.delete(id); for (const b of benches.values()) b.ids.delete(id); } }
  settle(); if (first) { first = false; jump(); }
  at.dispatchEvent(new CustomEvent("feedback", { detail: d }));
}

// ---- the settings, on the desk ----

let standard = SET, hubs = [], sheet = null;
const GIT = !!opened?.github;
const panes = h("div", { class: "fb-setting", hidden: true }), copyOf = (x) => JSON.parse(JSON.stringify(x));
const KEYS = ["private", "tags", "states", "start", "longest", "aDay", "wait", "perPage", "votes", "down", "guestsWait", "label", "hint", "send", "thanks"];

// Shows the settings instead of the list, or the list again. The list stays as it was, with anything half typed.
function turn() {
  const on = DESK && !SET.starts && /^#settings/.test(location.hash) && !finder.hidden; if (on && !sheet) panes.replaceChildren(sheet = settingsSheet());
  const was = !panes.hidden; panes.hidden = !on; for (const el of [bar, finder, list, ...leaves.map(l => l.el), logged, none]) el.classList.toggle("fb-off", !!on); if (gear) gear.hidden = !!on || finder.hidden;
  if (on !== was) at.scrollIntoView({ block: "start" });
  return on;
}
function settingsSheet() {
  const draft = copyOf(Object.fromEntries(KEYS.map(k => [k, SET[k]]))), start0 = JSON.stringify(draft), note = h("p", { class: "fb-small", role: "status" }), look = h("div", { class: "fb-look", inert: true });
  const differs = (k) => JSON.stringify(draft[k]) !== JSON.stringify(standard[k]);
  const all = [], paint = () => { for (const f of all) f(); sample(); saveIt.disabled = JSON.stringify(draft) === start0; };
  // "Standard" beside a setting that differs from it.
  const back = (k, then) => { const b = btn("Standard", () => { draft[k] = copyOf(standard[k]); then(); paint(); }, { class: "mini fb-undo", "aria-label": `Back to standard: ${ABOUT[k]}` }); all.push(() => { b.hidden = !differs(k); }); return b; };
  const flip = (k, text, under) => { const i = h("input", { type: "checkbox", role: "switch", class: "fb-switch", checked: draft[k], onchange: () => { draft[k] = i.checked; paint(); } }), set = () => { i.checked = draft[k]; };
    return h("div", {}, h("div", { class: "fb-row" }, h("label", { class: "fb-check" }, i, text), back(k, set)), under && h("p", { class: "fb-small" }, under)); };
  const number = (k, text, low, high) => { const i = h("input", { type: "number", min: low, max: high, value: draft[k], oninput: () => { draft[k] = i.value === "" ? null : Number(i.value); paint(); } });
    return h("div", { class: "fb-row" }, h("label", { class: "fb-field" }, text, i), back(k, () => { i.value = draft[k]; })); };
  const text = (k, label, max) => { const i = h("input", { maxlength: max, value: draft[k], oninput: () => { draft[k] = i.value; paint(); } });
    return h("div", { class: "fb-row" }, h("label", { class: "fb-field fb-wide" }, label, i), back(k, () => { i.value = draft[k]; })); };
  const choice = (k, label, options) => { const s = h("select", { onchange: () => { draft[k] = Number(s.value); paint(); } }, choices(Object.fromEntries(options.map(n => [n, String(n)])))); s.value = String(draft[k]);
    return h("div", { class: "fb-row" }, h("label", { class: "fb-field" }, label, s), back(k, () => { s.value = String(draft[k]); })); };
  // The tags or the statuses: a switch, a name, its place, and a line to add one.
  function lines(k, one) {
    const ul = h("ul", { class: "fb-lines" }), fresh = h("input", { maxlength: 24, placeholder: `A new ${one}`, "aria-label": `Name of a new ${one}`, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); add.click(); } } });
    const add = btn("Add", () => { const name = tidied(fresh.value); if (!name) return fresh.focus(); draft[k].push({ name, on: true, ...(k === "states" ? { finished: false } : {}) }); fresh.value = ""; show(); paint(); fresh.focus(); }, { class: "mini" });
    const start = k === "states" && h("select", { onchange: () => { draft.start = start.value; show(); paint(); } });
    const closes = k === "states" && h("div", { class: "fb-tags" });
    // Drags a line by its dots. The others make way; the line that is held is never taken out, or a phone would lose hold of it.
    function drag(e, li) {
      e.preventDefault(); li.classList.add("fb-held");
      const move = (e) => { for (let up; (up = li.previousElementSibling) && e.clientY < up.getBoundingClientRect().bottom - up.offsetHeight / 2;) li.after(up); for (let down; (down = li.nextElementSibling) && e.clientY > down.getBoundingClientRect().top + down.offsetHeight / 2;) li.before(down); };
      const drop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", drop); removeEventListener("pointercancel", drop); draft[k] = [...ul.children].map(l => l.line); show(); paint(); };
      addEventListener("pointermove", move); addEventListener("pointerup", drop); addEventListener("pointercancel", drop);
    }
    function show(at, way) {
      ul.replaceChildren(...draft[k].map((x, i) => {
        const first = k === "states" && x.id === draft.start, on = h("input", { type: "checkbox", role: "switch", class: "fb-switch", checked: x.on, disabled: first, "aria-label": `Use “${x.name}”`, onchange: () => { x.on = on.checked; show(); paint(); } });
        const step = (by, sign, way) => btn(sign, () => { draft[k].splice(i + by, 0, ...draft[k].splice(i, 1)); show(i + by, way); paint(); }, { class: "mini", disabled: i + by < 0 || i + by >= draft[k].length, "aria-label": `Move “${x.name}” ${way}`, "data-way": way });
        const li = h("li", { class: !x.on && "fb-dim" }, h("span", { class: "fb-grip", title: "Drag to move", "aria-hidden": "true", onpointerdown: (e) => drag(e, li) }, "⠿"), on, h("input", { value: x.name, maxlength: 24, "aria-label": `Name of this ${one}`, oninput: (e) => { x.name = e.target.value; paint(); }, onchange: () => show() }), step(-1, "↑", "up"), step(1, "↓", "down"));
        li.line = x; return li;
      }));
      if (at >= 0) { const b = ul.children[at].querySelector(`[data-way=${way}]`); (b.disabled ? ul.children[at].querySelector("[data-way]:enabled") : b)?.focus(); }
      if (closes) closes.replaceChildren(...draft.states.filter(s => s.on).map(s => h("label", { class: "fb-check" }, h("input", { type: "checkbox", checked: s.finished, onchange: (e) => { s.finished = e.target.checked; paint(); } }), s.name)));
      if (start) { start.replaceChildren(...choices(names(draft.states.filter(s => s.on && s.id)))); start.value = draft.start; }
    }
    show();
    return [ul, h("div", { class: "fb-row" }, h("div", { class: "fb-adding" }, fresh, add), back(k, () => { const own = SET[k].filter(x => !standard[k].some(y => y.id === x.id)); draft[k].push(...own.map(x => ({ ...x, on: false }))); if (start) draft.start = standard.start; show(); })),
      h("p", { class: "fb-small" }, `Off means hidden: posts that have ${one === "tag" ? "such a tag" : "such a status"} keep it, and you can switch it on again.`),
      start && h("label", { class: "fb-field" }, "New posts start as", start),
      closes && h("div", { class: "fb-git" + (GIT ? "" : " fb-idle") }, h("b", {}, "Only for GitHub: which statuses mean finished"), h("p", { class: "fb-small" }, GIT ? "Every post has a copy on GitHub. That copy is closed when the post gets one of these statuses." : "GitHub isn't connected, so this does nothing yet. Once it is, every post gets a copy there, and that copy is closed when the post gets one of these statuses. You can already choose them."), closes)];
  }
  const group = (title, ...kids) => h("details", {}, h("summary", {}, title), h("div", { class: "fb-group" }, kids));
  // How the page for everyone will look, while you change things.
  function sample() {
    const on = (k) => draft[k].filter(x => x.on && x.name.trim()), tags = on("tags"), at = draft.states.find(s => s.id === draft.start) || {};
    look.replaceChildren(h("div", { class: "fb-form" }, h("label", {}, draft.label || standard.label, h("textarea", { placeholder: draft.hint || null, rows: 3 })), h("p", { class: "fb-small" }, `${draft.longest ?? "?"} characters left`),
      tags.length > 0 && h("div", { class: "fb-tags" }, tags.map(t => h("label", { class: "fb-check" }, h("input", { type: "checkbox" }), t.name))), draft.private && h("label", { class: "fb-check" }, h("input", { type: "checkbox", class: "fb-switch" }), "Make feedback private?"),
      h("button", { type: "button", class: "fb-send main" }, draft.send || standard.send), h("p", { class: "fb-small" }, `After sending, the button says: “${draft.thanks || standard.thanks}”`)),
      h("ul", { class: "fb-posts" }, h("li", {}, h("p", { class: "fb-small" }, [tags[0]?.name, at.name].filter(Boolean).join(" · ")), h("p", { class: "fb-words" }, "A post, as an example"),
        draft.votes && h("div", { class: "fb-votes" }, h("button", { type: "button", class: "fb-vote mini" }, "▲ 3"), draft.down && h("button", { type: "button", class: "fb-vote mini" }, "▼ 1")))));
  }
  async function keep(settings) {
    if ([...cards.values()].some(c => c.changed())) return note.replaceChildren("You are still editing a post on the list. Save it or close it first; saving here loads the page again.");
    try { await call({ do: "settings", settings }); } catch (x) { note.textContent = x.message; return; }
    history.replaceState(null, "", "#settings-saved"); location.reload();
  }
  const saveIt = btn("Save", () => keep(draft), { class: "main" });
  const pasted = h("textarea", { rows: 4, "aria-label": "The AI's answer" }), question = h("textarea", { readonly: true, rows: 5, "aria-label": "What to give the AI" });
  all.push(() => { question.value = ask(draft); });
  const copy = btn("Copy", async () => { await navigator.clipboard.writeText(question.value).then(() => { copy.textContent = "Copied"; }, () => { question.select(); copy.textContent = "Selected"; }); setTimeout(() => { copy.textContent = "Copy"; }, 2500); }, { class: "mini" });
  const el = h("div", { class: "fb-sheet" }, h("div", { class: "fb-row" }, h("h2", {}, "Feedback settings"), btn("Back to the list", () => { history.replaceState(null, "", location.pathname + location.search); turn(); })),
    h("div", { class: "fb-sides" }, h("div", { class: "fb-groups" },
      group("What people can do", flip("private", "Send a private post", "Off: the switch is gone. Posts that were sent privately stay private."), flip("votes", "Vote", "Off: votes are hidden, not lost."), flip("down", "Vote down as well"),
        flip("guestsWait", logins ? "Posts from people without an account wait for you" : "Posts wait for you", "Off: they show up for everyone at once.")),
      group("Tags", lines("tags", "tag")), group("Statuses", lines("states", "status")),
      group("The list", choice("perPage", "Posts per page", SIZES), h("p", { class: "fb-small" }, "What everyone starts with, here and on the public page. Under and over the list, each person can choose another number for themselves.")),
      group("Limits", number("longest", "Letters in a post, at most", 50, 2000), number("aDay", "Posts by one person in a day", 1, 100), number("wait", "Seconds between two posts by one person", 0, 3600), h("p", { class: "fb-small" }, "They only count for new posts.")),
      group("Your words", text("label", "Over the box", 60), text("hint", "In the empty box, in gray", 120), text("send", "On the button", 24), text("thanks", "On the button after sending, until they can send again", 60)),
      group("Let an AI do it", h("p", { class: "fb-small" }, "Give this to any AI, with what you want at the end."), question, copy, h("label", {}, "Paste its answer here", pasted), btn("Check and save its answer", async () => {
        const m = /\{[\s\S]*\}/.exec(pasted.value); let wish; try { wish = JSON.parse(m[0]); } catch { note.textContent = "I can't find the settings in that. They are the part in curly brackets."; return; } await keep(wish); }, { class: "mini" })),
      hubs.length > 0 && group(`Connected hub${hubs.length > 1 ? "s" : ""}`, h("p", { class: "fb-small" }, "They can read and change the feedback here, private posts too."), hubs.map(x => h("div", { class: "fb-row" }, h("span", {}, x.hub, " ", h("span", { class: "fb-small" }, "since " + day.format(x.ts * 1000))), btn("Disconnect", async (e) => { await call({ do: "unkey", id: x.id }); e.target.closest(".fb-row").replaceChildren(`${x.hub} is disconnected.`); }, { class: "mini" })))),
      h("div", { class: "fb-row" }, saveIt, note)), h("div", {}, h("p", { class: "fb-small" }, "How visitors see it"), look)));
  if (location.hash === "#settings-saved") { note.textContent = "Saved. Undo is in the log, under the list."; history.replaceState(null, "", "#settings"); }
  paint();
  return el;
}
const ask = (now) => `Change the settings of my feedback page. Answer with only the settings that change, as JSON.
These are all settings, as they are now:
${JSON.stringify(now)}
Rules: private, votes, down, guestsWait: true or false. longest: 50 to 2000. aDay: 1 to 100. wait: seconds, 0 to 3600. perPage, posts on one page of the list: 10, 25, 50 or 100. label: up to 60 letters. hint: up to 120. send, the button: up to 24. thanks, on the button after sending: up to 60.
tags and states are lists, in the order people see them. Send the whole list if you change one. Keep every id as it is. To hide one, set "on" to false; never leave it out. To add one, give only a name of up to 24 letters, without an id. In states, "finished" says whether nothing is left to do; it only closes the copy on GitHub, if GitHub is connected. start is the id of a state that is on.
If I ask for something that isn't a setting, say so instead of guessing.
What I want: `;

// ---- a hub asks to be let in ----

const query = new URLSearchParams(location.hash.slice(1)), asked = DESK && query.get("feedback-hub");
function invite() {
  let from; try { from = new URL(asked).origin; } catch { return; }
  const box = h("section", { class: "fb-invite", "aria-label": "A hub wants to connect" }), done = () => { history.replaceState(null, "", location.pathname + location.search); box.remove(); };
  box.append(h("p", {}, h("b", {}, "Let the hub at ", new URL(from).host, " handle this feedback?")), h("p", { class: "fb-small" }, "It can then do what you can do here: read every post, private ones too, answer, change and delete them, and change these settings. It gets no password, and nothing else of this site. You can take it back under Feedback settings."),
    h("p", { class: "fb-small" }, "Only allow it if you just came from your own hub."), h("div", { class: "fb-row" }, btn("Allow", async () => {
      // The desk's own address may only answer the admin's browser. A hub needs one that answers from outside.
      const hello = (path) => fetch(path, { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, body: '{"do":"hello"}' }).then(r => r.json()).then(d => !!d.module, () => false);
      let open; for (const path of new Set([api, "/api/feedback"])) if (!open && await hello(path)) open = new URL(path, location.href).href;
      if (!open) throw new Error("This site has no address that a hub can reach.");
      await call({ do: "allow", hub: from, hash: query.get("ask") });
      location.href = `${from}/desk/connect/${encodeURIComponent(query.get("project") || "")}?api=${encodeURIComponent(open)}`;
    }, { class: "main" }), btn("No", async () => done())));
  at.prepend(box);
}

// The settings are beside the page's title, with the link to the public page; on a site without such a title, at the top of the desk.
const gear = DESK && !SET.starts && btn("Settings", () => { location.hash = "settings"; }, { class: "fb-door fb-set", "aria-label": "Feedback settings", hidden: true });
const title = document.querySelector(".fb-head"), bar = h("div", { class: "fb-top" }, !title && gear, stats), [pagesOver, pagesUnder] = leaves.map(l => l.el);
if (title && !DESK) title.append(door); if (title && gear) { const link = title.querySelector(".fb-door"), pair = h("span", { class: "fb-doors" }); title.append(pair); if (link) pair.append(link); pair.append(gear); }
at.replaceChildren(...(DESK ? [h("div", { class: "fb-in" }, bar, said, finder, none, pagesOver, list, pagesUnder, logged, panes)] : [...(title ? [] : [door]), form, said, h("section", { class: "fb-in fb-read" }, h("h2", {}, "What people said"), apart, finder, none, pagesOver, list, pagesUnder)]));
tell(); draw(opened).then(() => { turn(); if (asked && !finder.hidden) invite(); }).catch((x) => say(x.message));
