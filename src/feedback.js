// The feedback board: anyone can post, people with an account vote, everyone sees the same list, and the maker answers.
// A guest's post waits until the maker lets it onto the list. A private post only ever goes to its writer and the maker.
// The maker is whoever is in the `owners` table (DEPLOY.md), by account and not by username, which can change hands.
import { clean } from "./room.js";
import { fail, json, limited, now, rand } from "./common.js";

const TAGS = ["idea", "problem", "review", "general"], STATES = ["open", "planned", "done", "declined"], TEXT = 600, SHOWN = 200, DAY = 86400;

// Any of the tags, kept as one line of words; none means general.
const tagsOf = (list) => TAGS.filter(t => Array.isArray(list) && list.includes(t)).join(" ") || "general";
const isOwner = async (env, u) => !!u?.login && !!await env.DB.prepare("SELECT 1 FROM owners WHERE user = ?").bind(u.id).first();

export async function board(env, u) {
  const me = u?.id || "", owner = await isOwner(env, u);
  const rows = (await env.DB.prepare(`SELECT f.id, f.tags, f.text, f.quiet, f.waiting, f.hidden, f.state, f.reply, f.ts, f.user = ?1 AS mine,
      COALESCE(SUM(v.v > 0), 0) AS up, COALESCE(SUM(v.v < 0), 0) AS down, COALESCE(MAX(CASE WHEN v.user = ?1 THEN v.v END), 0) AS my
    FROM feedback f LEFT JOIN feedback_votes v ON v.post = f.id
    WHERE ?2 OR (f.hidden = 0 AND f.quiet = 0 AND f.waiting = 0) OR f.user = ?1
    GROUP BY f.id ORDER BY f.waiting DESC, COALESCE(SUM(v.v), 0) DESC, f.ts DESC LIMIT ?3`).bind(me, owner ? 1 : 0, owner ? 5000 : SHOWN).all()).results;
  // Its writer isn't told that a post was hidden, only the maker is.
  const posts = rows.map(({ hidden, ...p }) => ({ ...p, tags: p.tags.split(" "), quiet: !!p.quiet, waiting: !!p.waiting, mine: !!p.mine, ...(owner ? { hidden: !!hidden } : {}) }));
  return json({ posts, votes: !!u?.login, ...(owner ? { owner, people: await numbers(env) } : {}) });
}

// Rough numbers from what the app keeps anyway, so nobody is followed around to make them.
async function numbers(env) {
  const since = (days) => now() - days * DAY, one = (sql, days) => env.DB.prepare(sql).bind(since(days));
  const NEW = "SELECT COUNT(*) AS n FROM users WHERE created > ?", BACK = `SELECT COUNT(DISTINCT v.user) AS n FROM visits v JOIN users u ON u.id = v.user WHERE v.ts > ? AND v.ts > u.created + ${DAY}`, WHEELS = "SELECT COUNT(DISTINCT room) AS n FROM visits WHERE ts > ?";
  const r = (await env.DB.batch([7, 30].flatMap(d => [NEW, BACK, WHEELS].map(sql => one(sql, d))))).map(x => x.results[0].n);
  return [7, 30].map((days, i) => ({ days, fresh: r[i * 3], back: r[i * 3 + 1], wheels: r[i * 3 + 2] }));
}

// `guest` makes a nameless guest for someone who has never been here, and returns { id, headers } with their cookie.
// Only a few an hour from one address, or a script could fill the maker's pile.
const someone = async (req, env, u, guest) => (u ? { id: u.id } : await limited(req, env, "feedback-new", 10) ? null : guest());

export async function feedback(req, env, u, b, guest) {
  const act = Object.hasOwn(ACTS, b.do) ? ACTS[b.do] : null;
  return act ? act(req, env, u, b, guest) : fail("not_found", 404);
}

const post = (env, id) => env.DB.prepare("SELECT id, user, quiet, waiting, hidden FROM feedback WHERE id = ?").bind(String(id || "")).first();

const ACTS = {
  async post(req, env, u, b, guest) {
    const text = clean(b.text, TEXT);
    if (!text) return fail("empty");
    if (await limited(req, env, "feedback", 10)) return fail("slow_down", 429);
    const who = await someone(req, env, u, guest), id = rand(8), waiting = !u?.login && b.quiet !== true;
    if (!who) return fail("slow_down", 429);
    await env.DB.prepare("INSERT INTO feedback (id, user, tags, text, quiet, waiting, ts) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, who.id, tagsOf(b.tags), text, b.quiet === true ? 1 : 0, waiting ? 1 : 0, now()).run();
    return json({ id, waiting }, 201, who.headers);
  },
  // One vote per account, which is why it takes one.
  async vote(req, env, u, b) {
    if (!u?.login) return fail("login", 403);
    const p = await post(env, b.id);
    if (!p || p.quiet || p.waiting || p.hidden) return fail("not_found", 404);
    if (p.user === u.id) return fail("own_post");
    if (await limited(req, env, "feedback-vote", 200)) return fail("slow_down", 429);
    if (b.v === 1 || b.v === -1) await env.DB.prepare("INSERT INTO feedback_votes (post, user, v) VALUES (?, ?, ?) ON CONFLICT (post, user) DO UPDATE SET v = excluded.v").bind(p.id, u.id, b.v).run();
    else await env.DB.prepare("DELETE FROM feedback_votes WHERE post = ? AND user = ?").bind(p.id, u.id).run();
    return json({ ok: true });
  },
  // Its writer or the maker, for good.
  async drop(req, env, u, b) {
    const p = await post(env, b.id);
    if (!p || !u || (p.user !== u.id && !await isOwner(env, u))) return fail("not_found", 404);
    await env.DB.batch([env.DB.prepare("DELETE FROM feedback_votes WHERE post = ?").bind(p.id), env.DB.prepare("DELETE FROM feedback WHERE id = ?").bind(p.id)]);
    return json({ ok: true });
  },
  // The maker's side: where it stands, its tags, an answer, and whether others see it. Showing a guest's post is what checks it.
  async mark(req, env, u, b) {
    if (!await isOwner(env, u)) return fail("not_found", 404);
    const p = await post(env, b.id);
    if (!p) return fail("not_found", 404);
    if (!STATES.includes(b.state)) return fail("bad_request");
    await env.DB.prepare("UPDATE feedback SET state = ?, tags = ?, reply = ?, hidden = ?, waiting = ? WHERE id = ?").bind(b.state, tagsOf(b.tags), clean(b.reply, TEXT), b.hidden === true && !p.waiting ? 1 : 0, b.hidden === true && p.waiting ? 1 : 0, p.id).run();
    return json({ ok: true });
  },
};

// The page tells us when it breaks. It goes to Cloudflare's own error list, never to the database, and without the address, which can hold a wheel's code.
export async function oops(req, env, b) {
  if (await limited(req, env, "oops", 20)) return fail("slow_down", 429);
  const tidy = (v, max) => clean(v, 4000).replace(/\b[a-z]+:\/\/[^\s/)'"]+/gi, "").replace(/\b(r|f|room|friend)\/[a-z0-9]+(#[0-9a-f]+)?/gi, "$1/…").slice(0, max);
  console.error("page error:", tidy(b.what, 300) || "unknown", "|", tidy(b.where, 600));
  return json({ ok: true });
}
