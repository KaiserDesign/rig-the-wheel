// What the maker gets to see: who they are, rough numbers, and reports of page errors.
// The maker is whoever is in the `owners` table (DEPLOY.md), by account and not by username, which can change hands.
import { clean } from "./room.js";
import { fail, json, limited, now } from "./common.js";

const DAY = 86400;
export const isMaker = async (env, u) => !!u?.login && !!await env.DB.prepare("SELECT 1 FROM owners WHERE user = ?").bind(u.id).first();

// Rough numbers from what the app keeps anyway, so nobody is followed around to make them.
export async function numbers(env) {
  const since = (days) => now() - days * DAY, one = (sql, days) => env.DB.prepare(sql).bind(since(days));
  const NEW = "SELECT COUNT(*) AS n FROM users WHERE created > ? AND name <> ''", BACK = `SELECT COUNT(DISTINCT v.user) AS n FROM visits v JOIN users u ON u.id = v.user WHERE v.ts > ? AND v.ts > u.created + ${DAY}`, WHEELS = "SELECT COUNT(DISTINCT room) AS n FROM visits WHERE ts > ?";
  const r = (await env.DB.batch([7, 30].flatMap(d => [NEW, BACK, WHEELS].map(sql => one(sql, d))))).map(x => x.results[0].n);
  return [7, 30].map((days, i) => ({ days, fresh: r[i * 3], back: r[i * 3 + 1], wheels: r[i * 3 + 2] }));
}

// The page tells us when it breaks. It goes to Cloudflare's own error list, never to the database, and without the address, which can hold a wheel's code.
export async function oops(req, env, b) {
  if (await limited(req, env, "oops", 20)) return fail("slow_down", 429);
  const tidy = (v, max) => clean(v, 4000).replace(/\b[a-z]+:\/\/[^\s/)'"]+/gi, "").replace(/\b(r|f|room|friend)\/[a-z0-9]+(#[0-9a-f]+)?/gi, "$1/…").slice(0, max);
  console.error("page error:", tidy(b.what, 300) || "unknown", "|", tidy(b.where, 600));
  return json({ ok: true });
}
