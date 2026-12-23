// The feedback module, page side. It draws itself into <div id="feedback" class="fb">, in the site's own look.
//   data-api    where the server side answers (/api/feedback)
//   data-maker  who reads it, for the sentences that name them
// After each load it sends the site a "feedback" event with everything the server said, for anything extra (public/maker.js here).
const at = document.getElementById("feedback"), { api = "/api/feedback", maker = "the maker" } = at.dataset;
const TAG = { idea: "Idea", problem: "Problem", review: "Review", general: "General" };
const STATE = { unreviewed: "Unreviewed", interested: "Interested", planned: "Planned", doing: "In progress", done: "Done", declined: "Not planned" };
const WHY = {
  too_soon: "One post a minute. Give it a moment, then press Send again.", day_full: "That's ten posts today, the most for one day. Come back tomorrow.",
  slow_down: "That's a lot from here. Try again later.", empty: "Write something first.", own_post: "You can't vote on your own.", not_found: "That one is gone. Reload the page.",
};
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
let busy = false, account = false;          // busy: one thing at a time, so a double tap is never two votes
const run = (fn) => async (e) => { e?.preventDefault(); if (busy) return; busy = true; try { await fn(e); } catch (x) { say(x.message); said.scrollIntoView({ block: "nearest" }); } finally { busy = false; } };
const btn = (label, onclick, props) => h("button", { type: "button", onclick: run(onclick), ...props }, label);
const pick = (label, options, props) => h("select", { "aria-label": label, ...props }, Object.entries(options).map(([value, text]) => h("option", { value }, text)));
const tagBoxes = (on = []) => Object.entries(TAG).map(([value, text]) => h("label", { class: "fb-check" }, h("input", { type: "checkbox", name: "tag", value, checked: on.includes(value) }), text));
const ticked = (el) => [...el.querySelectorAll("[name=tag]:checked")].map(i => i.value);

// ---- writing ----

const box = h("textarea", { name: "text", maxlength: 600, required: true, "aria-describedby": "fb-left" }), left = h("p", { id: "fb-left", class: "fb-small" });
const send = h("button", { class: "fb-send main" }), quiet = h("input", { type: "checkbox", role: "switch", class: "fb-switch", name: "quiet", "aria-describedby": "fb-who" }), who = h("p", { id: "fb-who", class: "fb-small" });
const tell = () => {
  left.textContent = `${box.maxLength - box.value.length} characters left`;
  send.textContent = quiet.checked ? "Send privately" : "Send";
  who.textContent = quiet.checked ? `Only you and ${maker} can read it.` : "Everyone can read it, without your name." + (account ? "" : ` You're not logged in, so it shows up once ${maker} has checked it.`);
};
const form = h("form", { class: "fb-form", method: "post", oninput: tell, onsubmit: run(async () => {
  const hush = quiet.checked, { waiting } = await call({ do: "post", tags: ticked(form), text: box.value, quiet: hush });
  form.reset(); tell(); say(hush ? "Sent, and it stays private." : waiting ? "Thanks. Others see it once it's been checked." : "Thanks. It's on the list below.");
  await draw();
}) },
  h("label", {}, "Your feedback", box), left,
  h("fieldset", { class: "fb-tags" }, h("legend", {}, "Tags ", h("span", { class: "fb-small" }, "Pick all that fit")), tagBoxes()),
  send, h("label", { class: "fb-check" }, quiet, "Make feedback private"), who);

// ---- the list ----

function votes(p) {
  if (p.quiet || p.waiting) return h("span", { class: "fb-small" }, p.quiet ? "Private" : "Not public yet");
  const guests = h("span", { class: "fb-small" }), one = (v, name) => btn("", async () => { Object.assign(p, await call({ do: "vote", id: p.id, v: p.my === v ? 0 : v })); paint(); }, { class: "fb-vote mini", "data-name": name, disabled: p.mine });
  const up = one(1, "Upvote"), down = one(-1, "Downvote");
  function paint() {
    for (const [b, v, sign, n] of [[up, 1, "▲", p.up], [down, -1, "▼", p.down]]) { b.textContent = `${sign} ${n}`; b.setAttribute("aria-pressed", String(p.my === v)); b.setAttribute("aria-label", `${b.dataset.name}, ${n} from accounts`); }
    guests.textContent = p.guestUp || p.guestDown ? `Guests: ▲ ${p.guestUp} ▼ ${p.guestDown}` : "";
  }
  paint();
  return h("span", { class: "fb-votes" }, up, down, guests);
}
function remove(p, item) {
  const b = btn("Delete", async () => { if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to delete"; return; } await call({ do: "drop", id: p.id }); all.delete(p); item().remove(); arrange(); }, { class: "fb-delete link danger" });
  return b;
}
// The admin's tools under each post.
function tools(p, retitle) {
  const state = pick("Where it stands", STATE), tags = h("div", { class: "fb-tags" }, tagBoxes(p.tags));
  const reply = h("input", { "aria-label": "Answer, everyone who sees the post sees it", placeholder: "Answer", maxlength: 600, value: p.reply }), shown = h("input", { type: "checkbox", name: "shown", checked: !p.hidden && !p.waiting });
  state.value = p.state;
  state.addEventListener("change", () => { if (state.value !== "unreviewed") shown.checked = true; });      // where it stands is news for everyone
  // The list isn't drawn again here, or answers half typed under other posts would be lost.
  const save = btn("Save", async () => {
    const now = { state: state.value, tags: ticked(tags), reply: reply.value, hidden: !shown.checked };
    await call({ do: "mark", id: p.id, ...now });
    Object.assign(p, now, { tags: now.tags.length ? now.tags : ["general"], hidden: now.hidden && !p.waiting, waiting: now.hidden && p.waiting }); retitle();
    save.textContent = "Saved"; setTimeout(() => { save.textContent = "Save"; }, 2500);
  });
  return h("div", { class: "fb-tools" }, tags, state, reply, !p.quiet && h("label", { class: "fb-check" }, shown, "Everyone can see it"), save);
}
function row(p, admin) {
  const head = h("p", { class: "fb-small" }), title = () => { head.textContent = [p.tags.map(t => TAG[t]).join(", "), STATE[p.state], day.format(p.ts * 1000), p.mine && "yours", admin && (p.guest ? "guest" : "account"), p.hidden && "hidden"].filter(Boolean).join(" · "); };
  let vote = votes(p);
  title();
  const li = h("li", {}, head, h("p", { class: "fb-words" }, p.text), p.reply && h("p", { class: "fb-words fb-answer" }, h("b", {}, "Answer: "), p.reply),
    h("div", { class: "fb-row" }, vote, (p.mine || admin) && remove(p, () => li)), admin && tools(p, () => { title(); const fresh = votes(p); vote.replaceWith(fresh); vote = fresh; }));
  return li;
}

// ---- the admin's sorting and filtering ----

const net = (p) => p.up - p.down, guestNet = (p) => p.guestUp - p.guestDown;
const ORDER = { newest: (a, b) => b.ts - a.ts, oldest: (a, b) => a.ts - b.ts, all: (a, b) => net(b) + guestNet(b) - net(a) - guestNet(a), accounts: (a, b) => net(b) - net(a), guests: (a, b) => guestNet(b) - guestNet(a) };
const list = h("ul", { class: "fb-posts" }), none = h("p", { class: "fb-small", hidden: true }), all = new Map();       // post -> its line
const by = {
  state: pick("State", { "": "Any state", ...STATE }), days: pick("Sent", { "": "Any time", "1 day": "Last 24 hours", "7 days": "Last 7 days", "30 days": "Last 30 days" }),
  from: pick("From", { "": "Accounts and guests", account: "Accounts only", guest: "Guests only" }), tag: pick("Tag", { "": "Any tag", ...TAG }),
  sort: pick("Sort by", { newest: "Newest first", oldest: "Oldest first", all: "Most votes, all", accounts: "Most account votes", guests: "Most guest votes" }),
};
const shownOf = h("p", { class: "fb-small", role: "status" });
const news = btn("Unreviewed this week", async () => { for (const s of Object.values(by)) s.selectedIndex = 0; by.state.value = "unreviewed"; by.days.value = "7 days"; arrange(); });
const desk = h("div", { class: "fb-desk", hidden: true, onchange: () => arrange() }, h("div", { class: "fb-filters" }, Object.values(by)), h("div", { class: "fb-row" }, news, shownOf));
// Moves and hides lines instead of drawing them again, so nothing half typed is lost.
function arrange() {
  if (!desk.hidden) {
    const since = by.days.value && Date.now() / 1000 - parseInt(by.days.value) * 86400, fits = (p) => (!by.state.value || p.state === by.state.value) && p.ts >= since && (!by.from.value || p.guest === (by.from.value === "guest")) && (!by.tag.value || p.tags.includes(by.tag.value));
    const posts = [...all.keys()].sort((a, b) => ORDER[by.sort.value](a, b) || b.ts - a.ts);
    let n = 0;
    for (const p of posts) { const li = all.get(p); li.hidden = !fits(p); if (!li.hidden) n++; list.append(li); }
    shownOf.textContent = `${n} of ${posts.length}`;
  }
  none.hidden = all.size > 0;
}

const apart = h("p", { class: "fb-small", hidden: true }, "You can vote without an account. Guests' votes are counted separately.");
async function draw() {
  const d = await call();
  account = d.account; tell(); apart.hidden = account || !d.posts.length; desk.hidden = !d.admin;
  all.clear(); for (const p of d.posts) all.set(p, row(p, d.admin));
  list.replaceChildren(...all.values()); none.textContent = "Nothing yet. Yours can be the first."; arrange();
  at.dispatchEvent(new CustomEvent("feedback", { detail: d }));
}

at.replaceChildren(form, said, h("h2", {}, "What people said"), apart, desk, none, list);
tell(); draw().catch((x) => say(x.message));
