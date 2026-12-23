// The feedback page. English only, like the other pages behind the footer.
import { h } from "/dom.js";

const $ = (id) => document.getElementById(id), SENT = $("sent"), LIST = $("posts"), DESK = $("desk"), FORM = $("say");
const TAG = { idea: "Idea", problem: "Problem", review: "Review", general: "General" }, STATE = { open: "Open", planned: "Planned", done: "Done", declined: "Not planned" };
const WHY = { slow_down: "That's a lot from here in one hour. Try again later.", empty: "Write something first.", own_post: "You can't vote on your own.", login: "Voting takes an account, so everyone gets one vote. Log in on the start page, then come back.", not_found: "That one is gone. Reload the page." };
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

async function call(body) {
  let r;
  try { r = await fetch("/api/feedback", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); } catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(WHY[d.error] || "Something went wrong. Try again.");
  return d;
}
const say = (text) => { SENT.textContent = text; };
let busy = false;           // one thing at a time, so a double tap is never two votes
const run = (fn) => async (e) => { e?.preventDefault(); if (busy) return; busy = true; try { await fn(e); } catch (x) { say(x.message); SENT.scrollIntoView({ block: "nearest" }); } finally { busy = false; } };
const btn = (label, onclick, props) => h("button", { type: "button", onclick: run(onclick), ...props }, label);

function votes(p) {
  if (p.quiet) return h("span", { class: "tagged" }, "Private");
  if (p.waiting) return h("span", { class: "tagged" }, "Not public yet");
  const one = (v, sign, label, n) => btn(`${sign} ${n}`, async () => { await call({ do: "vote", id: p.id, v: p.my === v ? 0 : v }); await draw(`${p.id}${v}`); }, { class: "mini", "aria-pressed": String(p.my === v), "aria-label": `${label}, ${n} so far`, "data-key": `${p.id}${v}`, disabled: p.mine });
  return h("span", { class: "row tight" }, one(1, "▲", "Upvote", p.up), one(-1, "▼", "Downvote", p.down));
}
function remove(p) {
  const b = btn("Delete", async () => { if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to delete"; return; } await call({ do: "drop", id: p.id }); await draw(); }, { class: "link danger" });
  return b;
}
// The maker's tools under each post.
function tools(p) {
  const state = h("select", { "aria-label": "Where it stands" }, Object.entries(STATE).map(([v, t]) => h("option", { value: v, selected: p.state === v }, t)));
  const tags = Object.entries(TAG).map(([v, t]) => h("label", { class: "check" }, h("input", { type: "checkbox", value: v, checked: p.tags.includes(v) }), t));
  const reply = h("input", { "aria-label": "Answer, everyone sees it", placeholder: "Answer", maxlength: 600, value: p.reply }), shown = h("input", { type: "checkbox", checked: !p.hidden && !p.waiting });
  state.addEventListener("change", () => { if (state.value !== "open") shown.checked = true; });      // where it stands is news for everyone
  // The list isn't drawn again here, or answers half typed under other posts would be lost.
  const save = btn("Save", async () => { await call({ do: "mark", id: p.id, state: state.value, tags: tags.map(l => l.firstChild).filter(i => i.checked).map(i => i.value), reply: reply.value, hidden: !shown.checked }); save.textContent = "Saved"; setTimeout(() => { save.textContent = "Save"; }, 2500); });
  return h("div", { class: "stack" }, h("div", { class: "kinds" }, tags), state, reply, !p.quiet && h("label", { class: "check" }, shown, "Everyone can see it"), save);
}

async function draw(focus) {
  const d = await call();
  LIST.replaceChildren(...d.posts.map(p => h("li", {},
    h("p", { class: "small muted" }, [p.tags.map(t => TAG[t]).join(", "), STATE[p.state], day.format(p.ts * 1000), p.mine && "yours", p.hidden && "hidden"].filter(Boolean).join(" · ")),
    h("p", { class: "words" }, p.text),
    p.reply && h("p", { class: "words answer" }, h("b", {}, "Answer: "), p.reply),
    h("div", { class: "row" }, votes(p), (p.mine || d.owner) && remove(p)),
    d.owner && tools(p))));
  $("none").hidden = d.posts.length > 0; $("guest").hidden = d.votes;
  if (d.owner) {
    DESK.hidden = false;
    $("numbers").replaceChildren(h("tr", {}, ["Last", "New people", "Came back", "Wheels opened"].map(t => h("th", { scope: "col" }, t))), ...d.people.map(n => h("tr", {}, h("th", { scope: "row" }, `${n.days} days`), [n.fresh, n.back, n.wheels].map(x => h("td", {}, String(x))))));
  }
  if (focus) LIST.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
}

const box = FORM.elements.text, left = $("left"), count = () => { left.textContent = `${box.maxLength - box.value.length} characters left`; };
box.addEventListener("input", count); count();
FORM.addEventListener("submit", run(async () => {
  const quiet = FORM.elements.quiet.checked;
  const { waiting } = await call({ do: "post", tags: [...FORM.querySelectorAll("[name=tag]:checked")].map(i => i.value), text: box.value, quiet });
  FORM.reset(); count(); say(quiet ? "Sent, and it stays private." : waiting ? "Thanks. Others see it once it's been checked." : "Thanks. It's on the list below.");
  await draw();
}));
draw().catch((x) => say(x.message));
