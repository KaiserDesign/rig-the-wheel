// The page. No framework, no build step. Text people type is only ever placed as text, never as HTML.
// The text pages (About, FAQ, Feedback …) load it too, for the line at the top and the account behind it; their own words stay as they are.

import { h } from "/dom.js";
import { readLink } from "/links.js";
import { threeColours } from "/colours.js";
import { fitName } from "/fit.js";
import { LANGS, ON, T, chooseLang, hear, lang, listOf, loadWords, plural, tr } from "/words.js";
import { flag } from "/flags.js";
import { fileName, toSheet, toText } from "/export.js";

await loadWords();       // first, so everything below is written in the right language

const $ = (id) => document.getElementById(id);
const page = document.body.classList.contains("page");      // one of the text pages
const NAME = "Rig the Wheel";    // the working name, in one place
// An item's colour, set in style.css: k for the dark look, p for the light one (only while it's on the wheel).
const tone = (i, three) => "k" + Math.max(0, i) % 12 + (three === undefined ? "" : " p" + three);
const DEVICE_WARNING = T("Without an account, your saved lists hang on this one browser. Clearing its data, a private window, a new phone or an automatic clean-up can lose them for good. An account keeps them, and you can make one later without losing anything.");

let me = { kind: "none", name: "", login: null };
let lists = [], recent = [], spunBefore = [], start = null;     // spunBefore: an account's wheels of the last year; start: the settings my new wheels begin with
let room = null;          // the room we are in: { code, ws, s, ui, ... }

// ---- small helpers ----

const S = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};
const btn = (label, onclick, props = {}) => h("button", { type: "button", onclick, ...props }, label);
const remembered = () => me.kind === "device" || me.kind === "account";

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  if ($("toast").showPopover) { $("toast").hidePopover(); $("toast").showPopover(); }     // in front of an open dialog too
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").textContent = ""; $("toast").hidePopover?.(); }, 4500);
}

const ERRORS = {
  slow_down: T("Too many tries from here. Wait a while and try again."),
  taken: T("That username is taken."),
  bad_login: T("Usernames are 3 to 24 letters, numbers, dots, dashes or underscores, starting with a letter or number."),
  wrong: T("That doesn't match. Check both fields and try again."),
  too_many_lists: T("That would be more than 100 saved lists. Delete some first."),
  empty: T("Add at least one item first."),
  no_room: T("There's no wheel at that link. It may have expired: wheels are cleared 30 days after their last use."),
  still_here: T("That person is on this wheel right now. If it's you, close it on the other device, or wait two minutes, then try again."),
  log_in_first: T("That place belongs to an account. Log in to get it back."),
  too_many_pics: T("This wheel has all the pictures it can hold (100)."),
  not_a_picture: T("That file can't be read as a picture. Try a JPG or PNG."),
  too_big: T("That picture is too big."),
  nobody: T("Nobody has that username. Check the spelling: it has to match exactly."),
  thats_you: T("That's you."),
  request_gone: T("That request is gone."),
  no_friend_link: T("That friend link doesn't work any more. Ask for a new one."),
  too_many_friends: T("One of you has 200 friends, which is the most there can be."),
  too_many_asks: T("You have 50 requests waiting. Cancel some first."),
  wrong_password: T("That password isn't right."),
  no_group_name: T("Give the group a name."),
  empty_group: T("Pick at least one friend."),
  big_group: T("A group can have 49 people, and you."),
  too_many_groups: T("You have 30 groups, which is the most there can be."),
  offline: T("Can't reach the server. Check your connection and try again."),
};
async function call(path, body) {
  let r;
  try {
    r = await fetch("/api/" + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error(ERRORS.offline); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(ERRORS[d.error] || T("Something went wrong. Try again.")), { code: d.error });
  return d;
}
const attempt = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

async function refresh() {
  me = await call("me");
  const home = !page && !location.pathname.startsWith("/r/");
  [lists, recent, spunBefore] = await Promise.all([remembered() ? call("lists").then(d => d.lists) : [], home && me.kind !== "none" ? call("rooms").then(d => d.rooms) : [], home && me.kind === "account" ? call("past").then(d => d.past) : [], loadFolk(), loadStart()]);
}

// ---- dialogs ----

let dialogDraw = null;    // set while a dialog should follow the room's changes
function openDialog(title, ...body) {
  dialogDraw = null;
  const d = $("dialog");
  typed = false; stays = false;
  d.replaceChildren(h("div", { class: "stack" },
    h("div", { class: "row tight" }, h("h2", { class: "grow", id: "dialog-title" }, title), btn(T("Close"), closeDialog, { class: "shut" })),
    ...body));
  d.setAttribute("aria-labelledby", "dialog-title");
  if (!d.open) d.showModal();
}
function closeDialog() { $("dialog").close(); }
// Clicking beside a dialog closes it too. The press has to start there as well, or selecting text and letting go outside would close it.
// Two exceptions: a longer text somebody is writing takes a second click, and the recovery code, shown only once, waits for a button.
let typed = false, stays = false, pressed = false;
const beside = (e) => { const d = $("dialog"), b = d.getBoundingClientRect(); return e.target === d && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom); };
$("dialog").addEventListener("input", (e) => { if (e.target.matches("textarea")) typed = !!e.target.value.trim(); });
$("dialog").addEventListener("pointerdown", (e) => { pressed = beside(e); });
$("dialog").addEventListener("click", (e) => {
  if (!pressed || !beside(e)) return;
  if (!typed && !stays) return closeDialog();
  if (typed) { typed = false; $("dialog").querySelector(".shut").textContent = T("Close without saving"); }
  $("dialog").scrollTop = 0; $("dialog").classList.remove("wait"); requestAnimationFrame(() => $("dialog").classList.add("wait"));
});
$("dialog").addEventListener("close", () => {
  if ($("dialog").open) return;     // the event can arrive late, after the next dialog has already opened
  dialogDraw = null; $("dialog").replaceChildren(); });

// A form that shows its own error line and blocks double sends.
function form(fields, label, submit, ...after) {
  const err = h("p", { class: "error small", role: "alert" }), send = h("button", { class: "main" }, label);
  return h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    err.textContent = ""; send.disabled = true;
    try { await submit(e.target.elements); } catch (x) { err.textContent = x.message; } finally { send.disabled = false; }
  } }, ...fields, err, send, ...after);
}
// A box that shows how many characters are left, in its corner. Quiet until the last ten; a screen reader hears it then.
function counted(box) {
  const left = h("span", { class: "chars", "aria-hidden": "true" }), said = h("span", { class: "unseen", role: "status" });
  const count = () => { const n = box.maxLength - box.value.length; left.textContent = n; left.classList.toggle("few", n <= 10); said.textContent = n === 10 || n <= 0 ? plural(Math.max(0, n), "character left", "characters left") : ""; };
  box.addEventListener("input", count); count();
  return Object.assign(h("span", { class: "counted" }, box, left, said), { count });
}
const field = (label, props) => h("label", {}, label, h(props.rows ? "textarea" : "input", props));

// ---- who you are ----

// The password is stretched here and only the result is sent, so the server never sees what was typed.
async function stretch(login, password) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: enc.encode("sway:v1:" + login.trim().toLowerCase()) }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const newPassword = (p) => { if (p.length < 10) throw new Error(T("Use at least 10 characters. A few random words works well.")); return p; };

function askName(then) {
  openDialog(T("What should people call you?"), form(
    [field(T("Your name"), { name: "name", maxlength: 24, required: true, autocomplete: "nickname", value: me.name })], T("Continue"),
    async (f) => { me = await call("name", { name: f.name.value }); closeDialog(); drawTop(); await then(); }));
}
const withName = (then) => (me.name ? then() : askName(then));

function askRemember(then) {
  openDialog(T("Remember this device?"),
    h("p", {}, T("Saved lists need somewhere to belong. Pick one:")),
    h("div", { class: "warn" }, DEVICE_WARNING),
    btn(T("Create an account"), () => accountDialog("signup", then), { class: "main" }),
    btn(T("Remember this device only"), attempt(async () => { me = await call("remember", {}); closeDialog(); drawTop(); await then?.(); })),
    h("p", { class: "small muted" }, T("Remembering the device sets one cookie that keeps you recognised here. It isn't used for ads or tracking.")));
}

function showRecovery(code, then) {
  openDialog(T("Save your recovery code"),
    h("p", {}, T("We never ask for an email, so this code is the only way back in if you forget your password. It is shown once.")),
    h("p", { class: "warn" }, T("If you lose this code and forget your password, your account is gone for good, with your saved lists, friends, groups and past wheels. Nobody can get it back, not even the person who runs this site.")),
    h("div", { class: "code", translate: "no" }, code),
    btn(T("Copy the code"), () => copy(code, T("Recovery code copied."))),
    h("p", { class: "small muted" }, T("To use it: Log in, then \"Use your recovery code\". You pick a new password there and get a new code. It doesn't work in the password box.")),
    btn(T("I've saved it"), async () => { closeDialog(); await then?.(); }, { class: "main" }));
  stays = true;
}

// A name, as close as a username can get to it.
const asUsername = (name) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, "_").replace(/[^a-z0-9_.-]/g, "").replace(/^[_.-]+/, "").slice(0, 24);
function accountDialog(mode, then, name = me.name) {
  const other = (to) => () => accountDialog(to, then, $("dialog").querySelector("[name=login]").value);
  const user = (v = asUsername(name)) => field(T("Username"), { name: "login", required: true, maxlength: 24, autocomplete: "username", autocapitalize: "none", spellcheck: "false", value: v });
  const pass = (auto, label = T("Password")) => field(label, { name: "password", type: "password", required: true, autocomplete: auto });
  const landed = async (d) => {
    me = d;
    await refresh();
    if (room) {                          // carry on in the same place, now as the account
      const { code, s } = room;
      leaveSocket();
      if (s) await call("return", { code, key: s.way }).catch(() => {});
      drawTop(); enterRoom(code);
    } else await route();
    const came = [d.moved && plural(d.moved, "saved list"), d.wheels && plural(d.wheels, "recent wheel")].filter(Boolean);
    const next = async () => { if (page) return location.reload(); if (came.length) toast(T`Now in your account: ${listOf(came)} from this device.`); await then?.(); };
    if (d.recovery) showRecovery(d.recovery, next); else { closeDialog(); await next(); }
  };
  if (mode === "signup") openDialog(T("Create an account"), form(
    [h("p", { class: "muted" }, (me.kind === "none" ? "" : T("Your saved lists, recent wheels and your place in them come with you. ")) + T("No email needed.")), user(), pass("new-password", T("Password (10 characters or more)"))], T("Create account"),
    async (f) => landed(await call("signup", { login: f.login.value.trim(), key: await stretch(f.login.value, newPassword(f.password.value)) })),
    btn(T("I already have an account"), other("login"), { class: "link" })));
  if (mode === "login") openDialog(T("Log in"), form(
    [me.kind !== "none" ? h("p", { class: "muted" }, T("This device's saved lists, recent wheels and your place in them move into your account.")) : null, user(), pass("current-password")].filter(Boolean), T("Log in"),
    async (f) => landed(await call("login", { login: f.login.value.trim(), key: await stretch(f.login.value, f.password.value) })),
    h("p", { class: "small muted" }, T("Your username isn't always the name people see. Forgot your password? Your recovery code sets a new one.")),
    h("div", { class: "row" }, btn(T("Create an account"), other("signup"), { class: "link" }), btn(T("Use your recovery code"), other("reset"), { class: "link" }))));
  if (mode === "reset") openDialog(T("Use your recovery code"), form(
    [user(), field(T("Recovery code"), { name: "code", required: true, autocomplete: "off", autocapitalize: "none" }), pass("new-password", T("New password (10 characters or more)"))], T("Set new password"),
    async (f) => landed(await call("reset", { login: f.login.value.trim(), code: f.code.value, key: await stretch(f.login.value, newPassword(f.password.value)) })),
    h("p", { class: "small muted" }, T("This logs out every other device and gives you a new recovery code."))));
}

function meDialog() {
  const forget = btn(me.kind === "account" ? T("Delete my account and saved lists") : me.kind === "device" ? T("Forget this device and its saved lists") : T("Forget me on this device"), attempt(async () => {
    if (!forget.dataset.sure) { forget.dataset.sure = "1"; forget.textContent = remembered() ? T`Tap again to delete ${plural(lists.length, "saved list")} for good` : T("Tap again to be forgotten"); return; }
    me = await call("forget", {}); await refresh(); closeDialog(); goHome();
  }), { class: "danger" });
  // A name typed here but not saved yet still counts.
  const account = (mode) => attempt(async () => {
    const typed = $("dialog").querySelector("[name=name]").value.trim();
    if (mode === "signup" && typed && typed !== me.name) { me = await call("name", { name: typed }); send({ t: "name", name: me.name }); drawTop(); }
    accountDialog(mode, undefined, typed);
  });
  openDialog(me.kind === "account" ? T("Your account") : T("You"),
    me.kind === "account" && h("p", {}, T("Username: "), h("b", { translate: "no" }, me.login), h("span", { class: "small muted under" }, T("This is what you log in with. It stays the same when you change your name below.")), h("span", { class: "row" }, btn(T("Change username"), renameDialog, { class: "link" }), btn(T("New recovery code"), recodeDialog, { class: "link" }))),
    me.kind !== "none" && h("div", { class: "row" }, me.kind === "account" && btn(T("Friends"), attempt(friendsDialog)), btn(T("Wheel default settings"), attempt(startDialog))),
    form([field(T("Name shown to others"), { name: "name", maxlength: 24, required: true, value: me.name })], T("Save name"), async (f) => {
      me = await call("name", { name: f.name.value });
      send({ t: "name", name: me.name }); drawTop(); closeDialog(); toast(me.login ? T`Name saved. You still log in as ${me.login}.` : T("Name saved."));
    }),
    me.kind !== "account" && h("div", { class: "stack" },
      h("div", { class: "warn" }, me.kind === "device" ? DEVICE_WARNING : T("Your recent wheels and your place in them are kept in this browser for 30 days. To save a list for longer, make an account or let us remember this device.")),
      btn(T("Create an account"), account("signup"), { class: "main" }),
      btn(T("Log in"), account("login")),
      me.kind !== "device" && btn(T("Remember this device"), () => askRemember(async () => { await refresh(); draw(); }))),
    me.kind === "account" && btn(T("Log out"), attempt(async () => { me = await call("logout", {}); await refresh(); closeDialog(); goHome(); })),
    me.kind !== "none" && forget);
}

// ---- saved lists: a name and its items, to use again ("lists" in the code and the database) ----

const toLines = (items) => items.map(i => i.text).join("\n");
const fromLines = (text, before = []) => text.split("\n").map(t => t.trim()).filter(Boolean).map(t => ({ ...before.find(b => b.text === t), text: t }));   // descriptions, links, pictures and odds stay with their line

function saveListDialog(items, name = "", id, from) {      // from: the wheel it is saved from, so its winner is remembered with it
  const pics = items.filter(i => i.img).length;
  const open = () => openDialog(id ? T("Edit saved list") : T("Save list"), form(
    [field(T("Name"), { name: "title", maxlength: 60, required: true, value: name, placeholder: T("Friday dinners") }), field(T("Items, one per line"), { name: "items", rows: 8, required: true, value: toLines(items) })], T("Save"),
    async (f) => {
      const { lost } = await call("list", { id, name: f.title.value, items: fromLines(f.items.value, items), room: from });
      lists = (await call("lists")).lists; closeDialog(); toast(lost ? T`List saved, without ${plural(lost, "picture")}.` : T("List saved. It's on your start page.")); if (!room) draw();
    },
    !lists.length && h("p", { class: "small muted" }, T("Save the items once and spin them again any time, leaving out whatever you don't feel like.")),
    items.some(i => i.about || i.link || i.img) && h("p", { class: "small muted" }, T("Descriptions, links and pictures stay with an item as long as you don't rename it here.")),
    me.kind === "device" && (pics
      ? h("div", { class: "warn" }, plural(pics, "picture won't be saved: only an account can keep pictures.", "pictures won't be saved: only an account can keep pictures."), " ", btn(T("Create an account"), () => accountDialog("signup", open), { class: "link" }))
      : h("p", { class: "small muted" }, T("Saved to this device only. An account keeps it safe.")))));
  remembered() ? open() : askRemember(open);
}

// Saved lists out of here: plain lines to paste anywhere, or a file any spreadsheet opens.
function exportDialog() {
  const file = (name, some) => {
    const url = URL.createObjectURL(new Blob([toSheet(some, [T("List"), T("Item"), T("Description"), T("Link"), T("Odds")])], { type: "text/csv;charset=utf-8" }));
    const a = h("a", { href: url, download: fileName(name) });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(T("File saved. Any spreadsheet can open it."));
  };
  openDialog(T("Export saved lists"),
    h("p", { class: "muted" }, T("Copy gives you the items, one per line, which you can paste onto any wheel. The file also has descriptions, links and odds. Pictures aren't included.")),
    h("ul", { class: "entries" }, lists.map(l => h("li", {}, h("span", { class: "text" }, h("b", {}, l.name), h("span", { class: "small muted" }, plural(l.items.length, "item"))),
      btn(T("Copy"), () => copy(toText(l), T("Copied, one per line.")), { "aria-label": T`Copy ${l.name}` }), btn(T("File"), () => file(l.name, [l]), { "aria-label": T`Save ${l.name} as a file` })))),
    lists.length > 1 && btn(T("All of them in one file"), () => file(T("My lists"), lists), { class: "main" }));
}

// Items from another wheel go onto this one, their pictures too.
async function putOn(items) {
  const ids = items.map(i => i.img).filter(Boolean), { map } = ids.length ? await call("bring", { code: room.code, ids }) : { map: {} };
  for (let i = 0; i < items.length; i += 20) send({ t: "add", items: items.slice(i, i + 20).map(it => ({ ...it, img: map[it.img] })) });
}
// Tabs: one row of names, and the part of the one that is chosen. `all`: [name, part, what to do when it is shown].
function tabbed(label, all) {
  const show = (i, focus) => { heads.forEach((b, k) => { b.setAttribute("aria-selected", String(k === i)); b.tabIndex = k === i ? 0 : -1; all[k][1].hidden = k !== i; }); all[i][2]?.(); if (focus) heads[i].focus(); };
  const heads = all.map(([name], i) => h("button", { type: "button", role: "tab", onclick: () => show(i), onkeydown: (e) => { const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); show((i + by + all.length) % all.length, true); } } }, name));
  for (const [name, part] of all) { part.setAttribute("role", "tabpanel"); part.setAttribute("aria-label", name); }
  const el = h("div", { class: "tabbed" }, h("div", { class: "tabs", role: "tablist", "aria-label": label }, heads), all.map(x => x[1]));
  show(0);
  return el;
}
// Three ways to add: one with everything about it, a pasted list, or the items of another wheel.
function adder(r) {
  const paste = h("div", {}, form([field(T("One item per line"), { name: "items", rows: 6, required: true, placeholder: T("Tacos\nPizza\nThat place with the good bread") })], T("Add them"), async (f) => {
    if (room?.ws?.readyState !== 1) throw new Error(T("Reconnecting. Try again in a moment."));
    send({ t: "add", items: fromLines(f.items.value).slice(0, 60) }); f.items.value = "";
  }));
  const other = h("div", { class: "stack" });
  const choose = attempt(async () => {
    const recents = (await call("rooms")).rooms.filter(x => x.room !== r.code && x.options > 0).slice(0, 5);
    const group = (title, all) => all.length > 0 && h("div", { class: "stack few" }, h("h3", {}, title), h("div", { class: "row" }, all));
    other.replaceChildren(...[
      group(T("Your saved lists"), lists.map(l => btn(`${l.name} (${l.items.length})`, () => tick(l)))),
      group(lists.length ? T("Or from a recent wheel") : T("From a recent wheel"), recents.map(x => btn(`${x.title} (${x.options})`, attempt(async () => tick(await call(`room/${x.room}/options`)))))),
      !lists.length && !recents.length && h("p", { class: "muted" }, T("Nothing yet. Lists you save, and wheels from the last 30 days, show up here."))].filter(Boolean));
  });
  const tick = (list) => {
    const boxes = list.items.map(it => ({ it, box: h("input", { type: "checkbox", checked: true }) })), all = (on) => () => boxes.forEach(b => { b.box.checked = on; });
    other.replaceChildren(h("div", { class: "row tight" }, h("h3", { class: "grow" }, list.name), btn(T("Pick another"), choose, { class: "link" })),
      h("p", { class: "muted small" }, T("Untick anything you don't want this time. The other wheel stays as it is.")),
      h("div", { class: "ticks" }, boxes.map(b => h("label", { class: "check" }, b.box, b.it.img && h("img", { class: "tiny", src: "/api/pic/" + b.it.img, alt: "" }), b.it.text))),
      h("div", { class: "row" }, btn(T("Add to the wheel"), attempt(async () => {
        const items = boxes.filter(b => b.box.checked).map(b => b.it);
        if (!items.length) return toast(T("Tick at least one."));
        await putOn(items); await choose();
      }), { class: "main" }), btn(T("Tick all"), all(true)), btn(T("Untick all"), all(false))));
  };
  return tabbed(T("Ways to add items"), [[T("Single"), h("div", {}, composer(T("Add"), (it) => send({ t: "add", items: [it] })))], [T("Paste several"), paste], [T("From a list"), other, choose]]);
}

// ---- friends: accounts only ----

const NOBODY = { friends: [], asks: [], sent: [], invites: [], groups: [] };
let folk = NOBODY;
const loadFolk = async () => { folk = me.kind === "account" ? await call("friends") : NOBODY; };
const loadStart = async () => { start = me.kind === "none" ? null : (await call("prefs")).start; };
const waitingFor = () => folk.asks.length + folk.invites.length;
const person = (p, more) => h("span", { class: "text" }, h("b", {}, p.name), (p.login || more) && h("span", { class: "small muted", translate: p.login && "no" }, p.login || more));
// Requests and invitations, answered on the spot. `after` redraws whatever they were shown in.
function waitingLines(after) {
  const answer = (path, body, said) => attempt(async () => { await call(path, body); await loadFolk(); drawTop(); after(); if (said) toast(said); });
  return [...folk.invites.map(i => h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, i.title), h("span", { class: "small" }, T`${i.by} invited you to this wheel`)),
    h("span", { class: "row tight" }, btn(T("Open"), () => { if ($("dialog").open) closeDialog(); visit("/r/" + i.room); }, { class: "main", "aria-label": T`Open ${i.title}` }), btn(T("No thanks"), answer("friend", { do: "uninvite", room: i.room }), { "aria-label": T`Say no to ${i.title}` })))),
  ...folk.asks.map(p => h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, T`${p.name} wants to be friends`), h("span", { class: "small", translate: "no" }, p.login)),
    h("span", { class: "row tight" }, btn(T("Accept"), answer("friend", { do: "accept", id: p.id }, T`You and ${p.name} are friends now.`), { class: "main", "aria-label": T`Accept ${p.name}` }), btn(T("Decline"), answer("friend", { do: "decline", id: p.id }), { "aria-label": T`Decline ${p.name}` }))))];
}
const drawWaiting = () => { const box = $("waiting"); if (box) { box.replaceChildren(...waitingLines(drawHome)); box.hidden = !box.children.length; } };
// New requests and invitations show up while the page is open, without redrawing anything being typed in.
async function lookAgain() {
  if (document.hidden || me.kind !== "account") return;
  const was = JSON.stringify([folk.asks, folk.invites]);
  try { await loadFolk(); } catch { return; }
  if (JSON.stringify([folk.asks, folk.invites]) !== was) { drawTop(); drawWaiting(); }
}
setInterval(lookAgain, 45000);

const friendUrl = (code) => `${location.origin}/f/${code}`;
const sendFriendLink = (code) => handOver(NAME, T`${me.name} wants to be friends on ${NAME}`, friendUrl(code), T("Friend link copied. Send it to someone."));
const askThem = async (p) => { const { state } = await call("friend", { do: "ask", id: p.id }); await loadFolk(); drawTop(); toast(state === "friends" ? T`You and ${p.name} are friends now.` : T`Asked. ${p.name} can accept or decline.`); return state; };

async function friendsDialog() {
  if (me.kind !== "account") return openDialog(T("Friends"), h("p", {}, T("With an account you can add friends, and invite them to a wheel without sending a link.")), btn(T("Create an account"), () => accountDialog("signup", friendsDialog), { class: "main" }), btn(T("Log in"), () => accountDialog("login", friendsDialog)));
  let code, met;
  [{ code }, { met }] = await Promise.all([call("friend", { do: "link" }), call("met"), loadFolk()]);
  drawTop();
  const box = h("div", { class: "stack" }), found = h("div", { "aria-live": "polite" });
  const again = async () => { ({ met } = await call("met")); draw(); if (!room) drawHome(); };
  const add = (p) => btn(T("Add"), attempt(async () => { await askThem(p); found.replaceChildren(); await again(); }), { class: "main", "aria-label": T`Add ${p.name}` });
  const list = (title, people, line) => people.length > 0 && h("div", {}, h("h3", {}, title), h("ul", { class: "entries" }, people.map(p => h("li", {}, ...line(p)))));
  const drop = (p) => { const b = btn(T("Remove"), attempt(async () => {
    if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = T("Sure?"); return; }
    await call("friend", { do: "drop", id: p.id }); await loadFolk(); await again();
  }), { "aria-label": T`Remove ${p.name}` }); return b; };
  const search = form([field(T("Their username"), { name: "who", required: true, maxlength: 24, autocomplete: "off", autocapitalize: "none", spellcheck: "false" })], T("Find"), async (f) => {
    found.replaceChildren();
    const p = await call("friend", { do: "find", login: f.who.value });
    found.replaceChildren(h("ul", { class: "entries" }, h("li", {}, person(p), p.state === "none" || p.state === "asking" ? add(p) : h("span", { class: "tagged" }, { you: T("That's you"), friends: T("Already friends"), asked: T("Asked already") }[p.state]))));
  });
  function draw() {
    box.replaceChildren(...[
      !folk.friends.length && h("p", { class: "muted" }, T("Add friends once, then invite them to any wheel without sending a link.")),
      ...waitingLines(again),
      h("div", { class: "stack" }, h("h3", {}, T("Send your friend link")), h("p", { class: "small muted" }, T("Whoever opens it can accept or decline. It works for anyone who has it.")),
        h("div", { class: "row" }, btn(T("Copy my friend link"), () => sendFriendLink(code), { class: "main" }), btn(T("Make a new link"), attempt(async () => { ({ code } = await call("friend", { do: "newlink" })); toast(T("Your old friend link no longer works.")); }), { class: "link" }))),
      list(T("People you've spun with"), met, p => [person(p, p.times > 1 ? T`${p.title}, and ${plural(p.times - 1, "wheel")} before` : p.title), add(p)]),
      list(T("Waiting for an answer"), folk.sent, p => [person(p), btn(T("Cancel"), attempt(async () => { await call("friend", { do: "cancel", id: p.id }); await loadFolk(); await again(); }), { "aria-label": T`Cancel ${p.name}` })]),
      list(T("Your friends"), folk.friends, p => [person(p), drop(p)])].filter(Boolean));
  }
  draw();
  openDialog(T("Friends"), search, found, box);
}

// ---- groups: they start a wheel with people, without a link ----

const nameOf = (id) => folk.friends.find(p => p.id === id)?.name;
function groupDialog(g) {
  if (!folk.friends.length) return attempt(friendsDialog)();
  const boxes = folk.friends.map(p => ({ p, box: h("input", { type: "checkbox", checked: !!g?.ids.includes(p.id) }) }));
  const gone = g && btn(T("Delete this group"), attempt(async () => {
    if (!gone.dataset.sure) { gone.dataset.sure = "1"; gone.textContent = T("Sure?"); return; }
    await call("friend", { do: "ungroup", id: g.id }); await loadFolk(); closeDialog(); if (!room) drawHome();
  }), { class: "danger" });
  openDialog(g ? T("Edit group") : T("New group"), form([
    field(T("Group name"), { name: "title", maxlength: 40, required: true, value: g?.name || "", placeholder: T("Friday people") }),
    !folk.groups.length && h("p", { class: "small muted" }, T("Put friends in a group and start a wheel with all of them at once.")),
    h("fieldset", {}, h("legend", {}, T("Who's in it")), boxes.map(b => h("label", { class: "check" }, b.box, h("span", {}, b.p.name, " ", h("span", { class: "small muted", translate: "no" }, b.p.login)))))], T("Save group"), async (f) => {
    await call("friend", { do: "group", id: g?.id, name: f.title.value, ids: boxes.filter(b => b.box.checked).map(b => b.p.id) });
    await loadFolk(); closeDialog(); if (!room) drawHome(); toast(T("Group saved."));
  }, h("p", { class: "small muted" }, T("Only you see your groups. Starting a wheel with one invites everyone in it."))), gone);
}

// In a wheel: friends are invited by name, everyone else by link, or by a code to type on the start page.
// The link is copied by pressing it; "Share" opens the phone's or computer's own list of apps, where there is one.
function inviteDialog() {
  const { code } = room, url = shareLink(), title = room.s.title, said = h("b", {}, T("Copy"));
  openDialog(T("Invite people"),
    h("button", { type: "button", class: "copybox", "aria-label": T("Copy the link"), onclick: async () => { send({ t: "sent" }); if (await copy(url, T("Link copied. Send it to everyone."))) said.textContent = T("Copied"); } }, h("span", { translate: "no" }, url.replace(/^https?:\/\//, "")), said),
    navigator.share && btn(T("Share the link…"), () => { send({ t: "sent" }); navigator.share({ title, text: T`Add your items and vote: ${title}`, url }).catch(() => {}); }, { class: "main" }),
    h("div", { class: "row wheelcode" }, h("span", { class: "grow" }, T("Wheel code"), h("b", { class: "px", translate: "no" }, code)), btn(T("Copy the code"), () => { send({ t: "sent" }); copy(code, T("Wheel code copied. It goes in the box on the start page.")); })),
    folk.groups.length > 0 && [h("h3", {}, T("Your groups")), h("ul", { class: "entries" }, folk.groups.filter(g => g.ids.length).map(g => { const b = btn(T("Invite all"), attempt(async () => {
      const { invited } = await call("friend", { do: "gather", group: g.id, room: code });
      b.disabled = true; b.textContent = invited ? T("Invited") : T("Already here");
    }), { "aria-label": T`Invite everyone in ${g.name}` }); return h("li", {}, groupLine(g), b); }))],
    folk.friends.length > 0 && [h("h3", {}, T("Your friends")), h("p", { class: "small muted" }, T("They see it on their start page the next time they look. Send the link too if it's urgent."))],
    folk.friends.length > 0 && h("ul", { class: "entries" }, folk.friends.map(p => { const b = btn(T("Invite"), attempt(async () => {
      const { state } = await call("friend", { do: "invite", id: p.id, room: code });
      b.disabled = true; b.textContent = state === "here" ? T("Already here") : T("Invited");
    }), { "aria-label": T`Invite ${p.name}` }); return h("li", {}, person(p), b); })));
}

// Someone opened a friend link: who it's from, and yes or no.
async function friendPage(code) {
  const card = (...x) => $("main").replaceChildren(h("div", { class: "card stack" }, ...x));
  document.title = T`Friends · ${NAME}`;
  try {
    const p = await call("friend/" + code);
    if (p.state === "you") { return card(h("h1", {}, T("This is your own friend link")), h("p", { class: "muted" }, T("Send it to someone. When they open it, they can accept or decline.")), btn(T("Copy my friend link"), () => sendFriendLink(code), { class: "main" }), btn(T("Go to the start page"), goHome)); }
    if (p.state === "friends") return card(h("h1", {}, T`You and ${p.name} are friends now.`), btn(T("Go to the start page"), goHome, { class: "main" }));
    if (me.kind !== "account") return card(h("h1", {}, T`${p.name} wants to be friends`), h("p", { class: "muted" }, T("Friends can invite each other to a wheel without sending a link. You need an account for that; it takes a username and a password.")),
      btn(T("Create an account"), () => accountDialog("signup"), { class: "main" }), btn(T("Log in"), () => accountDialog("login")), btn(T("No thanks"), goHome, { class: "link" }));
    card(h("h1", {}, T`${p.name} wants to be friends`), h("p", { class: "muted" }, T("Friends can invite each other to a wheel without sending a link.")),
      btn(T("Accept"), attempt(async () => { const { state } = await call("friend", { do: "join", code }); await loadFolk(); goHome(); toast(state === "friends" ? T`You and ${p.name} are friends now.` : T`Asked. ${p.name} can accept or decline.`); }), { class: "main big" }), btn(T("Decline"), goHome));
  } catch (e) { card(h("h2", {}, T("Can't open that friend link")), h("p", {}, e.message), btn(T("Go to the start page"), goHome, { class: "main" })); }
}

function recodeDialog() {
  openDialog(T("New recovery code"), form([h("p", {}, T("Lost your recovery code? Get a new one here while you still know your password. The old code stops working.")),
    field(T("Password"), { name: "password", type: "password", required: true, autocomplete: "current-password" })], T("Get a new code"),
    async (f) => showRecovery((await call("recode", { key: await stretch(me.login, f.password.value) })).recovery)));
}
function renameDialog() {
  openDialog(T("Change your username"), form([h("p", { class: "muted" }, T("It's what you log in with, and what friends type to find you. Your friends and wheels stay.")),
    field(T("New username"), { name: "login", required: true, maxlength: 24, autocomplete: "username", autocapitalize: "none", spellcheck: "false", value: me.login }), field(T("Password"), { name: "password", type: "password", required: true, autocomplete: "current-password" })], T("Change username"), async (f) => {
    const to = f.login.value.trim(), [old, key] = await Promise.all([stretch(me.login, f.password.value), stretch(to, f.password.value)]);
    me = await call("rename", { login: to, old, key });
    closeDialog(); drawTop(); toast(T`Username changed. Log in as ${me.login} from now on.`);
  }, h("p", { class: "small muted" }, T("Your password and recovery code stay the same."))));
}

const langDialog = () => openDialog(T("Language"), h("div", { class: "langs" }, Object.entries(LANGS).map(([k, name]) => h("button", { type: "button", lang: k, translate: "no", disabled: !ON.includes(k), "aria-pressed": String(k === lang), onclick: () => (k === lang ? closeDialog() : chooseLang(k)) }, flag(k), name))),
  ON.length < Object.keys(LANGS).length && h("p", { class: "small muted" }, T("Only English for now. The others come back once the wheel has settled.")));

// ---- home ----

const isLight = () => document.documentElement.dataset.look === "light";
const lookBar = () => document.querySelector('meta[name="theme-color"]').setAttribute("content", getComputedStyle(document.body).getPropertyValue("--bg").trim());
lookBar();
function switchLook() {
  if (isLight()) delete document.documentElement.dataset.look; else document.documentElement.dataset.look = "light";
  try { localStorage.setItem("look", isLight() ? "light" : "dark"); } catch {}
  lookBar(); drawTop(); document.querySelector(".look").focus();
  if (room?.ui && room.s) drawRoom(room);
}
// A long name on a small phone: its first word if that is short, else its first letters. Whole either way, never cut off.
const short = (name) => { const [first, ...rest] = name.trim().split(/\s+/); return [...name].length <= 8 ? name : [...first].length <= 8 ? first : [first, ...rest].slice(0, 2).map(w => [...w][0]).join("").toUpperCase(); };
function drawTop() {
  const called = me.name || me.login || T("This device");
  const other = isLight() ? T("Switch to the dark look") : T("Switch to the light look");
  const away = page || /^\/[rf]\//.test(location.pathname);        // anywhere but the start page, which has a big one of its own
  $("top").replaceChildren(
    h("a", { class: "brand", href: "/", "aria-label": NAME, onclick: (e) => { e.preventDefault(); goHome(); } }, h("img", { src: isLight() ? "/icon-light.svg" : "/icon.svg", alt: "" }), h("span", { translate: "no" }, NAME)),
    ...(away ? [btn(T("Start a wheel"), () => startWheel(), { class: "main start" })] : []),
    h("button", { type: "button", class: "look", "aria-label": other, title: other, onclick: switchLook }, h("i", { "aria-hidden": "true" })),
    h("button", { type: "button", class: "look tongue", "aria-label": `${T("Language")}: ${LANGS[lang]}`, title: T("Language"), "aria-haspopup": "dialog", onclick: langDialog }, flag(lang)),
    btn(me.kind === "none" ? T("Log in") : [h("span", { class: "name", "data-short": short(called) }, h("span", {}, called)), waitingFor() > 0 && h("span", { class: "count", "aria-label": plural(waitingFor(), "thing waiting for you", "things waiting for you") }, waitingFor())], () => (me.kind === "none" ? accountDialog("login") : meDialog()), { class: "who", "aria-haspopup": "dialog" }));     // one button: your name, and everything about you behind it
}

const groupLine = (g) => h("span", { class: "text" }, h("b", {}, g.name), h("span", { class: "small muted" }, g.ids.length ? listOf(g.ids.map(nameOf).filter(Boolean)) : T("Nobody in it yet")));
// `who`: a group, or people from a past wheel, invited as it starts. `rest` is how many of those can't be, not being friends.
const startWheel = (title, list, who, rest = 0) => withName(attempt(async () => {
  const { code } = await call("room", { title: title || "", list: list?.id });      // without a title, the room makes one up
  if (who) call("friend", { do: "gather", room: code, ...who }).then(({ invited }) => toast(rest ? T`${plural(invited, "friend")} invited. Send the link to the others.` : T`${plural(invited, "friend")} invited.`)).catch(e => toast(e.message));
  if (page) return void (location.href = "/r/" + code);
  history.pushState(null, "", "/r/" + code); drawTop();
  await enterRoom(code, list);
}));

// For someone who just arrived: is this the right tool? The same cases as on the About page, in one line each.
let fitOpen = false;         // the start page is drawn again when news comes in; what was open stays open
function shouldI() {
  const other = (why, url, name) => h("li", {}, why, " ", h("a", { href: url, rel: "noopener" }, name));
  const box = h("details", { class: "fit", open: fitOpen, ontoggle: () => { fitOpen = box.open; } }, h("summary", {}, T("Should I use this?")), h("div", {},
    h("section", {}, h("h2", {}, T("Use it when")), h("ul", {}, [T("Nobody can agree on dinner."), T("Movie night has ten suggestions."), T("Everyone is somewhere else."), T("It's just you and too many options.")].map(t => h("li", {}, t)))),
    h("section", {}, h("h2", {}, T("Use something else when")), h("ul", {},
      other(T("The most votes should win:"), "https://strawpoll.com/", "StrawPoll"), other(T("It's a real election:"), "https://electionbuddy.com/", "ElectionBuddy"),
      other(T("You're giving away a prize:"), "https://www.random.org/draws/", "RANDOM.ORG"), other(T("You need a date, not a decision:"), "https://rallly.co/", "Rallly"))),
    h("p", { class: "small" }, h("a", { href: "/about" }, T("More about it")))));
  return box;
}

// A wheel to play with, resting on the headline: only its upper half shows, but all of it turns. It decides nothing.
const TOY = [[T("Tacos, again"), 0.23], [T("Salad"), 0.05], [T("You pick"), 0.13], [T("No, you pick"), 0.13], [T("The good pizza"), 0.18], [T("Ask Mom"), 0.09], [T("A nap instead"), 0.12], [T("Gus cooks"), 0.07]];
let toy = null;
function crown() {
  if (toy) return toy;                  // the start page is drawn again when news comes in, and that never stops a spin
  const wheel = makeWheel(T("Spin the example wheel")); let busy = false;
  wheel.draw(TOY.map(([, f], e) => ({ e, f })), TOY.map(([text], id) => ({ id, text })));
  wheel.press = async () => { if (busy) return; busy = true; await wheel.spin(Math.random(), 4200); wheel.land(undefined, true); busy = false; };
  return toy = h("div", { class: "crown" }, wheel.el);
}
// Recent wheels, and for an account also the ones from the last year that are gone by now. The newest twenty.
const SHOWN = 5, HISTORY = 20;
let allWheels = false;
function wheels() {
  const old = new Map(spunBefore.map(w => [w.room, w]));
  const friends = (w) => (w ? { friends: w.with.filter(p => p.friend).map(p => p.id), strangers: w.with.filter(p => !p.friend).length } : {});
  return [...recent.map(r => ({ ...r, open: true, ...friends(old.get(r.room)) })), ...spunBefore.filter(w => !recent.some(r => r.room === w.room)).map(w => ({ ...w, ...friends(w), with: w.with.map(p => p.name) }))].sort((a, b) => b.ts - a.ts).slice(0, HISTORY);
}
function recentWheels() {
  const all = wheels(), day = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" });
  if (!all.length) return null;
  const more = all.length > SHOWN && btn(allWheels ? T("Show fewer") : T("Expand"), () => { allWheels = !allWheels; drawHome(); document.querySelector("[data-key=expand]")?.focus(); }, { class: "link", "aria-expanded": String(allWheels), "data-key": "expand" });
  return h("section", { class: "stack" }, h("div", { class: "middle" }, h("h2", {}, T("Recent wheels")), more),
    h("ul", { class: "entries" }, (allWheels ? all : all.slice(0, SHOWN)).map(w => h("li", {}, h("span", { class: "text" }, h("b", {}, w.title), h("span", { class: "small muted" }, company(w.with), " · ", whereAt(w), allWheels && " · " + day.format(w.ts * 1000))),
      allWheels && w.friends?.length > 0 && btn(T("Same people again"), () => startWheel(w.title, null, { ids: w.friends }, w.strangers), { "aria-label": T`Start a new wheel with the people from ${w.title}` }),
      w.open && btn(T("Open"), () => visit("/r/" + w.room), { "aria-label": T`Open ${w.title}` })))),
    allWheels && h("p", { class: "small muted" }, me.kind === "account" ? T("Your last 20 wheels, kept for a year. A wheel can be opened for 30 days after it was last used.") : T("Your last 20 wheels, kept for 30 days. With an account they're listed for a year.")));
}

function drawHome() {
  if (page) return;
  document.title = T`${NAME}: everyone votes, the votes bend the odds`;
  // A link's code, with what is behind it if it is someone's own link; or a bare code.
  const joinCode = (v) => { const m = v.trim().toLowerCase().match(/\/r\/([a-z2-9]{8})(?![a-z0-9])(?:.*(#(?:[0-9a-f]{32}|[a-z2-9]{8}))$)?/) || v.trim().toLowerCase().match(/^([a-z2-9]{8})$/); return m && m[1] + (m[2] || ""); };
  // Its name can wait: whoever hosts the wheel can change it there.
  const begin = btn(T("Start a wheel"), async () => { begin.disabled = true; try { await startWheel(); } finally { begin.disabled = false; } }, { class: "main big" });
  // One column, as wide as the headline: nothing under it is wider.
  $("main").replaceChildren(h("div", { class: "home" }, crown(),
        h("h1", {}, h("span", {}, T("The wheel is rigged.")), " ", h("span", {}, T("By all of you."))),
        h("div", { class: "stack", id: "waiting", role: "status", hidden: true }),
        h("div", { class: "stack" }, h("p", { class: "lead" }, T("Everyone adds items and votes. Upvotes make a slice bigger, downvotes shrink it, and one spin settles the argument.")), shouldI()),
        begin,
        Object.assign(form([h("label", { for: "joincode" }, T("Got a link or code?")), h("input", { id: "joincode", name: "code", required: true, autocomplete: "off", autocapitalize: "none", placeholder: T("Paste it here") })], T("Join a wheel"), async (f) => {
          const code = joinCode(f.code.value);
          if (!code) throw new Error(T("That doesn't look like a wheel link or code."));
          history.pushState(null, "", "/r/" + code); await route();
        }), { className: "beside" }),
        recentWheels(),
      ...yours()));
  drawWaiting();
}
// A recent wheel in a few words: what won, or what it is waiting for. What waits for you stands out.
function whereAt(r) {
  const you = (text) => h("b", { class: "todo" }, text);
  if (r.won) return T`${r.won} won`;
  if (r.stage === "spin") return r.host ? you(T("ready to spin")) : T("waiting for the spin");
  if (!r.guests) return T`${plural(r.options, "item")}, not spun yet`;
  if (r.host) return r.waiting ? T`${r.guests - r.waiting} of ${r.guests} ready` : you(T("everyone's ready"));
  return r.ready ? T`waiting for ${r.by}` : you(T("you haven't said you're ready"));
}

// Under starting and joining, once you have any: your saved lists, friends and groups. Never an empty section.
function yours() {
  const { friends, groups } = folk;
  return [
    lists.length > 0 && h("section", { class: "stack" }, h("div", { class: "row" }, h("h2", {}, T("Saved lists")), btn(T("Export"), exportDialog, { class: "link" })),
      h("ul", { class: "entries" }, lists.map(l => h("li", {},
        h("span", { class: "text" }, h("b", {}, l.name), h("span", { class: "small muted" }, plural(l.items.length, "item"), l.won && [" · ", T`${l.won} won last time`])),
        btn(T("Open"), () => startWheel(l.name, l), { "aria-label": T`Start a wheel with ${l.name}` }),
        btn(T("Edit"), () => saveListDialog(l.items, l.name, l.id), { "aria-label": T`Edit ${l.name}` }),
        deleteList(l)))),
      me.kind === "device" && h("div", { class: "warn" }, DEVICE_WARNING, " ", btn(T("Create an account"), () => accountDialog("signup"), { class: "link" }))),
    friends.length > 0 && h("section", { class: "stack" }, h("div", { class: "row" }, h("h2", {}, T("Friends")), btn(T("Add or change"), attempt(friendsDialog), { class: "link" })),
      h("ul", { class: "entries" }, friends.map(p => h("li", {}, person(p))))),
    groups.length > 0 && h("section", { class: "stack" }, h("div", { class: "row" }, h("h2", {}, T("Groups")), btn(T("New group"), () => groupDialog(), { class: "link" })),
      h("ul", { class: "entries" }, groups.map(g => h("li", {}, groupLine(g),
        g.ids.length > 0 && btn(T("Start a wheel"), () => startWheel(g.name, null, { group: g.id }), { "aria-label": T`Start a wheel with ${g.name}` }),
        btn(T("Edit"), () => groupDialog(g), { "aria-label": T`Edit ${g.name}` }))))),
    friends.length > 0 && !groups.length && btn(T("New group"), () => groupDialog(), { class: "link" })];
}

const company = (names) => { const [some, more] = [names.slice(0, 3), names.length - 3]; return !names.length ? T("On your own") : more > 0 ? T`with ${some.join(", ")} and ${more} more` : T`with ${listOf(some)}`; };

function deleteList(l) {
  const b = btn(T("Delete"), attempt(async () => {
    if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = T("Sure?"); setTimeout(() => { delete b.dataset.sure; b.textContent = T("Delete"); }, 4000); return; }
    await call("unlist", { id: l.id }); lists = lists.filter(x => x !== l); draw();
  }), { class: "danger", "aria-label": T`Delete ${l.name}` });
  return b;
}

// ---- the wheel ----

const AT_MOST = 5;         // alone on a wheel, this many votes each way
const two = (i) => String(i + 1).padStart(2, "0");
// An item's number. With `key`, it also carries the colour of its slices.
function numBox(i, key, three) { const n = h("span", { class: "num px" + (key ? " key " + tone(i, three) : ""), "aria-hidden": "true" }, two(i)); return n; }

// The dial: the slices, drawn to their true share.
function makeWheel(toy) {          // toy: what a screen reader calls the example wheel, whose middle turns all of it
  const at = (f, r) => [Math.sin(f * 2 * Math.PI) * r, -Math.cos(f * 2 * Math.PI) * r].map(n => n.toFixed(3)).join(" ");
  // The well in the middle is a fidget: anyone can spin it, on their own screen only, and it never moves the wheel.
  const well = S("g", { class: "well" });
  for (let i = 0; i < 18; i++) well.append(S("path", { d: `M${at(i / 18, 22)}Q${at(i / 18 + 0.05, 11)} ${at(i / 18 + 0.16, 3)}` }));
  for (const r of [22, 17, 12.8, 9.2, 6.2, 3]) well.append(S("circle", { r }));
  const slicesAt = S("g"), turn = S("g", { class: "turn" }, slicesAt), hub = S("circle", { r: 22, class: "hub" });
  const num = S("text", { class: "hubnum", "font-size": 20 }), plate = S("circle", { r: 21.4, class: "hub plate", visibility: "hidden" });
  const el = h("div", { class: "wheel" }, S("svg", { viewBox: "-110 -112 220 220", role: "img", "aria-label": T("The wheel") }, S("circle", { r: 100, class: "rim" }), turn, hub, well, plate, num, S("path", { class: "needle", d: "M-7-112H7L0-88Z" })),
    h("button", { type: "button", class: "fidget", "aria-label": toy || T("Spin the middle, just for fun"), onclick: () => { flick(); if (toy) api.press?.(); } }));
  let lean = 0, speed = 0, before = 0;         // the fidget: degrees, degrees a millisecond, and when it was last drawn
  function flick() {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, still = !speed;
    if (calm) { lean += 40; well.style.transform = `rotate(${lean}deg)`; return; }
    speed = Math.min(3, speed + 0.9);          // every press adds to it
    if (!still) return;
    el.classList.add("fidgeting"); before = performance.now();
    const step = (now) => {
      const gone = Math.max(0, Math.min(50, now - before)); before = now;
      lean = (lean + speed * gone) % 360; speed *= Math.exp(-gone / 1500);
      if (speed < 0.012) { speed = 0; el.classList.remove("fidgeting"); }
      well.style.transform = `rotate(${lean}deg)`;
      if (speed) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  let angle = 0, running = null, now = [], turned = false;
  const under = (deg) => { let f = ((-deg / 360) % 1 + 1) % 1; for (const s of now) { if (f < s.f) return s; f -= s.f; } return now.at(-1); };
  const clear = () => { num.textContent = ""; plate.setAttribute("visibility", "hidden"); for (const g of slicesAt.children) g.classList.remove("lost"); };
  const api = {
    el, press: null,          // press: what a click on the wheel itself does
    draw(slices, entries) {
      const three = threeColours(slices);
      let from = 0;
      now = []; clear();
      slicesAt.replaceChildren(...slices.map((s, j) => {
        const i = entries.findIndex(e => e.id === s.e), a = from, b = from + s.f;
        from = b;
        const shape = s.f > 0.9999 ? S("circle", { r: 100 }) : S("path", { d: `M0 0L${at(a, 100)}A100 100 0 ${s.f > 0.5 ? 1 : 0} 1 ${at(b, 100)}Z` });
        shape.setAttribute("stroke-width", slices.length > 60 ? 0.4 : 1.6);
        const g = S("g", { class: `slice ${tone(i, three.get(s.e))}` }, shape), fit = fitName(entries[i]?.text || "", s.f * 2 * Math.PI * 62 * 0.72);
        now.push({ ...s, i, a, g });
        if (!fit) return g;
        const label = S("text", { x: 84, y: 0, "font-size": fit.size.toFixed(2), transform: `rotate(${((a + b) / 2 * 360 - 90).toFixed(3)})` });
        label.append(...fit.lines.map((line, k, all) => { const part = S("tspan", { x: 84, dy: all.length < 2 ? 0 : k ? "1.08em" : "-0.54em" }); part.textContent = line; return part; }));
        g.append(label);
        return g;
      }));
    },
    // Marks the slice under the needle. On a page that was just opened, the wheel is first set down on that result.
    land(id, bare) {          // bare: without the number in the middle
      const mine = id && now.find(s => s.e === id);
      if (id && !mine) return;
      if (!turned && mine) { angle = -(mine.a + mine.f / 2) * 360; turn.style.transform = `rotate(${angle}deg)`; }
      const hit = under(angle);
      if (!hit || (id && hit.e !== id)) return;
      for (const s of now) s.g.classList.toggle("lost", s !== hit);
      if (!bare) { num.textContent = two(hit.i); plate.setAttribute("visibility", "visible"); }
    },
    // Turns until the point `to` (0 to 1 around the wheel) sits under the needle; `passing` hears each item as it goes by.
    spin(to, ms, passing) {
      running?.cancel(); clear(); turned = true;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, time = calm ? 300 : ms;
      const rest = (((-to * 360 - angle) % 360) + 360) % 360, end = angle + rest + (calm ? 0 : 360 * 6);
      running = turn.animate([{ transform: `rotate(${angle}deg)` }, { transform: `rotate(${end}deg)` }], { duration: time, easing: "cubic-bezier(.12,.62,.08,1)", fill: "forwards" });
      angle = end;
      let over = false, last;
      const watch = () => {
        if (over) return;
        const m = new DOMMatrixReadOnly(getComputedStyle(turn).transform), s = under(Math.atan2(m.b, m.a) * 180 / Math.PI);
        if (s && s.i !== last) { last = s.i; passing(s.i); }
        requestAnimationFrame(watch);
      };
      if (passing && !calm) watch();
      return new Promise(done => { setTimeout(() => { over = true; done(); }, time); });   // a timer, so a hidden tab still finishes
    },
  };
  turn.addEventListener("click", () => api.press?.());
  return api;
}

// ---- links and pictures ----

const siteOf = (link) => { try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return "link"; } };
const linkTo = (link) => h("a", { class: "site", href: link, target: "_blank", rel: "noopener noreferrer" }, siteOf(link), h("span", { "aria-hidden": "true" }, " ↗"));
const roomPic = (id) => `/api/room/${room.code}/pic/${id}`;
const PIC_NOTE = T("Pictures stay with this wheel until it expires, 30 days after its last use. Only an account can keep them in a saved list.");

// Redrawn small before it leaves the device: quick to send, and the place and camera details in the photo are dropped.
async function shrink(file) {
  if (file.size > 10 * 1024 * 1024) throw new Error(T("That picture is over 10 MB. Pick a smaller one."));
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error(T("That file can't be read as a picture. Try a JPG or PNG.")); }
  let side = 1100;
  for (let go = 0; go < 6; go++, side *= 0.75) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = h("canvas", { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) }), x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.82));
    if (blob && blob.size < 500000) return blob;
  }
  throw new Error(T("That picture wouldn't shrink enough. Try another."));
}
async function upload(code, blob) {
  let r;
  try { r = await fetch(`/api/room/${code}/pic`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob }); } catch { throw new Error(ERRORS.offline); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(ERRORS[d.error] || T("The picture didn't arrive. Try again."));
  return d.id;
}

// One form for a new item and a change: a name always; a description, a link and a picture if wanted.
const NAME_MAX = 50, ABOUT_MAX = 300;      // the server allows names up to 80, so longer ones from before the limit was 50 stay whole
function composer(label, onsend, e) {
  let pic = e?.img ? { src: roomPic(e.img), id: e.img } : null;
  const text = h("input", { name: "text", maxlength: NAME_MAX, autocomplete: "off", placeholder: T("Add an item"), "aria-label": T("Item name"), enterkeyhint: "send", value: e?.text || "" });
  const link = h("input", { name: "link", inputmode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: T("Paste a link: a menu, a map, a trailer"), "aria-label": T("Link"), value: e?.link || "", hidden: !e?.link });
  const about = h("textarea", { name: "about", maxlength: ABOUT_MAX, rows: 3, placeholder: T("Why this one? Everyone can read it while they vote."), "aria-label": T("Description"), value: e?.about || "" });
  const textBox = counted(text), aboutBox = counted(about);
  aboutBox.hidden = !e?.about;
  const file = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () => { const f = file.files[0]; file.value = ""; if (f) choose(f); } });
  const err = h("p", { class: "error small", role: "alert" }), shown = h("div", { class: "picked" }), go = h("button", { class: "main" }, label);
  const aboutBtn = btn(T("+ Description"), () => { aboutBox.hidden = !aboutBox.hidden; if (aboutBox.hidden) { about.value = ""; aboutBox.count(); } else about.focus(); drawExtras(); }, { class: "mini" });
  const linkBtn = btn(T("+ Link"), () => { link.hidden = !link.hidden; if (link.hidden) link.value = ""; else link.focus(); drawExtras(); }, { class: "mini" });
  const picBtn = btn(T("+ Picture"), () => file.click(), { class: "mini" });
  async function choose(f) {
    err.textContent = "";
    try { const blob = await shrink(f); pic = { blob, src: URL.createObjectURL(blob) }; } catch (x) { err.textContent = x.message; }
    drawExtras();
  }
  function drawExtras() {
    aboutBtn.textContent = aboutBox.hidden ? T("+ Description") : T("− Description");
    linkBtn.textContent = link.hidden ? T("+ Link") : T("− Link");
    picBtn.textContent = pic ? T("Change picture") : T("+ Picture");
    shown.hidden = !pic;
    shown.replaceChildren(...(pic ? [h("img", { src: pic.src, alt: T("Chosen picture") }), h("p", { class: "small muted" }, me.kind === "account" ? T("Stays with this wheel, also when you save it.") : PIC_NOTE), btn("✕", () => { pic = null; drawExtras(); }, { "aria-label": T("Take the picture off") })] : []));
  }
  drawExtras();
  return h("form", { class: "stack compose", onsubmit: async (ev) => {
    ev.preventDefault();
    if (go.disabled) return;
    err.textContent = "";
    const name = text.value.trim(), web = link.value.trim() ? readLink(link.value) : {};
    if (!name) { err.textContent = T("Give it a name first."); return text.focus(); }
    if (web.why) { err.textContent = tr(web.k ?? web.why, web.a); return link.focus(); }
    if (room?.ws?.readyState !== 1) return toast(T("Reconnecting. Try again in a moment."));
    go.disabled = true;
    try {
      const img = pic ? pic.id || await upload(room.code, pic.blob) : null;
      onsend({ text: name, about: about.value.trim(), link: web.url, img });
      if (!e) { text.value = about.value = ""; textBox.count(); aboutBox.count(); aboutBox.hidden = true; link.value = ""; link.hidden = true; pic = null; drawExtras(); }
      text.focus();
    } catch (x) { err.textContent = x.message; } finally { go.disabled = false; }
  } }, h("div", { class: "row tight" }, textBox, go), aboutBox, link, shown, err, h("div", { class: "row" }, aboutBtn, linkBtn, picBtn, file));
}

function showOption(e) {
  openDialog(e.text, e.img && h("img", { class: "bigpic", src: roomPic(e.img), alt: e.text }), e.about && h("p", { class: "words" }, e.about), e.link && h("p", {}, linkTo(e.link)));
}

// ---- in a room ----

const send = (m) => { if (room?.ws?.readyState === 1) room.ws.send(JSON.stringify(m)); else if (room) toast(T("Reconnecting. Try again in a moment.")); };
const shareLink = () => `${location.origin}/r/${room.code}`;
async function copy(text, said) { try { await navigator.clipboard.writeText(text); toast(said); return true; } catch { toast(T("Couldn't copy. Select it and copy by hand.")); return false; } }
async function handOver(title, text, url, said) {
  if (navigator.share && matchMedia("(pointer: coarse)").matches) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  copy(url, said);
}

// Once you're in, the address in the browser is your own: the invite link, with a few letters behind it that say who you are.
// So the browser's history, a bookmark, or that link on another phone brings you back to your place, with nothing to press or keep.
function ownAddress(r) {
  const own = `/r/${r.code}#${r.s.way}`;
  if (location.pathname + location.hash !== own) history.replaceState(null, "", own);
}
// Somebody's own link, opened where that person isn't known. People pass on what is in their address bar, so it asks first.
function whoseLink(code, key, was) {
  const other = btn(T("No, I'm someone else"), () => { history.replaceState(null, "", "/r/" + code); route(); });
  document.title = `${was.title} · ${NAME}`;
  $("main").replaceChildren(h("div", { class: "card stack" }, h("h1", {}, T`Are you ${was.name}?`), ...(was.account
    ? [h("p", {}, T`${was.name} is on “${was.title}” with an account. If that's you, log in and you're back in your place.`), h("div", { class: "row answers" }, other, btn(T("Yes, log in"), () => accountDialog("login", undefined, ""), { class: "main" }))]
    : [h("p", {}, T`This link belongs to ${was.name}, on “${was.title}”. If that's you, you get your place back, with your items and votes.`),
      h("div", { class: "row answers" }, other, btn(T`Yes, I'm ${was.name}`, attempt(async () => { me = await call("return", { code, key }); await refresh(); drawTop(); toast(T("Welcome back. You have your old place.")); await enterRoom(code); }), { class: "main" }))])));
}
function hereBeforeDialog() {
  const away = room.s.people.filter(p => !p.on && p.id !== room.s.me);
  openDialog(T("Who were you?"), h("p", { class: "muted" }, T("Pick your old name. Once the host confirms, you get your items and votes back.")),
    away.length ? h("div", { class: "stack" }, away.map(p => btn(p.name, () => { send({ t: "claimSeat", id: p.id }); closeDialog(); }))) : h("p", {}, T("Everyone in this wheel is here right now, so there's no empty place to go back to.")));
}


document.addEventListener("visibilitychange", () => room?.ui?.notice());
// Going to another page says goodbye, or the wheel would think you're still there and keep your place from your own other phone. Coming back with "back" connects again by itself.
addEventListener("pagehide", () => room?.ws?.close());

function leaveSocket() {
  if (!room) return;
  clearTimeout(room.retry); clearInterval(room.beat);
  room.ui?.watch.disconnect(); room.ui?.dock.remove();
  const ws = room.ws; room = null; ws?.close();
}

async function enterRoom(code, list) {
  leaveSocket();
  const r = room = { code, list, tries: 0, spinning: false, s: null, ui: null, chat: [], unread: 0, notMe: new Set(), reading: new Set(), told: new Set(), fresh: new Set() };
  const connect = () => {
    if (room !== r) return;
    const ws = r.ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/room/${code}/ws`);
    let opened = false;
    ws.onopen = () => { opened = true; r.tries = 0; };
    ws.onmessage = (e) => { if (room === r && e.data !== "pong") receive(r, JSON.parse(e.data)); };
    ws.onclose = async (e) => {
      if (room !== r) return;
      if (!opened) {
        const who = await call("me").catch(() => null);
        if (room !== r) return;
        if (who && !who.name) { me = who; await route(); return toast(T("This browser lost its place. Join with the same name to get it back.")); }
      }
      const over = { 4003: T("The host removed you from this wheel."), 4004: T("This wheel is full (50 people)."), 4005: T("This wheel is open in too many tabs."), 4006: ERRORS.no_room, 4007: T("Your place in this wheel was opened somewhere else.") }[e.code];
      if (over !== undefined) { goHome(); if (over) toast(over); return; }
      if (e.code === 4010) toast(T("Welcome back. You have your old place."));
      else if (r.ui) r.ui.offline.hidden = false;
      r.retry = setTimeout(connect, e.code === 4010 ? 0 : Math.min(15000, 500 * 2 ** r.tries++));
    };
  };
  connect();
  r.beat = setInterval(() => { if (r.ws?.readyState === 1) r.ws.send("ping"); }, 30000);
  $("main").replaceChildren(h("p", { class: "muted" }, T("Opening the wheel…")));
}

function receive(r, m) {
  if (m.t === "note") return toast(hear(m));
  if (m.t === "chat") { r.chat = m.all; if (r.ui) drawChat(r); return; }
  if (m.t === "said") {
    r.chat.push(m.c);
    const open = r.ui?.reading(), mine = m.c.by && m.c.by === r.s?.me;
    if (!open && !mine) { if (m.c.by) r.unread++; toast(m.c.by ? `${m.c.name}: ${m.c.text}` : hear(m.c)); }
    if (r.ui) drawChat(r, mine);
    return;
  }
  if (m.t === "spin") {
    // Everyone sees the same wheel turn to the same spot. The result stays hidden until it stops.
    if (!r.ui || !r.s) return;
    r.spinning = true;
    r.ui.wheel.draw(m.slices, r.s.entries);
    drawRoom(r);
    const name = h("strong"), read = r.ui.result;
    read.setAttribute("aria-live", "off"); read.replaceChildren(h("span", { class: "px muted" }, T("Under the needle")), name);
    r.ui.wheel.spin(m.at, m.ms - 800, (i) => { name.textContent = r.s.entries[i]?.text || ""; }).then(() => { r.spinning = false; read.setAttribute("aria-live", "polite"); if (r.next) { r.s = r.next; r.next = null; } if (room === r) { r.held = m.slices; drawRoom(r); r.ui.verdict.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); } });
    return;
  }
  if (m.t !== "state") return;
  if (r.spinning) { r.next = m.s; return; }
  if (r.s && r.held && JSON.stringify(m.s.slices) !== JSON.stringify(r.s.slices)) r.held = null;
  if (r.s && r.s.runoff?.join() !== m.s.runoff?.join()) r.held = null;
  r.s = m.s;
  ownAddress(r);
  if (!r.ui) { buildRoom(r); if (r.list) { const l = r.list; r.list = null; attempt(putOn)(l.items); } }
  r.ui.offline.hidden = true;
  drawRoom(r);
}

// The frame is built once, so typing is never interrupted by someone else's change.
function buildRoom(r) {
  const ui = r.ui = {
    offline: h("div", { class: "warn", role: "status", hidden: true }, T("Connection lost. Reconnecting…")),
    title: h("div", { class: "row title" }), steps: h("ol", { class: "steps" }), verdict: h("div", { class: "won" }), last: h("p", { class: "muted", hidden: true }), band: h("div", { class: "stack" }), left: h("div", { class: "left stack" }), right: h("div", { class: "right stack wide" }), side: h("div", { class: "side stack" }),
    add: adder(r),
    wheel: makeWheel(), result: h("div", { class: "readout", "aria-live": "polite" }), spin: h("div", { class: "stack" }),
  };
  ui.stageBox = h("div", { class: "dial" }, ui.wheel.el);
  // The server says who may spin, and tells anyone who can't why.
  ui.wheel.press = () => { if (!r.spinning) send({ t: "spin" }); };
  // The host's settings: a bar above "Who's here", as wide as it, that opens in place.
  ui.rulesBox = h("div", { class: "stack", id: "rules", hidden: true });
  ui.rulesBtn = h("button", { type: "button", "aria-expanded": "false", "aria-controls": "rules", "data-key": "rules", onclick: () => { ui.rulesBox.hidden = !ui.rulesBox.hidden; ui.rulesBtn.setAttribute("aria-expanded", String(!ui.rulesBox.hidden)); } }, T("Wheel settings"));
  ui.rules = h("section", { class: "fold", hidden: true }, h("h2", {}, ui.rulesBtn), ui.rulesBox);
  ui.controls = h("div", { class: "controls stack" }, ui.result, ui.spin);
  const say = h("input", { maxlength: 300, autocomplete: "off", placeholder: T("Say something"), "aria-label": T("Message"), enterkeyhint: "send" });
  ui.log = h("ol", { class: "log", role: "log", tabindex: "0", "aria-label": T("Messages") });
  // The chat is a box under "Who's here", on every screen. While it is out of sight, a new line pops up, and the tab's title counts it.
  let near = false;
  ui.reading = () => near && !document.hidden;
  ui.notice = () => { if (ui.reading()) r.unread = 0; drawChat(r); };
  ui.watch = new IntersectionObserver((seen) => { near = seen.at(-1).isIntersecting; ui.notice(); });
  ui.chat = h("aside", { class: "chat", "aria-label": T("Chat") }, h("div", { class: "bar" }, h("h2", {}, T("Chat"))), ui.log,
    h("form", { class: "row tight", onsubmit: (e) => { e.preventDefault(); if (say.value.trim() && room?.ws?.readyState === 1) { send({ t: "say", text: say.value }); say.value = ""; } } }, say, h("button", { class: "main" }, T("Send"))));
  // On a phone, the way on sits at the bottom while the list is open: invite, and the big button.
  ui.next = btn("", () => ui.goOn(), { class: "next" });
  ui.dock = h("div", { class: "dock" }, btn(T("Invite"), inviteDialog, { class: "invite" }), ui.next);
  document.body.append(ui.dock);
  $("main").replaceChildren(h("div", { class: "stack wide" }, ui.offline, h("div", { class: "head" }, ui.title, ui.last, ui.steps), ui.band, ui.verdict, h("div", { class: "cols room" }, h("div", { class: "stack wide" }, ui.stageBox, ui.add, ui.left), h("div", { class: "stack wide" }, ui.controls, ui.right, ui.rules, ui.side, ui.chat))));
  ui.watch.observe(say);      // the newest line is right above where you type
  drawChat(r, true);
}

function drawChat(r, jump) {
  const { ui } = r, low = ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight < 60;
  ui.log.replaceChildren(...(r.chat.length ? r.chat.map(c => c.by ? h("li", { class: c.by === r.s?.me ? "mine" : "" }, h("b", {}, c.by === r.s?.me ? T("You") : c.name), c.text) : h("li", { class: "sys" }, hear(c))) : [h("li", { class: "sys" }, T("Not ready? Want to go back a step? Say so here."))]));
  if (low || jump) ui.log.scrollTop = ui.log.scrollHeight;

  titleBar(r);
}
const titleBar = (r) => { if (r.s) document.title = `${r.unread ? `(${r.unread}) ` : ""}${r.s.title} · ${NAME}`; };

const sectionTitle = (text) => h("h2", {}, text);

function drawRoom(r) {
  const { s, ui } = r, host = s.me === s.host, name = (id) => s.people.find(p => p.id === id)?.name || T("someone who left");
  const inPlay = s.entries.filter(e => !e.off && !e.won), hand = s.set.mode === "hand";
  const mine = s.people.find(p => p.id === s.me), others = s.people.filter(p => p.id !== s.host), waiting = others.filter(p => !p.ready), alone = s.people.length === 1;
  const listing = s.stage === "add", steps = [["add", hand ? T("Add") : T("Add and vote")], ["spin", T("Spin")]];
  const locked = listing && !host && !!mine?.ready;      // said they're ready: changing something takes that back, after a warning
  if (listing) r.held = null;
  const now = steps.findIndex(x => x[0] === s.stage), three = threeColours(r.held || s.slices || []);
  // Someone who already said they're ready would miss what is added after that, so it's marked until they vote on it or take "ready" back.
  for (const e of s.entries) { if (r.known && !r.known.has(e.id) && listing && mine?.ready && !e.mine) r.fresh.add(e.id); if (e.my) r.fresh.delete(e.id); }
  if (!listing || !mine?.ready) r.fresh.clear();
  r.known = new Set(s.entries.map(e => e.id));
  titleBar(r);
  const kept = document.activeElement?.dataset?.key;       // keep the keyboard's place when a list is redrawn

  drawTitle();
  // The host can press the other stage to go there.
  ui.steps.replaceChildren(...steps.map(([k, label], i) => { const what = [h("span", { class: "px", "aria-hidden": "true" }, i + 1), label];
    return h("li", { class: i === now ? "on" : "", "aria-current": i === now && "step" }, host && i !== now ? h("button", { type: "button", disabled: r.spinning, onclick: () => goTo(k), "data-key": "tab" + k }, what) : what); }));
  // A wheel started from a saved one opens on its list, and says what won the last time.
  ui.last.hidden = !listing || !s.before || s.spins.length > 0; ui.last.textContent = s.before ? T`Last time, ${s.before} won.` : "";
  drawBand();
  if (s.mix && !r.asked) { r.asked = true; if (!$("dialog").open) mixDialog(); }
  if (!s.mix) r.asked = false;
  // Everyone voted against something: the host is asked once in a box, and the question stays across the top until it's answered.
  const doomed = votedOut(s), fresh = doomed.filter(e => !r.told.has(e.id));
  if (s.stage !== "spin") r.told.clear();
  if (fresh.length && !r.spinning && !$("dialog").open) { for (const e of fresh) r.told.add(e.id); outDialog(); }

  ui.add.hidden = !listing || locked;
  ui.controls.hidden = listing;
  ui.stageBox.hidden = listing;       // votes are secret, so a wheel here could only show odds that aren't true
  drawVerdict();
  // The way on: "ready" for a guest, closing the vote for the host. One button, along the bottom on a phone and beside "Invite" on a computer.
  const step = host ? { label: waiting.length ? T("Spin before everyone's ready") : T("Ready to spin"), main: !waiting.length, off: inPlay.length < 2, go: () => send({ t: "stage", to: "spin" }) }
    : locked ? { label: hand ? T("Change my items") : T("Change my votes"), go: () => reopen() } : { label: T("Ready to spin"), main: true, go: () => send({ t: "ready", on: true }) };
  ui.dock.hidden = !listing; ui.next.textContent = step.label; ui.next.disabled = !!step.off; ui.next.classList.toggle("main", !!step.main); ui.goOn = step.go;

  if (listing) drawList(); else drawSpin();
  drawRules();
  drawSide();
  dialogDraw?.();
  if (kept) document.querySelector(`[data-key="${CSS.escape(kept)}"]`)?.focus();

  // The wheel's name. The host can change it in place; what they're typing survives everyone else's changes.
  function drawTitle() {
    if (host && ui.title.querySelector("form")) return;
    const show = () => { ui.title.replaceChildren(h("h1", {}, room.s.title), ...(room.s.me === room.s.host ? [btn(T("Edit name"), rename, { class: "link", "data-key": "rename" })] : [])); };
    const done = () => { show(); ui.title.querySelector("button")?.focus(); };
    const rename = () => {
      const box = h("input", { name: "title", maxlength: 60, required: true, autocomplete: "off", "aria-label": T("The wheel's name"), placeholder: T("Dinner tonight"), value: room.s.title });
      ui.title.replaceChildren(h("form", { class: "row tight grow", onkeydown: (e) => { if (e.key === "Escape") done(); }, onsubmit: (e) => {
        e.preventDefault();
        const title = box.value.trim();
        if (!title || room?.ws?.readyState !== 1) return title && toast(T("Reconnecting. Try again in a moment."));
        send({ t: "set", key: "title", value: title }); room.s.title = title; done();
      } }, box, h("button", { class: "main" }, T("Save"))));
      box.focus(); box.select();
    };
    show();
  }

  // ---- things waiting for an answer, across the top ----

  function drawBand() {
    const lines = [];
    if (s.mix) lines.push(h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, T`${s.mix.name} joined`), h("span", { class: "small" }, T("You voted on your own items. Keep those votes?"))), ...mixAnswers()));
    if (!r.spinning) for (const e of votedOut(s)) lines.push(h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, T`Drop ${e.text}?`), h("span", { class: "small" }, against(s, e))), outAnswers(s, e)));
    for (const c of s.claims) lines.push(c.from === s.me
      ? h("div", { class: "ask" }, h("span", { class: "text" }, T`Waiting for someone to confirm you're ${name(c.to)}.`), btn(T("Cancel"), () => send({ t: "claimSeat", id: null })))
      : h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, T`${name(c.from)} says they were here before as ${name(c.to)}.`), h("span", { class: "small" }, T("If it's them, they get their items and votes back."))),
        btn(T("It's them"), () => send({ t: "answerSeat", from: c.from, ok: true }), { class: "main" }), btn(T("No"), () => send({ t: "answerSeat", from: c.from, ok: false }))));
    const twin = s.people.find(p => p.id !== s.me && !p.on && p.name.toLowerCase() === mine?.name.toLowerCase() && !r.notMe.has(p.id));
    if (twin && !s.claims.some(c => c.from === s.me)) lines.push(h("div", { class: "ask" }, h("span", { class: "text" }, h("b", {}, T`There's already a ${twin.name} here who's away. Is that you?`)),
      btn(T("That's me"), () => send({ t: "claimSeat", id: twin.id }), { class: "main" }), btn(T("No"), () => { r.notMe.add(twin.id); drawRoom(r); })));
    ui.band.replaceChildren(...lines);
    ui.band.hidden = !lines.length;
  }

  // ---- pieces ----

  // Only drawn again when a setting changed, so an open menu isn't shut by someone else's vote.
  function drawRules() {
    ui.rules.hidden = !host;
    const now = host ? JSON.stringify(s.set) : "";
    if (now === ui.rulesNow) return;
    ui.rulesNow = now;
    ui.rulesBox.replaceChildren(...(host ? [h("p", { class: "muted small" }, T("You can change these at any time, even mid-game.")), ...ruleBoxes(s.set, (key, value) => send({ t: "set", key, value })),
      btn(T("Start my next wheels like this"), attempt(async () => { ({ start } = await call("prefs", { start: room.s.set })); toast(T("Saved. Your new wheels start with these settings.")); }), { "data-key": "keep" })] : []));
  }
  // Going either way asks first when it changes something for the others.
  function goTo(k) {
    if (k === "add") return openDialog(T("Go back?"), h("p", {}, alone ? T("You can change the items and votes again. The results so far stay in their list.") : T("Everyone can change items and votes again, and has to say they're ready again. The results so far stay in their list.")),
      h("div", { class: "row answers" }, btn(T("Stay here"), closeDialog), btn(T("Go back"), () => { closeDialog(); send({ t: "stage", to: "add" }); }, { class: "main" })));
    if (inPlay.length < 2) return toast(T("The wheel needs at least two items."));
    if (!waiting.length) return step.go();
    openDialog(T("Not everyone is ready"), h("p", {}, T`Still busy: ${listOf(waiting.map(p => p.name))}. The votes they gave so far count, and they see the spin like everyone else.`), h("div", { class: "row answers" }, btn(T("Wait"), closeDialog), btn(T("Spin anyway"), () => { closeDialog(); step.go(); }, { class: "main" })));
  }
  // A guest who said they're ready wants to change something. `then` is what they were about to do.
  function reopen(then) {
    openDialog(T("Go back?"), h("p", {}, T`You can change your votes and items again. That takes back your “ready”, and ${name(s.host)} is told. Press “Ready to spin” again when you're done.`),
      h("div", { class: "row answers" }, btn(T("Stay ready"), closeDialog), btn(T("Go back"), () => { send({ t: "ready", on: false }); closeDialog(); then?.(); }, { class: "main" })));
  }
  function thumb(e) { return e.img && h("button", { type: "button", class: "thumb", "aria-label": T`See the picture: ${e.text}`, onclick: () => showOption(e) }, h("img", { src: roomPic(e.img), alt: "", loading: "lazy" })); }
  function row(e, ...controls) {
    return h("li", { class: e.off ? "off" : "" }, numBox(s.entries.findIndex(x => x.id === e.id), true, three.get(e.id)), thumb(e),
      h("span", { class: "text" }, h("b", {}, e.text), allIn(e), allOut(e), h("span", { class: "small muted" }, r.fresh.has(e.id) && h("b", { class: "fresh" }, T("New"), " · "), e.off ? T("Sitting this one out") : e.won ? T("Already won, off the wheel") : (e.mine ? T("from you") : T`from ${name(e.by)}`)), e.about && aboutOf(e), e.link && linkTo(e.link)), ...controls);
  }
  // A description: two lines, and the rest on a tap. What is open stays open when the list is redrawn.
  function aboutOf(e) {
    const open = r.reading.has(e.id), words = h("button", { type: "button", class: "about", "aria-expanded": String(open), "data-key": "d" + e.id, title: T("Read all of it"), onclick: () => { const now = !r.reading.has(e.id); now ? r.reading.add(e.id) : r.reading.delete(e.id); words.setAttribute("aria-expanded", String(now)); } }, h("span", {}, e.about));
    return words;
  }
  function allIn(e) { return s.stage === "spin" && e.all && h("span", { class: "allin" }, h("span", { "aria-hidden": "true" }, "★ "), T("Everyone's in")); }
  function allOut(e) { return s.stage === "spin" && e.out && h("span", { class: "allin allout" }, h("span", { "aria-hidden": "true" }, "✕ "), T("Everyone's out")); }
  // Everything you can do to an item lives behind one button, so the list stays readable.
  function manage(e) {
    if (!host && !(e.mine && listing)) return null;
    const bench = (props) => btn(e.off ? T("Bring it back") : T("Sit this one out"), () => { send({ t: "bench", id: e.id, off: !e.off }); closeDialog(); }, props);
    return [e.off && bench({ "data-key": "b" + e.id, "aria-label": T`Bring back: ${e.text}` }),
      btn(T("Edit"), () => (locked ? reopen(change) : change()), { "data-key": "e" + e.id, "aria-label": T`Edit: ${e.text}` })];
    function change() {
      openDialog(T("Change this item"), composer(T("Save"), (it) => { send({ t: "edit", id: e.id, ...it }); closeDialog(); }, e),
        h("div", { class: "row line" }, bench(), btn(T("Remove it"), () => { send({ t: "remove", id: e.id }); closeDialog(); }, { class: "danger" })));
    }
  }
  function handOdds(e) {
    if (!hand || !host || e.off) return null;
    const list = [0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 7, 10], at = (d) => { const w = d > 0 ? list.find(x => x > e.hand) : list.findLast(x => x < e.hand); if (w) send({ t: "weight", id: e.id, w }); };
    return h("span", { class: "row tight" }, btn("−", () => at(-1), { "data-key": "m" + e.id, "aria-label": T`Less likely: ${e.text}` }), h("span", { class: "odds hand px" }, `${e.hand}×`), btn("+", () => at(1), { "data-key": "p" + e.id, "aria-label": T`More likely: ${e.text}` }));
  }
  // How many are ready, as a small wheel: one equal slice for each person but the host, filled when they are.
  function pie() {
    const n = others.length, at = (i) => [Math.sin(i / n * 2 * Math.PI) * 11, -Math.cos(i / n * 2 * Math.PI) * 11].map(x => x.toFixed(2)).join(" ");
    return S("svg", { viewBox: "-12 -12 24 24", class: "pie", "aria-hidden": "true" }, ...others.map((p, i) => { const el = n === 1 ? S("circle", { r: 11 }) : S("path", { d: `M0 0L${at(i)}A11 11 0 0 1 ${at(i + 1)}Z` }); if (i < n - waiting.length) el.setAttribute("class", "yes"); return el; }));
  }

  // ---- the two stages, on one screen: what can be added and the items, then the wheel and the odds ----

  function drawList() {
    // Alone, up to five votes each way; in a group, one, and a second press takes it back.
    const vote = (e, d) => {
      const on = Math.sign(e.my) === d, word = d > 0 ? T("Upvote") : T("Downvote");
      const cast = () => send({ t: "vote", id: e.id, v: alone ? Math.max(-AT_MOST, Math.min(AT_MOST, e.my + d)) : on ? 0 : d });
      return btn(d > 0 ? "▲" : "▼", () => (locked ? reopen(cast) : cast()),
        { class: `vote ${d > 0 ? "up" : "down"}${on ? " on" : ""}`, disabled: alone && e.my * d >= AT_MOST, "data-key": `v${d}${e.id}`, ...(alone ? { "aria-label": T`${word}: ${e.text}. Now ${e.my}` } : { "aria-pressed": String(on), "aria-label": `${word}: ${e.text}` }) });
    };
    const sum = (e) => alone && h("span", { class: "sum px" + (e.my > 0 ? " up" : e.my < 0 ? " down" : "") }, e.my > 0 ? `+${e.my}` : e.my < 0 ? `−${-e.my}` : "0");
    const votes = (e) => hand || e.off ? null : e.can ? h("span", { class: "row tight votes" }, vote(e, 1), sum(e), vote(e, -1)) : h("span", { class: "tagged" }, T("Yours"));
    ui.left.replaceChildren(...(s.entries.length ? [h("div", { class: "row list-head" }, sectionTitle(T`Items (${s.entries.length})`), !hand && !alone && h("span", { class: "small note" }, T("Votes are hidden from the others until the spin"))),
      locked ? h("p", { class: "small" }, T`✓ You're ready. Waiting for ${name(s.host)}.`) : !hand && h("p", { class: "muted small" }, alone ? T("Vote as often as you like, up to 5 each way.") : T("Up for a bigger slice, down for a smaller one.")),
      h("ul", { class: "entries" }, s.entries.map(e => row(e, votes(e), handOdds(e), manage(e))))].filter(Boolean)
      : [h("p", { class: "empty" }, T("Nothing here yet. Add the first item, then invite people to add theirs."))]));
    ui.right.replaceChildren();
  }

  function drawSpin() {
    const run = s.runoff, pool = run ? run.map(id => ({ ...s.entries.find(e => e.id === id), w: 1 })) : inPlay;
    const total = pool.reduce((n, e) => n + e.w, 0), may = host || (s.set.spinBy === "any" && mine?.ready), won = s.final && !r.spinning;
    if (!r.spinning) ui.wheel.draw(r.held || s.slices, s.entries);
    ui.controls.classList.toggle("live", r.spinning);
    // The winner has its own box at the top. Here its name stays under the needle, so the button to spin keeps its place.
    if (won) { ui.wheel.land(s.final.e); ui.result.replaceChildren(h("span", { class: "px muted" }, T("Under the needle")), h("strong", { class: [...s.final.text].length > 16 ? "long" : "" }, s.final.text)); }
    else if (!r.spinning) ui.result.replaceChildren(h("span", { class: "px muted" }, run ? T("Runoff: equal odds, and this spin decides") : T("Bigger slice, better odds")), h("strong", {}, run ? T("Sudden death.") : T("All rigged up.")));
    ui.spin.replaceChildren(...[
      s.set.spinBy === "any" && !host && !mine?.ready ? btn(T("I'm ready to spin"), () => send({ t: "ready", on: true }), { class: "main big", "data-key": "ready" }) :
        btn(r.spinning ? T("Spinning…") : run ? (won ? T("Spin the runoff again") : T("Spin the runoff")) : won ? T("Spin again") : T("Spin"), () => send({ t: "spin" }), { class: "main big lever", disabled: r.spinning || !may || pool.length < 2, "data-key": "spin" }),
      !host && s.set.spinBy === "host" && h("p", { class: "small muted" }, T`${name(s.host)} spins in this room.`),
      pool.length < 2 && h("p", { class: "small muted" }, T("Fewer than two items left on the wheel.")),

      host && h("div", { class: "row back" },
        run ? btn(T("Back to the full wheel"), () => send({ t: "runoff", ids: null }), { disabled: r.spinning, "data-key": "full" }) : btn(hand ? T("Back to adding") : T("Back to add and vote"), () => goTo("add"), { disabled: r.spinning, "data-key": "tolist" })),
    ].filter(Boolean));

    const pct = (e) => `${(e.w / total * 100).toFixed(e.w / total < 0.0995 ? 1 : 0)}%`;
    const share = (e) => { const bar = h("i", { class: "scale " + tone(s.entries.findIndex(x => x.id === e.id), three.get(e.id)), "aria-hidden": "true" }); bar.style.setProperty("--share", e.w / total); return [h("span", { class: "odds px" }, pct(e)), bar]; };
    const byOdds = run ? pool : [...s.entries].sort((a, b) => (b.all && !b.won) - (a.all && !a.won) || (b.off || b.won ? 0 : b.w) - (a.off || a.won ? 0 : a.w));
    ui.left.replaceChildren(h("div", { class: "row list-head" }, sectionTitle(run ? T("On the runoff wheel") : T("The list")), btn(T("Save list"), () => saveListDialog(s.entries.map(asItem), s.title, undefined, r.code), { "data-key": "save" })), h("ul", { class: "entries" }, byOdds.map(e => run ? row(s.entries.find(x => x.id === e.id), share(e)) : row(e,
      !hand && !e.off && !e.won && (e.up || e.down) ? h("span", { class: "small muted" }, [e.up && `▲${e.up}`, e.down && `▼${e.down}`].filter(Boolean).join(" ")) : null,
      handOdds(e), e.off || e.won ? h("span", { class: "odds px" }, "–") : share(e), manage(e)))));
    ui.right.replaceChildren(...[results()].filter(Boolean));
  }

  // Which spin it was. Wheels from before the numbers were kept count along the list.
  function numberOf(x) { return x?.n ?? s.spins.indexOf(x) + 1; }

  // The winner of the last spin, every time. Every figure on it comes from the room.
  function drawVerdict() {
    ui.verdict.hidden = !s.final || r.spinning || s.stage !== "spin";
    if (ui.verdict.hidden) return ui.verdict.replaceChildren();
    const e = s.entries.find(x => x.id === s.final.e), last = s.spins.find(x => x.id === s.final.spin) ?? s.spins.findLast(x => x.e === s.final.e), run = last?.run;
    const { share = 0, of = 1, up = 0, down = 0 } = last || {};      // as they were when it won, whatever changed since
    const pct = `${(share * 100).toFixed(share < 0.0995 ? 1 : 0)}%`;
    const line = last?.all && !run ? T`Everyone was in on this one. It had ${pct} of the wheel.` : run ? T`It survived a ${run}-way runoff at equal odds. No excuses.` : !share ? T("The wheel has spoken.") : share > 1.3 / of ? T`You rigged it, and it worked. It had ${pct} of the wheel.` : share < 0.75 / of ? T`Against the odds. It only had ${pct}, and here we are.` : T`It had ${pct} of the wheel. The wheel has spoken.`;
    ui.verdict.replaceChildren(h("section", { class: "verdict", "aria-label": T("The winner") },
      e?.img && h("img", { class: "shot", src: roomPic(e.img), alt: "" }),
      h("p", { class: "top" }, run ? T("Runoff winner, spin") : T("Winning spin"), " ", h("span", { class: "px" }, two(numberOf(last) - 1))),
      h("strong", { class: [...s.final.text].length > 16 ? "long" : "" }, s.final.text),
      h("p", { class: "line" }, h("i", {}, line), up + down > 0 && h("span", { class: "px" }, ` ▲${up} ▼${down}`)),
      e?.link && h("p", {}, linkTo(e.link))));
  }

  // Every spin so far, the newest first. The host can take one out, or make a runoff of the items that won.
  function results() {
    const seen = new Map();
    for (const x of s.spins) { seen.delete(x.e); seen.set(x.e, { e: x.e, text: x.text }); }   // newest last
    const list = [...seen.values()].reverse(), odds = (x) => (x.run ? T("runoff") : x.share ? `${Math.round(x.share * 100)}%` : "");
    const gone = (x) => { const b = btn(T("Remove"), () => {
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = T("Sure?"); setTimeout(() => { delete b.dataset.sure; b.textContent = T("Remove"); }, 4000); return; }
      send({ t: "unspin", id: x.id });
    }, { class: "danger", disabled: r.spinning, "data-key": "u" + x.id, "aria-label": T`Remove this result: ${x.text}` }); return b; };
    const wanted = s.entries.filter(e => e.all && !e.won).map(e => ({ e: e.id, text: e.text })), able = list.filter(x => s.entries.some(e => e.id === x.e && !e.off) && !wanted.some(w => w.e === x.e)), enough = wanted.length + able.length > 1;
    if (!list.length && !(host && !s.runoff && enough)) return null;
    return h("div", { class: "card stack" }, sectionTitle(list.length ? T("Results so far") : T("Narrow it down")),
      list.length > 0 && h("ul", { class: "entries log-of-spins", tabindex: s.spins.length > 5 ? "0" : false }, [...s.spins].reverse().map(x => h("li", {}, h("span", { class: "px muted" }, "#" + numberOf(x)), h("span", { class: "text" }, h("b", {}, x.text), h("span", { class: "small muted" }, [T`${x.by} spun`, odds(x)].filter(Boolean).join(" · "))), host && gone(x)))),
      host && s.entries.some(e => e.won) && btn(T("Put winners back on the wheel"), () => send({ t: "back" }), { "data-key": "back" }),
      host && !s.runoff && wanted.length > 1 && h("p", { class: "small muted" }, T`★ Everyone's in on ${wanted.length} items. Give them their own wheel.`),
      host && !s.runoff && btn(T("Make a runoff wheel"), () => runoffDialog(wanted, able), { disabled: r.spinning || !enough, class: "main", "data-key": "run" }),
      host && !s.runoff && h("p", { class: "small muted" }, T("Can't settle it? Spin 3x, then make a runoff of the winners.")));
  }

  // Everyone in one place, each in a tag of their own: who is here, who is ready, and the way on. The host presses a tag for what can be done with that person.
  function drawSide() {
    const about = (p) => [p.id === s.me && T("you"), p.id === s.host && T("host"), !p.on && T("away"), listing && p.id !== s.host && (p.ready ? T("ready ✓") : p.on && T("not ready"))].filter(Boolean).join(", ");
    ui.side.replaceChildren(...[h("div", { class: "row tight who-here" }, h("h2", { class: "grow" }, T("Who's here")), btn(T("Invite"), inviteDialog, { "data-key": "invite" })),
      h("ul", { class: "people" }, s.people.map(p => { const tag = [h("b", {}, p.name), " ", h("span", { class: "small" }, about(p))];
        return h("li", { class: (p.on ? "" : "away") + (listing && p.id !== s.host && p.ready ? " yes" : "") }, host && p.id !== s.me ? h("button", { type: "button", "aria-haspopup": "dialog", title: T`What to do with ${p.name}`, "data-key": "who" + p.id, onclick: () => personDialog(p) }, tag) : h("span", {}, tag)); })),
      listing && others.length > 0 && h("div", { class: "row tight" }, pie(), h("span", { role: "status" }, T`${others.length - waiting.length} of ${others.length} ready`)),
      listing && h("div", { class: "row tight wayon" }, btn(step.label, () => step.go(), { class: "next grow" + (step.main ? " main" : ""), disabled: !!step.off, "data-key": "go" })),
      listing && host && h("p", { class: "small muted wayon-note" }, inPlay.length < 2 ? T("The wheel needs at least two items.") : hand ? T("This closes the items for everyone and shows the odds.") : T("This ends the voting for everyone and shows the odds.")),
      h("div", { class: "row" }, s.people.some(p => !p.on && p.id !== s.me) && btn(T("I was here before"), hereBeforeDialog, { class: "link" }),
        s.hostGone && !host && btn(T("Take over as host"), () => send({ t: "claim" })))].filter(Boolean));
  }
  function asItem(e) { return { text: e.text, about: e.about, w: hand ? e.hand : undefined, link: e.link, img: e.img ? { room: r.code, id: e.img } : undefined }; }
}

// What a host can do with one person. Both are big steps, so each is asked about again.
function personDialog(p) {
  const sure = (title, text, label, m) => () => openDialog(title, h("p", {}, text), h("div", { class: "row answers" }, btn(T("Cancel"), closeDialog), btn(label, () => { send(m); closeDialog(); }, { class: "main" })));
  openDialog(p.name,
    btn(T("Make host"), sure(T`Make ${p.name} the host?`, T`${p.name} runs the wheel from then on: the settings, closing the vote and the spin. Only ${p.name} can hand it back to you.`, T("Yes, make host"), { t: "host", id: p.id })),
    btn(T("Remove from the wheel"), sure(T`Remove ${p.name}?`, T("Their votes go with them, and the link won't let them back in. Their items stay."), T("Yes, remove"), { t: "kick", id: p.id }), { class: "danger" }));
}

// Items everyone wants come first. With two or more of them, they start as the whole wheel, and past results can be added.
function runoffDialog(wanted, won) {
  const tick = (x, on) => ({ x, box: h("input", { type: "checkbox", checked: on }) }), top = wanted.map(x => tick(x, true)), rest = won.map(x => tick(x, wanted.length < 2)), boxes = [...top, ...rest];
  const group = (title, list) => list.length > 0 && h("div", {}, wanted.length > 0 && h("h3", {}, title), list.map(b => h("label", { class: "check" }, b.box, b.x.text)));
  openDialog(T("Runoff wheel"), h("p", { class: "muted" }, T("What you tick goes on a temporary wheel with equal odds, and its spin decides. The full wheel is kept as it is.")),
    group(T("★ Everyone's in"), top), group(T("Results so far"), rest),
    btn(T("Build the runoff"), () => {
      const ids = boxes.filter(b => b.box.checked).map(b => b.x.e);
      if (ids.length < 2) return toast(T("Tick at least two."));
      send({ t: "runoff", ids }); closeDialog(); room?.ui.stageBox.scrollIntoView({ block: "start" });
    }, { class: "main" }));
}

// Items everyone but their adder voted against, that the host hasn't answered yet.
const votedOut = (s) => (s.me === s.host && s.stage === "spin" && !s.runoff ? s.entries.filter(e => e.out && !e.off && !e.won && !e.keep) : []);
const against = (s, e) => { const by = s.people.find(p => p.id === e.by)?.name; return e.mine || !by ? T("Everyone else voted against it.") : T`Everyone but ${by} voted against it.`; };
const outAnswers = (s, e) => h("div", { class: "row answers" }, btn(T("Keep it"), () => send({ t: "keep", id: e.id }), { "aria-label": T`Keep ${e.text}` }), btn(T("Drop it"), () => send({ t: "bench", id: e.id, off: true }), { class: "main", disabled: s.entries.filter(x => !x.off && !x.won).length < 3, "aria-label": T`Drop ${e.text}` }));
function outDialog() {
  const box = h("div", { class: "stack" });
  openDialog(T("Drop it?"), box);
  dialogDraw = () => {
    const s = room?.s, list = s ? votedOut(s) : [];
    if (!list.length) return closeDialog();
    // The words first, the two answers side by side under them. The last answer closes the box.
    box.replaceChildren(h("p", { class: "small muted" }, s.entries.filter(x => !x.off && !x.won).length < 3 ? T("The wheel needs at least two items.") : T("A dropped item sits this one out, and you can bring it back. “Wheel settings” can do this for you.")),
      ...list.map(e => h("div", { class: "stack drop" }, h("p", {}, h("b", {}, e.text), h("span", { class: "under" }, against(s, e))), outAnswers(s, e))));
  };
  dialogDraw();
}

function mixAnswers() { return [btn(T("Remove them"), () => send({ t: "mix", keep: false }), { class: "main" }), btn(T("Keep them"), () => send({ t: "mix", keep: true }))]; }
function mixDialog() {
  openDialog(T`${room.s.mix.name} joined`, h("p", { class: "lead" }, T("You voted on your own items. Keep those votes?")), h("div", { class: "row" }, ...mixAnswers()),
    h("p", { class: "small muted" }, T("If you keep them, they count once each, and everyone can vote on their own items.")));
  dialogDraw = () => { if (!room?.s?.mix) closeDialog(); };
}

// The controls for a wheel's settings, for this wheel or for new ones. `set(key, value)` is told about each change.
function ruleBoxes(now, set) {
  const on = (key) => (e) => set(key, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  const pick = (key, label, options) => h("label", {}, label, h("select", { onchange: on(key), "data-key": "s" + key }, options.map(([v, t]) => h("option", { value: v, selected: now[key] === v }, t))));
  // On or off is a switch. One of two things is two buttons side by side, both in sight. Only three or more get a menu.
  const tick = (key, label, more) => h("label", { class: "check" }, h("input", { type: "checkbox", role: "switch", checked: now[key], onchange: on(key), "data-key": "s" + key }), h("span", {}, label, more && h("span", { class: "small muted under" }, more)));
  const either = (key, label, options) => h("div", { role: "group", "aria-label": label }, h("span", { class: "lab" }, label), h("div", { class: "either" }, options.map(([v, t]) => btn(t, () => { if (now[key] !== v) set(key, v); }, { "aria-pressed": String(now[key] === v), "data-key": "s" + key + v }))));
  // What only matters while votes set the odds sits under that choice, and goes when the odds are set by hand.
  return [
    either("spinBy", T("Who can spin"), [["host", T("Only the host")], ["any", T("Anyone who's ready")]]),
    tick("dropWinners", T("Take each winner off the wheel after it's picked")),
    either("mode", T("What sets the odds"), [["votes", T("Votes")], ["hand", T("The host, by hand")]]),
    h("div", { class: "stack belongs" }, now.mode === "votes" ? [
      pick("strength", T("How much one vote counts"), [["gentle", T("Gentle: one upvote is 1.5× the share")], ["normal", T("Normal: one upvote doubles the share")], ["strong", T("Strong: one upvote triples the share")]]),
      tick("ownVotes", T("People can vote on their own items too"), T("One vote each, like on anyone else's. On a wheel of your own you always can.")),
      tick("dropOuts", T("Drop an item by itself when everyone else votes against it"))]
      : h("p", { class: "small muted" }, T("Nobody votes. The host sets each item's odds in the list, with − and +.")))];
}
async function startDialog() {
  if (!start) await loadStart();
  const box = h("div", { class: "stack" });
  const save = async (next) => { const was = start; start = { ...start, ...next }; show(); try { ({ start } = await call("prefs", { start })); } catch (e) { start = was; show(); toast(e.message); } };
  const show = () => {
    const focus = document.activeElement?.dataset?.key;
    box.replaceChildren(...ruleBoxes(start, (key, v) => save({ [key]: v })), btn(T("Back to the usual"), () => save({ mode: "votes", strength: "normal", spinBy: "host", ownVotes: false, dropWinners: false, dropOuts: false }), { class: "link" }));
    if (focus) box.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
  };
  openDialog(T("Wheel default settings"), h("p", { class: "muted small" }, T("Every wheel you start begins like this. You can still change each one. Saved as you go.")), box);
  show();
}


// ---- the small print at the bottom; the links themselves are in index.html, so they work without this script ----

[T("About"), T("FAQ"), T("Feedback"), T("For AI"), T("Privacy and terms"), T("Donate"), T("More by the maker")].forEach((text, i) => { $("foot").children[i].textContent = text; });

// ---- getting around ----

const visit = (path) => { if (page) { location.href = path; return; } history.pushState(null, "", path); route(); };
function goHome() { if (page) { location.href = "/"; return; } leaveSocket(); if (location.pathname !== "/") history.pushState(null, "", "/"); if ($("dialog").open) closeDialog(); draw(); refresh().then(() => { if (!room) draw(); }).catch(() => {}); }
function draw() { drawTop(); if (!room) drawHome(); }

async function route() {
  const code = (location.pathname.match(/^\/r\/([a-z2-9]{8})\/?$/i) || [])[1]?.toLowerCase(), link = (location.pathname.match(/^\/f\/([a-z2-9]{12})\/?$/i) || [])[1]?.toLowerCase();
  leaveSocket();
  drawTop();
  if (page) return;
  if (link) return friendPage(link);
  if (!code) { if (location.pathname !== "/") history.replaceState(null, "", "/"); return drawHome(); }
  const way = (location.hash.match(/^#([0-9a-f]{32}|[a-z2-9]{8})$/) || [])[1];
  try {
    // An own link that no longer belongs to anyone works like the invite link.
    const was = way && await call("return", { code, key: way, ask: true }).catch(() => null);
    if (was) return was.mine ? enterRoom(code) : whoseLink(code, way, was);
    const info = await call("room/" + code);
    if (me.name) return enterRoom(code);
    document.title = `${info.title} · ${NAME}`;
    $("main").replaceChildren(h("div", { class: "card stack" }, h("h1", {}, info.title), h("p", { class: "muted" }, T("You're invited to add items and vote. Been here before? Use the same name and you can get your place back, or log in at the top.")),
      form([field(T("Your name"), { name: "name", maxlength: 24, required: true, autocomplete: "nickname" })], T("Join"), async (f) => { me = await call("name", { name: f.name.value }); drawTop(); await enterRoom(code); })));
  } catch (e) {
    $("main").replaceChildren(h("div", { class: "card stack" }, h("h2", {}, T("Can't open that wheel")), h("p", {}, e.message), btn(T("Go to the start page"), goHome, { class: "main" })));
  }
}
addEventListener("popstate", route);
document.addEventListener("visibilitychange", () => { if (!document.hidden && room && room.ws?.readyState > 1) { room.tries = 0; } lookAgain(); });

try { await refresh(); } catch (e) { toast(e.message); }
await route();
