// The feedback module, server side. It stands on its own: it knows nothing about the site it is in.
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
//         more      async () => ({…}), optional: anything extra the site wants the admin's page to get }
//
// Rules: a guest's post waits until the admin shows it. A private post only ever goes to its writer and the admin.
// Guests' votes are counted apart from accounts' votes, and never move the list.
// Whatever the admin changes is kept in a log, and can be undone as long as nothing newer changed the same thing. Deleting can't.
// A post under another one (merged by the admin, or added by its writer) lends it its votes, and each person still counts once.

export const STATES = ["unreviewed", "interested", "planned", "doing", "done", "declined"], TAGS = ["idea", "problem", "review", "general"];
const TEXT = 600, TOPIC = 40, SHOWN = 200, DAY = 86400, LOGGED = 500, POSTS_A_DAY = 10, SECONDS_BETWEEN = 60, VOTES_A_DAY = 200;

const now = () => Math.floor(Date.now() / 1000);
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const fail = (error, status = 400) => json({ error }, status);
// One line of text, without control characters or ones that hide or turn around what follows.
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, TEXT).trim();
// Any of the tags, kept as one line of words; none means general.
const tagsOf = (list) => TAGS.filter(t => Array.isArray(list) && list.includes(t)).join(" ") || "general";

const COUNTS = ["up", "down", "guestUp", "guestDown"].map((name, i) => `COALESCE(SUM(v.v ${i % 2 ? "<" : ">"} 0 AND v.guest = ${i > 1 ? 1 : 0}), 0) AS ${name}`).join(", ") + ", COALESCE(MAX(CASE WHEN v.user = ?1 THEN v.v END), 0) AS my";
// One vote per person and post, with what lies under a post counted for it. A vote on the post itself goes before one on something under it.
const votesOn = (where = "1") => `WITH votes AS (SELECT * FROM (SELECT COALESCE(NULLIF(d.under, ''), v.post) AS post, v.user, v.v, v.guest,
  ROW_NUMBER() OVER (PARTITION BY COALESCE(NULLIF(d.under, ''), v.post), v.user ORDER BY COALESCE(d.under, '') <> '', v.v DESC) AS n
  FROM feedback_votes v LEFT JOIN feedback_desk d ON d.post = v.post WHERE ${where}) WHERE n = 1)`;
const POST = "f.id, f.tags, f.text, f.quiet, f.waiting, f.hidden, f.guest, f.state, f.reply, f.ts, f.user = ?1 AS mine, k.n", OPEN = "f.hidden = 0 AND f.quiet = 0 AND f.waiting = 0";

async function board({ db, me, more, logins }) {
  const admin = !!me?.admin, id = me?.id || "", all = admin ? 1 : 0;
  // Its writer isn't told that a post was hidden or archived, only the admin is.
  const tidy = ({ hidden, guest, archived, topic, under, ...p }) => ({ ...p, tags: p.tags.split(" "), quiet: !!p.quiet, waiting: !!p.waiting, mine: !!p.mine, pinned: !!p.pinned, ...(admin ? { hidden: !!hidden, guest: !!guest, archived: !!archived, topic } : {}) });
  const rows = (await db.prepare(`${votesOn()} SELECT ${POST}, COALESCE(d.pinned, 0) AS pinned, COALESCE(d.archived, 0) AS archived, COALESCE(d.topic, '') AS topic, ${COUNTS}
    FROM feedback f LEFT JOIN feedback_no k ON k.post = f.id LEFT JOIN feedback_desk d ON d.post = f.id LEFT JOIN votes v ON v.post = f.id AND v.user <> f.user
    WHERE COALESCE(d.under, '') = '' AND (?2 OR (${OPEN} AND COALESCE(d.archived, 0) = 0) OR f.user = ?1)
    GROUP BY f.id ORDER BY f.waiting DESC, pinned DESC, COALESCE(SUM(CASE WHEN v.guest = 0 THEN v.v END), 0) DESC, f.ts DESC LIMIT ?3`).bind(id, all, admin ? 5000 : SHOWN).all()).results;
  const posts = rows.map(p => ({ ...tidy(p), more: [] })), at = new Map(posts.map(p => [p.id, p]));
  const below = (await db.prepare(`SELECT ${POST}, d.under, d.topic, 0 AS up, 0 AS down, 0 AS guestUp, 0 AS guestDown, 0 AS my FROM feedback f LEFT JOIN feedback_no k ON k.post = f.id JOIN feedback_desk d ON d.post = f.id
    WHERE d.under <> '' AND (?2 OR (${OPEN}) OR f.user = ?1) ORDER BY f.ts LIMIT 5000`).bind(id, all).all()).results;
  // What lies under a post goes wherever that post goes. If its writer can't see that post, they still find their own words.
  for (const p of below) { const over = at.get(p.under); if (over) over.more.push(tidy(p)); else if (p.mine) posts.push({ ...tidy(p), more: [] }); }
  return json({ posts, account: !!me?.account, ...(logins === false ? { logins } : {}), ...(admin ? { admin, log: await history(db), ...(more ? await more() : {}) } : {}) });
}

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

const history = async (db) => (await db.prepare('SELECT id, ts, n, kind, was, "set", undone FROM feedback_log ORDER BY rowid DESC LIMIT 100').all()).results.map(l => ({ ...l, was: JSON.parse(l.was), set: JSON.parse(l.set), undone: !!l.undone }));
// One line in the log: the statements that write it, and the line as the page gets it.
function note(db, p, kind, was, set) {
  const line = { id: newId(), ts: now(), n: p.n, kind, was, set, undone: false };
  return { line, write: [db.prepare('INSERT INTO feedback_log (id, ts, post, n, kind, was, "set") VALUES (?, ?, ?, ?, ?, ?, ?)').bind(line.id, line.ts, p.id, p.n, kind, JSON.stringify(was), JSON.stringify(set)),
    db.prepare("DELETE FROM feedback_log WHERE rowid <= (SELECT MAX(rowid) FROM feedback_log) - ?").bind(LOGGED)] };
}
const stands = (p, set) => !!p && Object.keys(set).every(k => p[k] === set[k]);       // nothing newer touched the same things
// How each kind is undone: the statements, or nothing if it has changed since.
const UNDO = {
  mark: async (db, p, { was, set }) => stands(p, set) && put(db, { ...p, ...was }),
  async merge(db, p, { was, set: { moved = [], n, ...set } }) {
    if (!stands(p, set) || (was.under && !listed(await find(db, was.under)))) return;
    if (was.under && (await db.prepare("SELECT COUNT(*) AS n FROM feedback_desk WHERE under = ?").bind(p.id).first()).n) return;      // it has posts of its own by now
    return [place(db, p.id, { ...p, ...was }), ...moved.map(id => db.prepare("UPDATE feedback_desk SET under = ? WHERE post = ? AND under = ?").bind(p.id, id, set.under))];
  },
  async split(db, p, { set }) {
    const q = await find(db, set.id);
    if (!p || p.under || p.text.length !== set.at || !stands(q, { state: set.state, reply: set.reply, under: "" }) || q.text.length !== set.length) return;
    return [db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(p.text + " " + q.text, p.id), db.prepare("INSERT OR IGNORE INTO feedback_votes (post, user, v, guest) SELECT ?1, user, v, guest FROM feedback_votes WHERE post = ?2").bind(p.id, q.id),
      db.prepare("UPDATE feedback_desk SET under = ? WHERE under = ?").bind(p.id, q.id), ...erase(db, q.id)];
  },
};
const erase = (db, id) => ["DELETE FROM feedback_votes WHERE post = ?", "DELETE FROM feedback_desk WHERE post = ?", "DELETE FROM feedback_no WHERE post = ?", "DELETE FROM feedback_log WHERE post = ?", "DELETE FROM feedback WHERE id = ?"].map(q => db.prepare(q).bind(id));

const ACTS = {
  async post(host, b) {
    const { db, me } = host, text = clean(b.text), quiet = b.quiet === true, guest = !me?.account;
    if (!text) return fail("empty");
    const over = b.to ? await find(db, b.to) : null;          // "Add to this"
    if (b.to && !listed(over)) return fail("not_found", 404);
    await db.prepare("DELETE FROM feedback_hits WHERE ts < ?").bind(now() - DAY).run();
    if (!await within(db, "wait " + whose(host), 1, SECONDS_BETWEEN)) return fail("too_soon", 429);
    if (!await within(db, "post " + whose(host), POSTS_A_DAY, DAY)) return fail("day_full", 429);
    const who = me || await host.guest(), id = newId(), waiting = guest && !quiet;
    if (!who) return fail("slow_down", 429);
    await db.batch([db.prepare("INSERT INTO feedback (id, user, guest, tags, text, quiet, waiting, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, who.id, guest ? 1 : 0, tagsOf(b.tags), text, quiet ? 1 : 0, waiting ? 1 : 0, now()), number(db), ...(over ? [place(db, id, { under: over.id })] : [])]);
    return json({ id, waiting }, 201, who.headers);
  },
  async vote(host, b) {
    const { db, me } = host, p = await find(db, b.id);
    if (!listed(p)) return fail("not_found", 404);
    if (p.user === me?.id) return fail("own_post");
    if (!await within(db, "vote " + whose(host), VOTES_A_DAY, DAY)) return fail("slow_down", 429);
    const who = me || await host.guest();
    if (!who) return fail("slow_down", 429);
    if (b.v === 1 || b.v === -1) await db.prepare("INSERT INTO feedback_votes (post, user, v, guest) VALUES (?, ?, ?, ?) ON CONFLICT (post, user) DO UPDATE SET v = excluded.v, guest = excluded.guest").bind(p.id, who.id, b.v, me?.account || host.logins === false ? 0 : 1).run();
    else await db.prepare("DELETE FROM feedback_votes WHERE user = ?2 AND (post = ?1 OR post IN (SELECT post FROM feedback_desk WHERE under = ?1))").bind(p.id, who.id).run();
    return json(await db.prepare(`${votesOn("v.post = ?2 OR d.under = ?2")} SELECT ${COUNTS} FROM votes v WHERE v.user <> ?3`).bind(who.id, p.id, p.user).first(), 200, who.headers);
  },
  // Its writer or the admin, for good. What others put under it stays, on its own again.
  async drop({ db, me }, b) {
    const p = await find(db, b.id);
    if (!p || !me || (p.user !== me.id && !me.admin)) return fail("not_found", 404);
    await db.batch([...erase(db, p.id), db.prepare("UPDATE feedback_desk SET under = '' WHERE under = ?").bind(p.id), ...(me.admin ? note(db, p, "drop", {}, {}).write : [])]);
    return json({ ok: true });
  },
  // The admin's side: where it stands, its tags, an answer, whether others see it, and optionally pinned, archived and a topic. Showing a guest's post is what lets it in.
  async mark({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null;
    if (!p) return fail("not_found", 404);
    if (!STATES.includes(b.state)) return fail("bad_request");
    const { pinned = p.pinned, archived = p.archived, topic = p.topic } = b;
    const next = { state: b.state, tags: tagsOf(b.tags), reply: clean(b.reply), hidden: b.hidden === true && !p.waiting ? 1 : 0, waiting: b.hidden === true && p.waiting ? 1 : 0, pinned: pinned ? 1 : 0, archived: archived ? 1 : 0, topic: clean(topic).slice(0, TOPIC).trim() };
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
  // The admin cuts one post in two at a space. Every word stays the writer's, and so do both posts; whoever voted for the whole voted for both.
  async split({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null, at = b.at, id = newId();
    if (!p || p.under) return fail("not_found", 404);
    if (!Number.isInteger(at) || at < 1 || at > p.text.length - 2 || p.text[at] !== " ") return fail("bad_request");
    await db.batch([db.prepare("INSERT INTO feedback (id, user, guest, tags, text, quiet, waiting, hidden, state, ts) SELECT ?1, user, guest, tags, ?2, quiet, waiting, hidden, state, ts FROM feedback WHERE id = ?3").bind(id, p.text.slice(at + 1), p.id), number(db),
      db.prepare("UPDATE feedback SET text = ? WHERE id = ?").bind(p.text.slice(0, at), p.id),
      db.prepare("INSERT INTO feedback_votes (post, user, v, guest) SELECT ?1, user, v, guest FROM feedback_votes WHERE post = ?2").bind(id, p.id),
      place(db, id, { archived: p.archived, topic: p.topic }), ...note(db, p, "split", {}, { id, at, length: p.text.length - at - 1, state: p.state, reply: "" }).write]);
    return json({ id });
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
  if (body === undefined) return board(host);
  return body && Object.hasOwn(ACTS, body.do) ? ACTS[body.do](host, body) : fail("not_found", 404);
}

// A vote the account already had wins, and nobody keeps a vote on what is now their own post.
export const claim = (db, from, to) => [
  db.prepare("UPDATE feedback SET user = ?2, guest = 0 WHERE user = ?1").bind(from, to),
  db.prepare("UPDATE OR IGNORE feedback_votes SET user = ?2, guest = 0 WHERE user = ?1").bind(from, to),
  db.prepare("DELETE FROM feedback_votes WHERE (user = ?1 AND ?1 <> ?2) OR (user = ?2 AND post IN (SELECT id FROM feedback WHERE user = ?2))").bind(from, to),
];
export const forget = (db, id) => [
  db.prepare("UPDATE feedback_desk SET under = '' WHERE under IN (SELECT id FROM feedback WHERE user = ?)").bind(id),
  ...["desk", "no", "log"].map(t => db.prepare(`DELETE FROM feedback_${t} WHERE post IN (SELECT id FROM feedback WHERE user = ?)`).bind(id)),
  db.prepare("DELETE FROM feedback_votes WHERE user = ?1 OR post IN (SELECT id FROM feedback WHERE user = ?1)").bind(id),
  db.prepare("DELETE FROM feedback WHERE user = ?").bind(id),
];
