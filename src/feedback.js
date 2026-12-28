// The feedback module, version 2.4, server side (updating: UPDATE.md). It stands on its own: it knows nothing about the site it is in.
// The site says who is there and lends its database; INSTALL.md shows how, and example/server.mjs does it.
//
//   feedback(host, body)   answers the page: the list without a body, an action with one. Returns a Response.
//   claim(db, from, to)    someone's posts and votes now belong to an account (signing up: from and to are the same)
//   forget(db, id)         someone is being deleted, and everything they wrote or voted goes too
//   The last two return prepared statements, to run with the site's own.
//
// host: { db        the database (D1, or anything with the same prepare/bind/first/all/run/batch),
//         me        { id, account, admin }, or null for someone new,
//         guest     async () => ({ id, headers }), makes a nameless guest and the headers that remember them, or null to refuse,
//         place     a scrambled form of the visitor's address, for the limits on people without an account,
//         logins    false if the project has none: then there is one kind of vote, and it orders the list,
//         names     async (ids) => ({ id: name }), optional: what to call people with an account on the desk, for the admin only,
//         github    true if posts are copied to GitHub (feedback-github.js), optional: only so the settings can say so,
//         more      async () => ({…}), optional: anything extra the site wants the admin's page to get }
//
// Rules: a guest's post waits until the admin shows it. A private post only ever goes to its writer and the admin.
// Guests' votes are counted apart from accounts' votes, and never move the list.
// Whatever the admin changes is kept in a log, and can be undone as long as nothing newer changed the same thing. Deleting can't.
// A post under another one (put there by the admin, or added by its writer) lends it all its votes, and keeps its own count.
// The admin can change anyone's words. Everyone sees that it happened; what it said before is kept, for the admin only.
// Tags, statuses, limits and what is switched off: settings.js. The server follows them, not only the page.
// A hub the admin allowed sends its key along in the body, and is then the admin here, for the feedback and nothing else.

import { STANDARD, change, settingsOf } from "./settings.js";

export const VERSION = "2.4";
const ANSWER = 600, ADMIN_TEXT = 2000, TOPIC = 40, GROUPED = 50, SHOWN = 5000, DAY = 86400, LOGGED = 5000, LINES = 20, VOTES_A_DAY = 200;

const now = () => Math.floor(Date.now() / 1000);
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const fail = (error, status = 400, more = {}) => json({ error, ...more }, status);
// One line of text, without control characters or ones that hide or turn around what follows.
const clean = (s, max = ANSWER) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
// Any of the tags, kept as one line of words; none means general, if that is on. had: what the post has already, which may be off by now.
const picked = (set, list, had = "") => set.tags.filter(t => (t.on || had.split(" ").includes(t.id)) && Array.isArray(list) && list.includes(t.id)).map(t => t.id).join(" ");
const tagsOf = (set, list, had) => picked(set, list, had) || (set.tags.some(t => t.id === "general" && t.on) ? "general" : "");
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join("");
// A hub's address: only its start, and only a secure one, except on someone's own computer.
const hubAt = (s) => { try { const u = new URL(String(s)); return u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname)) ? u.origin : ""; } catch { return ""; } };
const movedTo = async (db) => (await db.prepare("SELECT value FROM feedback_settings WHERE name = 'moved'").first("value")) || "";

const COUNTS = ["up", "down", "guestUp", "guestDown"].map((name, i) => `COALESCE(SUM(v.v ${i % 2 ? "<" : ">"} 0 AND v.guest = ${i > 1 ? 1 : 0}), 0) AS ${name}`).join(", ") + ", MAX(-1, MIN(1, COALESCE(SUM(CASE WHEN v.user = ?1 THEN v.v END), 0))) AS my";
// Every vote, with those on what lies under a post counted for that post.
const votesOn = (where = "1") => `WITH votes AS (SELECT COALESCE(NULLIF(d.under, ''), v.post) AS post, v.user, v.v, v.guest
  FROM feedback_votes v LEFT JOIN feedback_desk d ON d.post = v.post WHERE ${where})`;
const POST = `f.id, f.user AS who, f.tags, f.text, f.quiet, f.waiting, f.hidden, f.guest, f.state, f.reply, f.ts, f.user = ?1 AS mine, k.n,
  (SELECT e.text FROM feedback_versions e WHERE e.post = f.id ORDER BY e.rowid LIMIT 1) <> f.text AS edited, EXISTS (SELECT 1 FROM feedback_made m WHERE m.post = f.id) AS made`, OPEN = "f.hidden = 0 AND f.quiet = 0 AND f.waiting = 0";

async function board({ db, me, more, logins, names, github, set }) {
  const admin = !!me?.admin, id = me?.id || "", all = admin ? 1 : 0, moved = await movedTo(db);
  if (moved && !admin) return json({ posts: [], account: !!me?.account, settings: set, moved });
  const rank = !set.votes ? "NULL" : `COALESCE(SUM(CASE WHEN v.guest = 0${set.down ? "" : " AND v.v > 0"} THEN v.v END), 0)`;      // votes that are switched off don't order the list either
  const counted = (p) => (set.votes ? (set.down ? p : { ...p, down: 0, guestDown: 0 }) : { ...p, up: 0, down: 0, guestUp: 0, guestDown: 0 });
  // Its writer isn't told that a post was hidden or archived, only the admin is. Who wrote it goes to the admin alone, and never as their id: it can be what logs them in.
  const writers = new Map();
  const tidy = ({ hidden, guest, archived, topic, under, who, ...p }) => ({ ...counted(p), tags: p.tags.split(" ").filter(Boolean), quiet: !!p.quiet, waiting: !!p.waiting, mine: !!p.mine, pinned: !!p.pinned, edited: !!p.edited, made: !!p.made, ...(admin ? { hidden: !!hidden, guest: !!guest, archived: !!archived, topic, by: writers.set(who, !!guest) && who } : {}) });
  const rows = (await db.prepare(`${votesOn()} SELECT ${POST}, COALESCE(d.pinned, 0) AS pinned, COALESCE(d.archived, 0) AS archived, COALESCE(d.topic, '') AS topic, ${COUNTS}
    FROM feedback f LEFT JOIN feedback_no k ON k.post = f.id LEFT JOIN feedback_desk d ON d.post = f.id LEFT JOIN votes v ON v.post = f.id
    WHERE COALESCE(d.under, '') = '' AND (?2 OR (${OPEN} AND COALESCE(d.archived, 0) = 0) OR f.user = ?1)
    GROUP BY f.id ORDER BY f.waiting DESC, pinned DESC, ${admin ? "" : `${rank} DESC, `}f.ts DESC LIMIT ?3`).bind(id, all, SHOWN).all()).results;      // of more than that, the desk gets the newest
  const posts = rows.map(p => ({ ...tidy(p), more: [] })), at = new Map(posts.map(p => [p.id, p]));
  const below = (await db.prepare(`SELECT ${POST}, d.under, d.topic, ${COUNTS} FROM feedback f LEFT JOIN feedback_no k ON k.post = f.id JOIN feedback_desk d ON d.post = f.id LEFT JOIN feedback_votes v ON v.post = f.id
    WHERE d.under <> '' AND (?2 OR (${OPEN}) OR f.user = ?1) GROUP BY f.id ORDER BY f.ts LIMIT 5000`).bind(id, all).all()).results;
  // What lies under a post goes wherever that post goes. If its writer can't see that post, they still find their own words.
  for (const p of below) { const over = at.get(p.under); if (over) over.more.push(tidy(p)); else if (p.mine) posts.push({ ...tidy(p), more: [] }); }
  if (admin) {
    const known = new Map(posts.flatMap(p => [p, ...p.more]).map(p => [p.id, p]));
    for (const { post, ts, text } of (await db.prepare("SELECT post, ts, text FROM feedback_versions ORDER BY rowid DESC LIMIT 5000").all()).results) {
      const p = known.get(post);
      if (p) (p.versions ||= []).push({ ts, text });
    }
  } else {
    // An entry made from several posts says how many of them are private, and nothing more about those.
    const kept = await db.prepare("SELECT d.under, COUNT(*) AS n FROM feedback f JOIN feedback_desk d ON d.post = f.id JOIN feedback_made m ON m.post = d.under WHERE f.quiet = 1 AND f.user <> ? GROUP BY d.under").bind(id).all();
    for (const { under, n } of kept.results) if (at.has(under)) at.get(under).kept = n;
  }
  if (!admin) return json({ posts, account: !!me?.account, settings: set, ...(logins === false ? { logins } : {}) });
  const called = names ? await names([...writers].filter(([, guest]) => !guest).map(([who]) => who)) : {};
  const short = new Map(await Promise.all([...writers.keys()].map(async (who) => [who, (await sha("writer " + who)).slice(0, 8)])));
  for (const p of posts) for (const x of [p, ...p.more]) x.by = short.get(x.by);
  return json({ posts, account: !!me?.account, settings: set, ...(logins === false ? { logins } : {}), admin, moved, standard: STANDARD, github: !!github, gone: await gone(db), hubs: await hubs(db),
    writers: [...writers].map(([who, guest]) => ({ by: short.get(who), guest, name: guest ? "" : called[who] || "" })), ...await history(db), ...(more ? await more() : {}) });
}
// How many posts were ever deleted: every post got a number, and a number is never given twice.
async function gone(db) {
  const last = await db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'feedback_no'").first("seq").catch(() => null);
  const { most, here } = await db.prepare("SELECT COALESCE(MAX(n), 0) AS most, COUNT(*) AS here FROM feedback_no").first();
  return Math.max(last || 0, most) - here;
}

const hubs = async (db) => (await db.prepare("SELECT substr(hash, 1, 16) AS id, hub, ts FROM feedback_keys ORDER BY ts").all()).results;

// Counted and added in one statement, so many requests at once can't all slip in under the limit.
async function within(db, who, max, seconds) {
  const r = await db.prepare("INSERT INTO feedback_hits (who, ts) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM feedback_hits WHERE who = ?1 AND ts > ?3) < ?4").bind(who, now(), now() - seconds, max).run();
  return r.meta.changes > 0;
}
// An account is limited as itself; everyone else by where they are, or dropping the cookie would start them afresh.
const whose = ({ me, place }) => (me?.account ? "account " + me.id : "place " + place);

const find = (db, id) => db.prepare("SELECT f.id, f.user, f.text, f.quiet, f.tags, f.state, f.reply, f.waiting, f.hidden, k.n, COALESCE(d.pinned, 0) AS pinned, COALESCE(d.archived, 0) AS archived, COALESCE(d.topic, '') AS topic, COALESCE(d.under, '') AS under FROM feedback f LEFT JOIN feedback_no k ON k.post = f.id LEFT JOIN feedback_desk d ON d.post = f.id WHERE f.id = ?").bind(String(id || "")).first();
// A post on the list for everyone: the only kind to vote on, add to or merge into.
const listed = (p) => !!p && !p.quiet && !p.waiting && !p.hidden && !p.archived && !p.under;
// Gives a number to every post that has none yet: the new one, and any that an older copy of this file let in.
export const number = (db) => db.prepare("INSERT INTO feedback_no (post) SELECT id FROM feedback WHERE id NOT IN (SELECT post FROM feedback_no) ORDER BY ts, rowid");
const place = (db, id, { pinned = 0, archived = 0, topic = "", under = "" }) => db.prepare("INSERT INTO feedback_desk (post, pinned, archived, topic, under) VALUES (?, ?, ?, ?, ?) ON CONFLICT (post) DO UPDATE SET pinned = excluded.pinned, archived = excluded.archived, topic = excluded.topic, under = excluded.under").bind(id, pinned ? 1 : 0, archived ? 1 : 0, topic, under);

// Everything about a post that the admin can set, written in one go.
const put = (db, p) => [db.prepare("UPDATE feedback SET state = ?, tags = ?, reply = ?, hidden = ?, waiting = ? WHERE id = ?").bind(p.state, p.tags, p.reply, p.hidden, p.waiting, p.id), place(db, p.id, p)];

// ---- the log ----

// One page of it, the newest first, and how many lines there are in all.
async function history(db, page = 1) {
  const from = Number.isInteger(page) && page > 0 ? (page - 1) * LINES : 0;
  const log = (await db.prepare('SELECT id, ts, n, kind, was, "set", undone FROM feedback_log ORDER BY rowid DESC LIMIT ? OFFSET ?').bind(LINES, from).all()).results.map(l => ({ ...l, was: JSON.parse(l.was), set: JSON.parse(l.set), undone: !!l.undone }));
  return { log, logged: await db.prepare("SELECT COUNT(*) AS n FROM feedback_log").first("n") };
}
// One line in the log: the statements that write it, and the line as the page gets it.
function note(db, p, kind, was, set) {
  const line = { id: newId(), ts: now(), n: p.n, kind, was, set, undone: false };
  return { line, write: [db.prepare('INSERT INTO feedback_log (id, ts, post, n, kind, was, "set") VALUES (?1, ?2, ?3, COALESCE(?4, (SELECT n FROM feedback_no WHERE post = ?3)), ?5, ?6, ?7)').bind(line.id, line.ts, p.id, p.n ?? null, kind, JSON.stringify(was), JSON.stringify(set)),
    db.prepare("DELETE FROM feedback_log WHERE rowid <= (SELECT MAX(rowid) FROM feedback_log) - ?").bind(LOGGED)] };
}
const edits = (db, id) => db.prepare("SELECT COUNT(*) AS n FROM feedback_versions WHERE post = ?").bind(id).first("n");
const stands = (p, set) => !!p && Object.keys(set).every(k => p[k] === set[k]);       // nothing newer touched the same things
// How each kind is undone: the statements, or nothing if it has changed since.
const UNDO = {
  async settings(db, p, { was, set }) {
    const now = await settingsOf(db), same = Object.keys(set).every(k => JSON.stringify(now[k]) === JSON.stringify(set[k]));
    const { settings } = same ? change(now, was) : {};      // through the same rules, so a tag that was added is off again, not gone
    return settings && [keep(db, "settings", JSON.stringify(settings))];
  },
  mark: async (db, p, { was, set }) => stands(p, set) && put(db, { ...p, ...was }),
  async merge(db, p, { was, set: { moved = [], n, ...set } }) {
    if (!stands(p, set) || (was.under && !listed(await find(db, was.under)))) return;
    if (was.under && (await db.prepare("SELECT COUNT(*) AS n FROM feedback_desk WHERE under = ?").bind(p.id).first()).n) return;      // it has posts of its own by now
    return [place(db, p.id, { ...p, ...was }), ...moved.map(id => db.prepare("UPDATE feedback_desk SET under = ? WHERE post = ? AND under = ?").bind(p.id, id, set.under))];
  },
  async edit(db, p, { set }) {
    const last = await db.prepare("SELECT id, text FROM feedback_versions WHERE post = ? ORDER BY rowid DESC LIMIT 1").bind(p?.id || "").first();
    if (last?.id !== set.version || p.text.length !== set.length) return;
    return [db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(last.text, p.id), db.prepare("DELETE FROM feedback_versions WHERE id = ?").bind(last.id)];
  },
  // The entry goes, and what it was made from goes back to where it was. Anything others added to it since stays, on its own.
  async group(db, p, { was }) {
    if (!p || p.under) return;
    return [
      ...was.from.map(w => db.prepare("UPDATE feedback_desk SET under = '', pinned = ?, archived = ? WHERE post = ? AND under = ?").bind(w.pinned, w.archived, w.id, p.id)),
      ...was.from.flatMap(w => w.moved.map(id => db.prepare("UPDATE feedback_desk SET under = ?1 WHERE post = ?2 AND under = ?3 AND EXISTS (SELECT 1 FROM feedback_desk WHERE post = ?1 AND under = '')").bind(w.id, id, p.id))),
      db.prepare("UPDATE feedback_desk SET under = '' WHERE under = ?").bind(p.id),
      ...erase(db, p.id, false),
    ];
  },
  // at: where the piece was in what is left; before and after: whether a space stood there.
  async split(db, p, { set: { id, at, rest = at, before = true, after = false, length, edits: n = 0, state, reply } }) {
    const q = await find(db, id);
    if (!p || p.under || p.text.length !== rest || !stands(q, { state, reply, under: "" }) || q.text.length !== length) return;
    if (await edits(db, p.id) !== n || await edits(db, q.id) !== n) return;
    const whole = p.text.slice(0, at) + (before ? " " : "") + q.text + (after ? " " : "") + p.text.slice(at).trimStart();
    return [db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(whole, p.id), db.prepare("INSERT OR IGNORE INTO feedback_votes (post, user, v, guest) SELECT ?1, user, v, guest FROM feedback_votes WHERE post = ?2").bind(p.id, q.id),
      db.prepare("UPDATE feedback_desk SET under = ? WHERE under = ?").bind(p.id, q.id), ...erase(db, q.id)];
  },
};
const erase = (db, id, log = true) => [
  ...["votes", "desk", "no", "versions", "made", ...(log ? ["log"] : [])].map(t => db.prepare(`DELETE FROM feedback_${t} WHERE post = ?`).bind(id)),
  db.prepare("DELETE FROM feedback WHERE id = ?").bind(id),
];

const keep = (db, name, value) => db.prepare("INSERT INTO feedback_settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").bind(name, value);

const ACTS = {
  async post(host, b) {
    const { db, me, set } = host, text = clean(b.text, set.longest + 1), quiet = b.quiet === true, guest = !me?.account;
    if (!text) return fail("empty");
    if (text.length > set.longest) return fail("too_long", 400, { most: set.longest });
    if (set.tags.some(t => t.on) && !picked(set, b.tags)) return fail("no_tag");      // the writer says what kind it is, nobody guesses
    if (quiet && !set.private) return fail("no_private");      // refused, never made public instead
    const over = b.to ? await find(db, b.to) : null;          // "Send mine under this"
    if (b.to && !listed(over)) return fail("not_found", 404);
    await db.prepare("DELETE FROM feedback_hits WHERE ts < ?").bind(now() - DAY).run();
    if (!await within(db, "wait " + whose(host), 1, set.wait)) return fail("too_soon", 429);
    if (!await within(db, "post " + whose(host), set.aDay, DAY)) return fail("day_full", 429);
    const who = me || await host.guest(), id = newId(), waiting = guest && !quiet && set.guestsWait;
    if (!who) return fail("slow_down", 429);
    await db.batch([db.prepare("INSERT INTO feedback (id, user, guest, tags, text, quiet, waiting, state, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(id, who.id, guest ? 1 : 0, picked(set, b.tags), text, quiet ? 1 : 0, waiting ? 1 : 0, set.start, now()), number(db), ...(over ? [place(db, id, { under: over.id })] : [])]);
    return json({ id, waiting }, 201, who.headers);
  },
  async vote(host, b) {
    const { db, me } = host, p = await find(db, b.id);
    if (!listed(p)) return fail("not_found", 404);
    if (!host.set.votes || (b.v === -1 && !host.set.down)) return fail("no_votes");
    if (p.user === me?.id) return fail("own_post");
    if (!await within(db, "vote " + whose(host), VOTES_A_DAY, DAY)) return fail("slow_down", 429);
    const who = me || await host.guest();
    if (!who) return fail("slow_down", 429);
    // Changing your mind here replaces what you said here and on what lies under it.
    const place = [db.prepare("DELETE FROM feedback_votes WHERE user = ?2 AND (post = ?1 OR post IN (SELECT post FROM feedback_desk WHERE under = ?1))").bind(p.id, who.id)];
    if (b.v === 1 || b.v === -1) place.push(db.prepare("INSERT INTO feedback_votes (post, user, v, guest) VALUES (?, ?, ?, ?)").bind(p.id, who.id, b.v, me?.account || host.logins === false ? 0 : 1));
    await db.batch(place);
    return json(await db.prepare(`${votesOn("v.post = ?2 OR d.under = ?2")} SELECT ${COUNTS} FROM votes v`).bind(who.id, p.id).first(), 200, who.headers);
  },
  // Its writer or the admin, for good. What others put under it stays, on its own again.
  async drop({ db, me }, b) {
    const p = await find(db, b.id);
    if (!p || !me || (p.user !== me.id && !me.admin)) return fail("not_found", 404);
    await db.batch([...erase(db, p.id), db.prepare("UPDATE feedback_desk SET under = '' WHERE under = ?").bind(p.id), ...(me.admin ? note(db, p, "drop", {}, {}).write : [])]);
    return json({ ok: true });
  },
  // The admin's side: where it stands, its tags, an answer, whether others see it, and optionally pinned, archived and a topic. Showing a guest's post is what lets it in.
  async mark({ db, me, set }, b) {
    const p = me?.admin ? await find(db, b.id) : null;
    if (!p) return fail("not_found", 404);
    if (!set.states.some(s => s.id === b.state && (s.on || s.id === p.state))) return fail("bad_request");
    const { pinned = p.pinned, archived = p.archived, topic = p.topic } = b;
    const next = { state: b.state, tags: tagsOf(set, b.tags, p.tags), reply: clean(b.reply), hidden: b.hidden === true && !p.waiting ? 1 : 0, waiting: b.hidden === true && p.waiting ? 1 : 0, pinned: pinned ? 1 : 0, archived: archived ? 1 : 0, topic: clean(topic).slice(0, TOPIC).trim() };
    const changed = Object.keys(next).filter(k => next[k] !== p[k]), only = (from) => Object.fromEntries(changed.map(k => [k, from[k]]));
    if (!changed.length) return json({ ok: true });
    const { line, write } = note(db, p, "mark", only(p), only(next));
    await db.batch([...put(db, { ...p, ...next }), ...write]);
    return json({ ok: true, line });
  },
  // The admin puts one post under another, or takes it out again (without `to`). Nothing is lost: words and votes stay with their own post.
  async merge({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null, over = p && b.to ? await find(db, b.to) : null;
    if (!p || (b.to && (!listed(over) || over.id === p.id))) return fail("not_found", 404);
    const moved = over ? (await db.prepare("SELECT post FROM feedback_desk WHERE under = ?").bind(p.id).all()).results.map(r => r.post) : [], under = over ? over.id : "";
    const { write } = note(db, p, "merge", { under: p.under, pinned: p.pinned, archived: p.archived }, { under, ...(over ? { n: over.n, moved } : {}) });
    await db.batch([place(db, p.id, { topic: p.topic, under }), ...write, ...(over ? [db.prepare("UPDATE feedback_desk SET under = ? WHERE under = ?").bind(over.id, p.id)] : [])]);
    return json({ ok: true });
  },
  // The admin changes the words of a post. What it said before is kept.
  async edit({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null, text = clean(b.text, ADMIN_TEXT + 1), version = newId();
    if (!p || p.under) return fail("not_found", 404);
    if (!text) return fail("empty");
    if (text.length > ADMIN_TEXT) return fail("too_long");
    if (text === p.text) return json({ ok: true });
    const { write } = note(db, p, "edit", {}, { version, length: text.length });
    await db.batch([
      db.prepare("INSERT INTO feedback_versions (id, post, ts, text) VALUES (?, ?, ?, ?)").bind(version, p.id, now(), p.text),
      db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(text, p.id),
      ...write,
    ]);
    return json({ ok: true });
  },
  // The admin writes one entry that stands for several posts. They go under it as they are, with their votes.
  async group({ db, me, set }, b) {
    if (!me?.admin) return fail("not_found", 404);
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))] : [], text = clean(b.text, ADMIN_TEXT + 1), id = newId();
    if (!text) return fail("empty");
    if (text.length > ADMIN_TEXT) return fail("too_long");
    if (ids.length < 2 || ids.length > GROUPED) return fail("bad_request");
    const posts = await Promise.all(ids.map(i => find(db, i)));
    if (posts.some(p => !p || p.under)) return fail("not_found", 404);
    const from = [];
    for (const p of posts) {
      const under = (await db.prepare("SELECT post FROM feedback_desk WHERE under = ?").bind(p.id).all()).results;
      from.push({ id: p.id, pinned: p.pinned, archived: p.archived, moved: under.map(r => r.post) });
    }
    const { write } = note(db, { id }, "group", { from }, { from: posts.map(p => p.n) });
    await db.batch([
      db.prepare("INSERT INTO feedback (id, user, guest, tags, text, state, ts) VALUES (?, ?, 0, ?, ?, ?, ?)").bind(id, me.id, tagsOf(set, b.tags), text, set.start, now()),
      number(db),
      db.prepare("INSERT INTO feedback_made (post) VALUES (?)").bind(id),
      ...posts.flatMap(p => [db.prepare("UPDATE feedback_desk SET under = ? WHERE under = ?").bind(id, p.id), place(db, p.id, { topic: p.topic, under: id })]),
      ...write,
    ]);
    return json({ id }, 201);
  },
  // The admin takes a piece out of a post, from one letter to another, and makes it a post of its own.
  // Every word stays the writer's, and so do both posts; whoever voted for the whole voted for both.
  async split({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null, { from, to } = b, id = newId();
    if (!p || p.under) return fail("not_found", 404);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > p.text.length) return fail("bad_request");
    const piece = p.text.slice(from, to), head = p.text.slice(0, from).trimEnd(), tail = p.text.slice(to).trimStart();
    if (piece !== piece.trim() || !(head || tail)) return fail("bad_request");
    const before = p.text[from - 1] === " ", after = p.text[to] === " ", rest = head + (head && tail && (before || after) ? " " : "") + tail, n = await edits(db, p.id);
    await db.batch([db.prepare("INSERT INTO feedback (id, user, guest, tags, text, quiet, waiting, hidden, state, ts) SELECT ?1, user, guest, tags, ?2, quiet, waiting, hidden, state, ts FROM feedback WHERE id = ?3").bind(id, piece, p.id), number(db),
      db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(rest, p.id),
      db.prepare("INSERT INTO feedback_versions (id, post, ts, text) SELECT lower(hex(randomblob(8))), ?1, ts, text FROM feedback_versions WHERE post = ?2 ORDER BY rowid").bind(id, p.id),
      db.prepare("INSERT INTO feedback_votes (post, user, v, guest) SELECT ?1, user, v, guest FROM feedback_votes WHERE post = ?2").bind(id, p.id),
      place(db, id, { archived: p.archived, topic: p.topic }), ...note(db, p, "split", {}, { id, at: head.length, rest: rest.length, before, after, length: piece.length, edits: n, state: p.state, reply: "" }).write]);
    return json({ id });
  },
  // The admin changes settings: only those that are sent. They come back as saved, so a new tag has its id.
  async settings({ db, me, set }, b) {
    if (!me?.admin) return fail("not_found", 404);
    const { settings, why } = change(set, b.settings);
    if (why) return fail("bad_settings", 400, { why });
    const changed = Object.keys(settings).filter(k => JSON.stringify(settings[k]) !== JSON.stringify(set[k])), only = (from) => Object.fromEntries(changed.map(k => [k, from[k]]));
    if (changed.length) await db.batch([keep(db, "settings", JSON.stringify(settings)), ...note(db, { id: "", n: null }, "settings", only(set), only(settings)).write]);
    return json({ settings });
  },
  // Another page of the log.
  async log({ db, me }, b) { return me?.admin ? json(await history(db, b.page)) : fail("not_found", 404); },
  // Which version answers here. Anyone may ask: a hub does, before it has a key.
  hello: async () => json({ module: VERSION }),
  // The admin lets a hub in. The hub made the key and only sends its scrambled form, so the key itself never comes through the browser.
  async allow({ db, me, hub }, b) {
    const at = hubAt(b.hub);
    if (!me?.admin || hub) return fail("not_found", 404);
    if (!at || !/^[0-9a-f]{64}$/.test(b.hash)) return fail("bad_request");
    await db.prepare("INSERT OR REPLACE INTO feedback_keys (hash, hub, user, ts) VALUES (?, ?, ?, ?)").bind(b.hash, at, me.id, now()).run();
    return json({ ok: true });
  },
  // Takes a key back: the hub its own, the admin any.
  async unkey({ db, me, hub }, b) {
    if (!me?.admin) return fail("not_found", 404);
    await db.prepare("DELETE FROM feedback_keys WHERE substr(hash, 1, 16) = ?").bind(hub ? hub.id : String(b.id || "")).run();
    return json({ ok: true });
  },
  // Everything, for moving to a hub. Without the scrambled addresses, the keys and the GitHub list.
  async export({ db, me, set }) {
    if (!me?.admin) return fail("not_found", 404);
    const out = {}; for (const t of ["feedback", "feedback_votes", "feedback_desk", "feedback_no", "feedback_log", "feedback_versions", "feedback_made"]) out[t] = (await db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()).results;
    // The highest number ever given, so a deleted post's number isn't used again. Not every database lets us read it; then the highest one still here has to do.
    const last = await db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'feedback_no'").first("seq").catch(() => null);
    return json({ module: VERSION, admin: me.id, settings: set, tables: out, last: last || 0 });
  },
  // Closes this copy and says where it went, or opens it again. Nothing in it changes.
  async moved({ db, me, hub }, b) {
    if (!me?.admin) return fail("not_found", 404);
    if (b.to && (!hub || hubAt(b.to) !== hub.at)) return fail("bad_request");      // only a hub, and only to itself
    await keep(db, "moved", b.to ? new URL(b.to).href : "").run();
    return json({ ok: true });
  },
  // Takes back one line of the log.
  async undo({ db, me }, b) {
    const l = me?.admin ? await db.prepare('SELECT id, post, kind, was, "set" FROM feedback_log WHERE id = ? AND undone = 0').bind(String(b.id || "")).first() : null;
    if (!l) return fail("not_found", 404);
    const back = await UNDO[l.kind]?.(db, await find(db, l.post), { was: JSON.parse(l.was), set: JSON.parse(l.set) });
    if (!back) return fail("changed_since", 409);
    await db.batch([...back, db.prepare("UPDATE feedback_log SET undone = 1 WHERE id = ?").bind(l.id)]);
    return json({ ok: true });
  },
};

export async function feedback(host, body) {
  const { db } = host;
  if (body?.key !== undefined) {
    const k = await db.prepare("SELECT hash, hub, user FROM feedback_keys WHERE hash = ?").bind(await sha(String(body.key))).first();
    if (!k) return fail("bad_key", 403);
    host = { ...host, me: { id: k.user, account: true, admin: true }, hub: { id: k.hash.slice(0, 16), at: k.hub } };
    if (body.do === "list") body = undefined;
  }
  host = { ...host, set: await settingsOf(db) };
  if (body === undefined) return board(host);
  if (!body || !Object.hasOwn(ACTS, body.do)) return fail("not_found", 404);
  if (!["hello", "moved", "unkey", "export", "log"].includes(body.do) && await movedTo(db)) return fail("moved", 409);      // two copies that both change would never agree again
  return ACTS[body.do](host, body);
}

// A vote the account already had wins, and nobody keeps a vote on what is now their own post.
export const claim = (db, from, to) => [
  db.prepare("UPDATE feedback SET user = ?2, guest = 0 WHERE user = ?1").bind(from, to),
  db.prepare("UPDATE OR IGNORE feedback_votes SET user = ?2, guest = 0 WHERE user = ?1").bind(from, to),
  db.prepare("DELETE FROM feedback_votes WHERE (user = ?1 AND ?1 <> ?2) OR (user = ?2 AND post IN (SELECT id FROM feedback WHERE user = ?2))").bind(from, to),
];
export const forget = (db, id) => [
  db.prepare("DELETE FROM feedback_keys WHERE user = ?").bind(id),
  db.prepare("UPDATE feedback_desk SET under = '' WHERE under IN (SELECT id FROM feedback WHERE user = ?)").bind(id),
  ...["desk", "no", "log", "versions", "made"].map(t => db.prepare(`DELETE FROM feedback_${t} WHERE post IN (SELECT id FROM feedback WHERE user = ?)`).bind(id)),
  db.prepare("DELETE FROM feedback_votes WHERE user = ?1 OR post IN (SELECT id FROM feedback WHERE user = ?1)").bind(id),
  db.prepare("DELETE FROM feedback WHERE user = ?").bind(id),
];
