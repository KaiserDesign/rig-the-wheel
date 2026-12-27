// What the maker gets to see: who they are, rough numbers, and reports of page errors.
// The maker is whoever is in the `owners` table (DEPLOY.md), by account and not by username, which can change hands.
import { clean } from "./room.js";
import { fail, json, limited, now } from "./common.js";

const DAY = 86400;
export const isMaker = async (env, u) => !!u?.login && !!await env.DB.prepare("SELECT 1 FROM owners WHERE user = ?").bind(u.id).first();

// Two counters a day, new people and new wheels: only the numbers, so they can be kept after everything about the people is gone.
export const count = (env, what) => env.DB.prepare(`INSERT INTO tally (day, ${what}) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET ${what} = ${what} + 1`).bind(Math.floor(now() / DAY)).run().catch(e => console.error("tally", e.message));

// Rough numbers from what the app keeps anyway, so nobody is followed around to make them.
// Visits are deleted after 30 days, so for longer than that nobody can say who came back. New people and wheels come from the counters,
// and for the time before those began, from what is still here.
async function longer(env) {
  const first = await env.DB.prepare("SELECT MIN(day) AS day FROM tally").first("day"), begun = first === null ? Math.floor(now() / DAY) + 1 : first;
  return Promise.all([[91, "Last quarter"], [365, "Last year"], [1826, "Last 5 years"], [0, "All time"]].map(async ([days, name]) => {
    const from = days ? Math.floor(now() / DAY) - days : 0;
    const [t, p, w] = (await env.DB.batch([env.DB.prepare("SELECT COALESCE(SUM(people), 0) AS people, COALESCE(SUM(wheels), 0) AS wheels FROM tally WHERE day >= ?").bind(from),
      env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE created >= ? AND created < ? AND name <> ''").bind(from * DAY, begun * DAY),
      env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT room, MIN(ts) AS ts FROM (SELECT room, ts FROM visits UNION ALL SELECT room, ts FROM past) GROUP BY room) WHERE ts >= ? AND ts < ?").bind(from * DAY, begun * DAY)])).map(r => r.results[0]);
    return { name, fresh: t.people + p.n, back: null, wheels: t.wheels + w.n };
  }));
}
export async function numbers(env) {
  const since = (days) => now() - days * DAY, one = (sql, days) => env.DB.prepare(sql).bind(since(days));
  const NEW = "SELECT COUNT(*) AS n FROM users WHERE created > ? AND name <> ''", BACK = `SELECT COUNT(DISTINCT v.user) AS n FROM visits v JOIN users u ON u.id = v.user WHERE v.ts > ? AND v.ts > u.created + ${DAY}`, WHEELS = "SELECT COUNT(DISTINCT room) AS n FROM visits WHERE ts > ?";
  const r = (await env.DB.batch([7, 30].flatMap(d => [NEW, BACK, WHEELS].map(sql => one(sql, d))))).map(x => x.results[0].n);
  return [...[7, 30].map((days, i) => ({ name: `Last ${days} days`, fresh: r[i * 3], back: r[i * 3 + 1], wheels: r[i * 3 + 2] })), ...await longer(env)];
}

// The page tells us when it breaks. It goes to Cloudflare's own error list, never to the database, and without the address, which can hold a wheel's code.
export async function oops(req, env, b) {
  if (await limited(req, env, "oops", 20)) return fail("slow_down", 429);
  const tidy = (v, max) => clean(v, 4000).replace(/\b[a-z]+:\/\/[^\s/)'"]+/gi, "").replace(/\b(r|f|room|friend)\/[a-z0-9]+(#[a-z0-9]+)?/gi, "$1/…").slice(0, max);
  console.error("page error:", tidy(b.what, 300) || "unknown", "|", tidy(b.where, 600));
  return json({ ok: true });
}
