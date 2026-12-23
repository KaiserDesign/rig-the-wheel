// The feedback module, server side. It stands on its own: it knows nothing about the site it is in.
// The site says who is there and lends its database; see INSTALL.md in the module, or `say` in worker.js here.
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
//         more      async () => ({…}), optional: anything extra the site wants the admin's page to get }
//
// Rules: a guest's post waits until the admin shows it. A private post only ever goes to its writer and the admin.
// Guests' votes are counted apart from accounts' votes, and never move the list.

export const STATES = ["unreviewed", "interested", "planned", "doing", "done", "declined"], TAGS = ["idea", "problem", "review", "general"];
const TEXT = 600, SHOWN = 200, DAY = 86400, POSTS_A_DAY = 10, SECONDS_BETWEEN = 60, VOTES_A_DAY = 200;

const now = () => Math.floor(Date.now() / 1000);
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
const fail = (error, status = 400) => json({ error }, status);
// One line of text, without control characters or ones that hide or turn around what follows.
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, TEXT).trim();
// Any of the tags, kept as one line of words; none means general.
const tagsOf = (list) => TAGS.filter(t => Array.isArray(list) && list.includes(t)).join(" ") || "general";

const COUNTS = ["up", "down", "guestUp", "guestDown"].map((name, i) => `COALESCE(SUM(v.v ${i % 2 ? "<" : ">"} 0 AND v.guest = ${i > 1 ? 1 : 0}), 0) AS ${name}`).join(", ") + ", COALESCE(MAX(CASE WHEN v.user = ?1 THEN v.v END), 0) AS my";

async function board({ db, me, more }) {
  const admin = !!me?.admin;
  const rows = (await db.prepare(`SELECT f.id, f.tags, f.text, f.quiet, f.waiting, f.hidden, f.guest, f.state, f.reply, f.ts, f.user = ?1 AS mine, ${COUNTS}
    FROM feedback f LEFT JOIN feedback_votes v ON v.post = f.id
    WHERE ?2 OR (f.hidden = 0 AND f.quiet = 0 AND f.waiting = 0) OR f.user = ?1
    GROUP BY f.id ORDER BY f.waiting DESC, COALESCE(SUM(CASE WHEN v.guest = 0 THEN v.v END), 0) DESC, f.ts DESC LIMIT ?3`).bind(me?.id || "", admin ? 1 : 0, admin ? 5000 : SHOWN).all()).results;
  // Its writer isn't told that a post was hidden, only the admin is.
  const posts = rows.map(({ hidden, guest, ...p }) => ({ ...p, tags: p.tags.split(" "), quiet: !!p.quiet, waiting: !!p.waiting, mine: !!p.mine, ...(admin ? { hidden: !!hidden, guest: !!guest } : {}) }));
  return json({ posts, account: !!me?.account, ...(admin ? { admin, ...(more ? await more() : {}) } : {}) });
}

// Counted and added in one statement, so many requests at once can't all slip in under the limit.
async function within(db, who, max, seconds) {
  const r = await db.prepare("INSERT INTO feedback_hits (who, ts) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM feedback_hits WHERE who = ?1 AND ts > ?3) < ?4").bind(who, now(), now() - seconds, max).run();
  return r.meta.changes > 0;
}
// An account is limited as itself; everyone else by where they are, or dropping the cookie would start them afresh.
const whose = ({ me, place }) => (me?.account ? "account " + me.id : "place " + place);

const find = (db, id) => db.prepare("SELECT id, user, quiet, waiting, hidden FROM feedback WHERE id = ?").bind(String(id || "")).first();

const ACTS = {
  async post(host, b) {
    const { db, me } = host, text = clean(b.text), quiet = b.quiet === true, guest = !me?.account;
    if (!text) return fail("empty");
    await db.prepare("DELETE FROM feedback_hits WHERE ts < ?").bind(now() - DAY).run();
    if (!await within(db, "wait " + whose(host), 1, SECONDS_BETWEEN)) return fail("too_soon", 429);
    if (!await within(db, "post " + whose(host), POSTS_A_DAY, DAY)) return fail("day_full", 429);
    const who = me || await host.guest(), id = newId(), waiting = guest && !quiet;
    if (!who) return fail("slow_down", 429);
    await db.prepare("INSERT INTO feedback (id, user, guest, tags, text, quiet, waiting, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, who.id, guest ? 1 : 0, tagsOf(b.tags), text, quiet ? 1 : 0, waiting ? 1 : 0, now()).run();
    return json({ id, waiting }, 201, who.headers);
  },
  async vote(host, b) {
    const { db, me } = host, p = await find(db, b.id);
    if (!p || p.quiet || p.waiting || p.hidden) return fail("not_found", 404);
    if (p.user === me?.id) return fail("own_post");
    if (!await within(db, "vote " + whose(host), VOTES_A_DAY, DAY)) return fail("slow_down", 429);
    const who = me || await host.guest();
    if (!who) return fail("slow_down", 429);
    if (b.v === 1 || b.v === -1) await db.prepare("INSERT INTO feedback_votes (post, user, v, guest) VALUES (?, ?, ?, ?) ON CONFLICT (post, user) DO UPDATE SET v = excluded.v, guest = excluded.guest").bind(p.id, who.id, b.v, me?.account ? 0 : 1).run();
    else await db.prepare("DELETE FROM feedback_votes WHERE post = ? AND user = ?").bind(p.id, who.id).run();
    return json(await db.prepare(`SELECT ${COUNTS} FROM feedback_votes v WHERE v.post = ?2`).bind(who.id, p.id).first(), 200, who.headers);
  },
  // Its writer or the admin, for good.
  async drop({ db, me }, b) {
    const p = await find(db, b.id);
    if (!p || !me || (p.user !== me.id && !me.admin)) return fail("not_found", 404);
    await db.batch([db.prepare("DELETE FROM feedback_votes WHERE post = ?").bind(p.id), db.prepare("DELETE FROM feedback WHERE id = ?").bind(p.id)]);
    return json({ ok: true });
  },
  // The admin's side: where it stands, its tags, an answer, and whether others see it. Showing a guest's post is what lets it in.
  async mark({ db, me }, b) {
    const p = me?.admin ? await find(db, b.id) : null;
    if (!p) return fail("not_found", 404);
    if (!STATES.includes(b.state)) return fail("bad_request");
    await db.prepare("UPDATE feedback SET state = ?, tags = ?, reply = ?, hidden = ?, waiting = ? WHERE id = ?").bind(b.state, tagsOf(b.tags), clean(b.reply), b.hidden === true && !p.waiting ? 1 : 0, b.hidden === true && p.waiting ? 1 : 0, p.id).run();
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
  db.prepare("DELETE FROM feedback_votes WHERE user = ?1 OR post IN (SELECT id FROM feedback WHERE user = ?1)").bind(id),
  db.prepare("DELETE FROM feedback WHERE user = ?").bind(id),
];
