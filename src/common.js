// Small helpers shared by the API's files.
export const CODE = "abcdefghjkmnpqrstuvwxyz23456789";
export const HEX64 = /^[0-9a-f]{64}$/, LOGIN = /^[a-z0-9][a-z0-9_.-]{2,23}$/, ROOM = /^[a-z2-9]{8}$/;

export const enc = new TextEncoder();
export const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
export const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const now = () => Math.floor(Date.now() / 1000);
export const letters = (n) => { let s = ""; while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) if (b < 248 && s.length < n) s += CODE[b % 31]; return s; };
export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
export const fail = (error, status = 400) => json({ error }, status);

export async function mac(env, ...parts) {
  if (!env.SECRET || env.SECRET.length < 32) throw new Error("SECRET is not set (see DEPLOY.md)");
  const key = await crypto.subtle.importKey("raw", enc.encode(env.SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(parts.join("\n"))));
}
export const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// ---- rate limits: a keyed hash of the address or username, kept for one hour ----

// One home or server holds a whole block of IPv6 addresses, so the first half stands for all of them.
export function addressOf(ip) {
  if (!ip?.includes(":")) return ip || "local";
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4) return v4[1];
  const [left, right] = ip.toLowerCase().split("::").map(p => p.split(":").filter(Boolean));
  const all = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return all.slice(0, 4).map(g => g.replace(/^0+(?=.)/, "")).join(":");
}

export async function limited(req, env, kind, max, who) {
  const key = await mac(env, "hit", kind, who ?? addressOf(req.headers.get("cf-connecting-ip")));
  // Counted and added in one statement, so many requests at once can't all slip in under the limit.
  const r = await env.DB.prepare("INSERT INTO hits (who, ts) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM hits WHERE who = ?1 AND ts > ?3) < ?4").bind(key, now(), now() - 3600, max).run();
  return !r.meta.changes;
}

export const roomOf = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));
