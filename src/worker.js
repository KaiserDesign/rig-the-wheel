// Sway: who you are, your saved lists, and the door to each room. The page itself is served from public/.
//
// Identity: a random token in a cookie the page's code cannot read; the database keeps only its hash.
//   guest   - the cookie lasts as long as a wheel does (30 days), so a closed browser finds its place and recent wheels again; no lists
//   device  - the person said yes to being remembered; lists are saved against the cookie
//   account - the same person with a username and password; the lists, recent wheels and places they already had stay theirs
//
// Passwords never reach the server. The page stretches them (PBKDF2, 600,000 rounds) and sends the result,
// which is mixed with a per-person salt and a server secret before it is stored.
import { Room, Shelf, clean, cleanLink, cleanText } from "./room.js";
import { addressOf, HEX64, LOGIN, ROOM, fail, json, letters, limited, mac, now, rand, roomOf, same } from "./common.js";
import { claim, feedback, forget as forgetFeedback } from "./feedback.js";
import { github } from "./feedback-github.js";
import { count, isMaker, numbers, oops } from "./maker.js";
import { friend, linkOwner, met, past, people } from "./friends.js";
import { rules } from "./odds.js";
import { preview, previewPic } from "./preview.js";
export { Room, Shelf };

const DAY = 86400;
const KEEP = 400 * DAY, GUEST = 30 * DAY;
const MAX = { lists: 100, items: 200, text: 80, about: 300, name: 24, listName: 60, body: 600000, pic: 700000, listPics: 60 };
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      const r = await api(req, env, url);
      if (url.pathname === "/api/feedback" && req.method === "POST" && r.ok) ctx.waitUntil(toGithub(env));
      return r;
    }
    catch (e) { console.error(e); return fail("server_error", 500); }
  },
  // Once a day: clear out guests, expired sessions and old rate-limit rows.
  async scheduled(event, env) {
    await toGithub(env);
    const t = now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(t),
      env.DB.prepare("DELETE FROM hits WHERE ts < ?").bind(t - 3600),
      env.DB.prepare("DELETE FROM feedback_hits WHERE ts < ?").bind(t - DAY),
      env.DB.prepare("DELETE FROM visits WHERE ts < ?").bind(t - 30 * DAY),
      env.DB.prepare("DELETE FROM invites WHERE ts < ?").bind(t - 30 * DAY),
      env.DB.prepare("DELETE FROM past WHERE ts < ?").bind(t - 365 * DAY),
      env.DB.prepare("DELETE FROM lists WHERE user IN (SELECT id FROM users WHERE login IS NULL AND id NOT IN (SELECT user FROM sessions))"),
      env.DB.prepare("DELETE FROM list_wins WHERE list NOT IN (SELECT id FROM lists)"),
      env.DB.prepare("DELETE FROM users WHERE login IS NULL AND id NOT IN (SELECT user FROM sessions)"),
      env.DB.prepare("DELETE FROM prefs WHERE user NOT IN (SELECT id FROM users)"),
    ]);
  },
};

// ---- sessions ----

const cookieName = (url) => (url.protocol === "https:" ? "__Host-sway" : "sway");
const cookie = (url, value, age) =>
  `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}; Max-Age=${age}`;

async function whoIs(req, env, url) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${cookieName(url)}=([0-9a-f]{64})(?:;|$)`));
  if (!m) return null;
  const hash = await mac(env, "session", m[1]);
  const u = await env.DB.prepare("SELECT u.*, s.expires, s.hash FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND s.expires > ?").bind(hash, now()).first();
  return u ? { ...u, token: m[1] } : null;
}
const kindOf = (u) => (!u ? "none" : u.login ? "account" : u.remember ? "device" : "guest");
// Someone who only wrote or voted on feedback has no name yet: to the page they are as good as new.
const me = (u) => ({ kind: kindOf(u) === "guest" && !u.name ? "none" : kindOf(u), name: u?.name || "", login: u?.login || null });

async function openSession(env, url, user, long) {
  const token = rand(32);
  await env.DB.prepare("INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)").bind(await mac(env, "session", token), user, now() + (long ? KEEP : GUEST)).run();
  return cookie(url, token, long ? KEEP : GUEST);
}

async function newUser(env, name) {
  const id = rand(16);
  await env.DB.prepare("INSERT INTO users (id, name, remember, created) VALUES (?, ?, 0, ?)").bind(id, name, now()).run();
  if (name) await count(env, "people");
  return id;
}

// ---- the API ----

async function api(req, env, url) {
  const path = url.pathname.slice(5), GET = req.method === "GET";
  // A request that changes anything, and every live connection, must come from this site's own page.
  const ws = req.headers.get("upgrade") === "websocket";
  if ((!GET || ws) && req.headers.get("origin") !== url.origin) return fail("wrong_origin", 403);

  const user = await whoIs(req, env, url);

  if (GET) {
    if (path === "me") return getMe(env, url, user);
    if (path === "lists") return json({ lists: user ? await lists(env, user.id) : [] });
    if (path === "rooms") {
      const r = user ? await env.DB.prepare("SELECT room, title, ts FROM visits WHERE user = ? AND ts > ? ORDER BY ts DESC LIMIT 30").bind(user.id, now() - 30 * DAY).all() : { results: [] };
      const seen = await Promise.all(r.results.map(v => roomOf(env, v.room).glimpse(user.id).catch(() => null)));      // null: gone, not theirs, or empty
      // The one they were last busy in comes first, not the one they opened last.
      return json({ rooms: r.results.map((v, i) => ({ ...v, ...seen[i], ts: Math.max(v.ts, seen[i]?.at || 0) })).filter((v, i) => seen[i]).sort((a, b) => b.ts - a.ts).slice(0, 20) });
    }
    if (path === "feedback") return say(req, env, url, user);
    if (path === "friends") return people(env, user);
    if (path === "met") return met(env, user);
    if (path === "past") return past(env, user);
    if (path === "prefs") return json({ start: await startOf(env, user) });
    if (path.startsWith("friend/")) return linkOwner(req, env, user, path.slice(7));
    const p = path.match(/^(?:room\/([a-z2-9]{8})\/)?pic\/([0-9a-f]{32})$/);
    if (p) return showPic(!user ? null : p[1] ? await roomOf(env, p[1]).getPic(user.id, p[2]) : user.login ? await shelfOf(env, user.id).get(p[2]) : null);
    const o = path.match(/^room\/([a-z2-9]{8})\/options$/), had = o && user && await roomOf(env, o[1]).options(user.id);
    if (o) return had ? json(had) : fail("no_room", 404);
    const l = path.match(/^room\/([a-z2-9]{8})\/peek\/([0-9a-f]{10})(\/pic)?$/);
    if (l) {
      const link = user && await roomOf(env, l[1]).linkOf(user.id, l[2]);
      if (!link) return fail("not_found", 404);
      if (await limited(req, env, "preview", 200)) return fail("slow_down", 429);
      return l[3] ? showPic(await previewPic(link)) : json(await preview(link));
    }
    const m = path.match(/^room\/([^/]+)(\/ws)?$/);
    if (m) {
      if (!ROOM.test(m[1])) return fail("no_room", 404);
      return m[2] ? enter(req, env, user, m[1], ws) : peek(req, env, m[1]);
    }
    return fail("not_found", 404);
  }
  const up = path.match(/^room\/([a-z2-9]{8})\/pic$/);
  if (up && req.method === "POST") return addPic(req, env, user, up[1]);
  if (req.method !== "POST" || !(req.headers.get("content-type") || "").startsWith("application/json")) return fail("not_found", 404);
  const raw = await req.text();
  if (raw.length > MAX.body) return fail("too_big", 413);
  let b; try { b = JSON.parse(raw); } catch { return fail("bad_request"); }
  if (!b || typeof b !== "object") return fail("bad_request");
  const all = { feedback: say, oops: (req, env, url, u, b) => oops(req, env, b), name: setName, remember, forget, signup, login, reset, logout, room: newRoom, list: saveList, unlist: dropList, bring: bringPics, return: comeBack, absent, recode, friend, prefs: savePrefs };
  return Object.hasOwn(all, path) ? all[path](req, env, url, user, b) : fail("not_found", 404);
}

async function getMe(env, url, u) {
  if (!u) return json(me(null));
  // A remembered visit pushes the expiry out again, at most once a day.
  if (kindOf(u) !== "guest" && u.expires < now() + KEEP - DAY) {
    await env.DB.prepare("UPDATE sessions SET expires = ? WHERE hash = ?").bind(now() + KEEP, u.hash).run();
    return json(me(u), 200, { "set-cookie": cookie(url, u.token, KEEP) });
  }
  return json(me(u));
}

async function setName(req, env, url, u, b) {
  const name = clean(b.name, MAX.name);
  if (!name) return fail("no_name");
  if (u) {
    await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, u.id).run();
    if (!u.name) await count(env, "people");
    return json(me({ ...u, name }));
  }
  if (await limited(req, env, "guest", 200)) return fail("slow_down", 429);
  const id = await newUser(env, name);
  return json(me({ name }), 200, { "set-cookie": await openSession(env, url, id, false) });
}

// Copies feedback to GitHub, only when both settings are there (DEPLOY.md). Never in the way: the page doesn't wait for it, and a failure is tried again.
const toGithub = (env) => github(env.DB, { token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO, link: (n) => `https://rig-the-wheel.bhk468.workers.dev/desk#${n}` }).catch((e) => console.error("github", e.message));

// The feedback module (feedback.js) gets told who is here, and nothing else about them.
async function say(req, env, url, u, b) {
  return feedback({
    db: env.DB, me: u && { id: u.id, account: !!u.login, admin: await isMaker(env, u) },
    place: await mac(env, "feedback", addressOf(req.headers.get("cf-connecting-ip"))),
    // Only a few new guests an hour from one address, or dropping the cookie would give votes without end.
    guest: async () => { if (await limited(req, env, "feedback-new", 10)) return null; const id = await newUser(env, ""); return { id, headers: { "set-cookie": await openSession(env, url, id, false) } }; },
    // For the admin's desk only: names to filter by. People without an account stay a number.
    names: async (ids) => Object.fromEntries((await env.DB.prepare("SELECT id, name, login FROM users WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all()).results.map(p => [p.id, !p.name || p.name.toLowerCase() === p.login ? p.login : `${p.name} (${p.login})`])),
    github: !!(env.GITHUB_TOKEN && env.GITHUB_REPO),
    more: async () => ({ people: await numbers(env) }),
  }, b);
}

async function remember(req, env, url, u) {
  let id = u?.id;
  if (!id) {
    if (await limited(req, env, "guest", 200)) return fail("slow_down", 429);
    id = await newUser(env, "");
  }
  await env.DB.prepare("UPDATE users SET remember = 1 WHERE id = ?").bind(id).run();
  if (u) await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(u.hash).run();
  return json(me({ ...u, remember: 1 }), 200, { "set-cookie": await openSession(env, url, id, true) });
}

// Deletes the person: their lists, their history and, if they have one, their account.
async function forget(req, env, url, u) {
  if (u?.login) await shelfOf(env, u.id).clear();
  if (u) await env.DB.batch([...forgetFeedback(env.DB, u.id), ...["DELETE FROM list_wins WHERE list IN (SELECT id FROM lists WHERE user = ?)", "DELETE FROM lists WHERE user = ?", "DELETE FROM visits WHERE user = ?", "DELETE FROM sessions WHERE user = ?", "DELETE FROM past WHERE user = ?", "DELETE FROM prefs WHERE user = ?", "DELETE FROM circle_people WHERE who = ?1 OR circle IN (SELECT id FROM circles WHERE user = ?1)", "DELETE FROM circles WHERE user = ?", "DELETE FROM friend_links WHERE user = ?", "DELETE FROM friends WHERE ?1 IN (who, whom)", "DELETE FROM invites WHERE ?1 IN (user, \"by\")", "DELETE FROM owners WHERE user = ?", "DELETE FROM users WHERE id = ?"].map(q => env.DB.prepare(q).bind(u.id))]);
  return json(me(null), 200, { "set-cookie": cookie(url, "", 0) });
}

async function logout(req, env, url, u) {
  if (u) await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(u.hash).run();
  return json(me(null), 200, { "set-cookie": cookie(url, "", 0) });
}

const recoveryCode = () => letters(20).replace(/(.{5})(?=.)/g, "$1-");
const plainCode = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Signing up on a remembered device adds a username and password to the same person, so nothing has to move.
async function signup(req, env, url, u, b) {
  const login = String(b.login || "").toLowerCase();
  if (!LOGIN.test(login)) return fail("bad_login");
  if (!HEX64.test(b.key || "")) return fail("bad_request");
  if (u?.login) return fail("already");
  if (await limited(req, env, "signup", 20)) return fail("slow_down", 429);
  if (await env.DB.prepare("SELECT 1 FROM users WHERE login = ?").bind(login).first()) return fail("taken", 409);
  const id = u?.id || await newUser(env, clean(b.login, MAX.name)), salt = rand(16), code = recoveryCode();
  try {
    await env.DB.prepare("UPDATE users SET login = ?, salt = ?, pass = ?, recovery = ?, remember = 1, name = CASE WHEN name = '' THEN ? ELSE name END WHERE id = ?")
      .bind(login, salt, await mac(env, "pass", salt, b.key), await mac(env, "recovery", salt, plainCode(code)), clean(b.login, MAX.name), id).run();
  } catch (e) { if (/UNIQUE/i.test(String(e))) return fail("taken", 409); throw e; }
  await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE user = ?").bind(id), ...claim(env.DB, id, id)]);
  const fresh = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  return json({ ...me(fresh), recovery: code }, 201, { "set-cookie": await openSession(env, url, id, true) });
}

// Logging in brings everything this device had into the account: lists, recent wheels, and the person's place in each of them.
async function bringIn(env, from, to) {
  if (!from || from.login || from.id === to) return { moved: 0, wheels: 0 };
  const have = await env.DB.prepare("SELECT COUNT(*) AS n FROM lists WHERE user = ?").bind(to).first("n");
  const theirs = (await env.DB.prepare("SELECT id FROM lists WHERE user = ? ORDER BY updated DESC").bind(from.id).all()).results;
  if (have + theirs.length > MAX.lists) return null;    // left on the device person, nothing deleted
  const wheels = (await env.DB.prepare("SELECT room FROM visits WHERE user = ? AND ts > ? ORDER BY ts DESC LIMIT 30").bind(from.id, now() - 30 * DAY).all()).results;
  await Promise.all(wheels.map(v => roomOf(env, v.room).handOver(from.id, to).catch(e => console.error(e))));
  await env.DB.batch([
    env.DB.prepare("UPDATE lists SET user = ? WHERE user = ?").bind(to, from.id),
    env.DB.prepare("UPDATE OR IGNORE visits SET user = ? WHERE user = ?").bind(to, from.id),
    env.DB.prepare("DELETE FROM visits WHERE user = ?").bind(from.id),
    env.DB.prepare("UPDATE OR IGNORE prefs SET user = ? WHERE user = ?").bind(to, from.id),      // the account's own settings win
    env.DB.prepare("DELETE FROM prefs WHERE user = ?").bind(from.id),
    ...claim(env.DB, from.id, to),
    env.DB.prepare("DELETE FROM sessions WHERE user = ?").bind(from.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(from.id),
  ]);
  return { moved: theirs.length, wheels: wheels.length };
}

async function login(req, env, url, u, b) {
  const name = String(b.login || "").toLowerCase();
  if (!LOGIN.test(name) || !HEX64.test(b.key || "")) return fail("wrong", 403);
  if (u?.login) return fail("already");
  if (await limited(req, env, "login", 60) || await limited(req, env, "login-name", 15, name)) return fail("slow_down", 429);
  const a = await env.DB.prepare("SELECT * FROM users WHERE login = ?").bind(name).first();
  if (!same(await mac(env, "pass", a?.salt || "none", b.key), a?.pass || "") ) return fail("wrong", 403);
  const moved = await bringIn(env, u, a.id);
  if (!moved) return fail("too_many_lists", 409);
  return json({ ...me(a), ...moved }, 200, { "set-cookie": await openSession(env, url, a.id, true) });
}

async function reset(req, env, url, u, b) {
  const name = String(b.login || "").toLowerCase();
  if (!LOGIN.test(name) || !HEX64.test(b.key || "")) return fail("wrong", 403);
  if (await limited(req, env, "login", 60) || await limited(req, env, "login-name", 15, name)) return fail("slow_down", 429);
  const a = await env.DB.prepare("SELECT * FROM users WHERE login = ?").bind(name).first();
  if (!same(await mac(env, "recovery", a?.salt || "none", plainCode(b.code)), a?.recovery || "")) return fail("wrong", 403);
  const moved = await bringIn(env, u, a.id);
  if (!moved) return fail("too_many_lists", 409);
  const salt = rand(16), code = recoveryCode();
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET salt = ?, pass = ?, recovery = ? WHERE id = ?").bind(salt, await mac(env, "pass", salt, b.key), await mac(env, "recovery", salt, plainCode(code)), a.id),
    env.DB.prepare("DELETE FROM sessions WHERE user = ?").bind(a.id),
  ]);
  return json({ ...me(a), recovery: code, ...moved }, 200, { "set-cookie": await openSession(env, url, a.id, true) });
}


// A new recovery code for someone who lost theirs but still knows the password. The old code stops working.
async function recode(req, env, url, u, b) {
  if (!u?.login) return fail("account_first", 403);
  if (!HEX64.test(b.key || "")) return fail("bad_request");
  if (await limited(req, env, "login-name", 15, u.login)) return fail("slow_down", 429);
  if (!same(await mac(env, "pass", u.salt, b.key), u.pass)) return fail("wrong_password", 403);
  const code = recoveryCode();
  await env.DB.prepare("UPDATE users SET recovery = ? WHERE id = ?").bind(await mac(env, "recovery", u.salt, plainCode(code)), u.id).run();
  return json({ recovery: code });
}

// ---- the settings someone's new wheels start with ----

async function startOf(env, u) {
  // Guests don't keep settings: every wheel of theirs starts the usual way.
  const saved = u?.login && await env.DB.prepare("SELECT start FROM prefs WHERE user = ?").bind(u.id).first("start");
  return rules(saved ? JSON.parse(saved) : null);
}
async function savePrefs(req, env, url, u, b) {
  if (!u?.login) return fail("account_first", 403);
  const start = rules(b.start);
  await env.DB.prepare("INSERT INTO prefs (user, start) VALUES (?, ?) ON CONFLICT (user) DO UPDATE SET start = excluded.start").bind(u.id, JSON.stringify(start)).run();
  return json({ start });
}

// ---- saved lists ----

async function lists(env, user) {
  const r = await env.DB.prepare("SELECT l.id, l.name, l.items, l.updated, w.won FROM lists l LEFT JOIN list_wins w ON w.list = l.id WHERE l.user = ? ORDER BY l.updated DESC").bind(user).all();
  return r.results.map(l => ({ ...l, items: JSON.parse(l.items) }));
}

async function saveList(req, env, url, u, b) {
  if (!u || kindOf(u) === "guest") return fail("remember_first", 403);
  const name = clean(b.name, MAX.listName) || "Untitled list", seen = new Set(), items = [], pics = [];
  for (const it of Array.isArray(b.items) ? b.items : []) {
    const text = clean(it?.text, MAX.text), key = text.toLocaleLowerCase(), w = Number(it?.w);
    if (!text || seen.has(key) || items.length >= MAX.items) continue;
    seen.add(key);
    const link = it.link ? cleanLink(it.link) : null, about = cleanText(it.about, MAX.about), item = { text, ...(about ? { about } : {}), ...(w >= 0.25 && w <= 10 && w !== 1 ? { w } : {}), ...(link ? { link } : {}) };
    items.push(item);
    if (it.img) pics.push([item, it.img]);
  }
  if (!items.length) return fail("empty");
  if (b.id && !await env.DB.prepare("SELECT 1 FROM lists WHERE id = ? AND user = ?").bind(String(b.id), u.id).first()) return fail("not_found", 404);
  if (!b.id && await env.DB.prepare("SELECT COUNT(*) AS n FROM lists WHERE user = ?").bind(u.id).first("n") >= MAX.lists) return fail("too_many_lists", 409);
  const lost = await shelve(env, u, pics);
  if (b.id) {
    const r = await env.DB.prepare("UPDATE lists SET name = ?, items = ?, updated = ? WHERE id = ? AND user = ?").bind(name, JSON.stringify(items), now(), String(b.id), u.id).run();
    if (!r.meta.changes) return fail("not_found", 404);
    await tidyShelf(env, u);
    return json({ ok: true, id: b.id, lost });
  }
  const id = rand(8);
  await env.DB.prepare("INSERT INTO lists (id, user, name, items, updated) VALUES (?, ?, ?, ?, ?)").bind(id, u.id, name, JSON.stringify(items), now()).run();
  if (ROOM.test(b.room || "")) await roomOf(env, b.room).savedAs(u.id, id).catch(e => console.error(e));      // saved from a wheel: its winner comes along
  return json({ ok: true, id, lost }, 201);
}

async function dropList(req, env, url, u, b) {
  if (!u) return fail("not_found", 404);
  await env.DB.prepare("DELETE FROM lists WHERE id = ? AND user = ?").bind(String(b.id || ""), u.id).run();
  await env.DB.prepare("DELETE FROM list_wins WHERE list = ? AND list NOT IN (SELECT id FROM lists)").bind(String(b.id || "")).run();
  await tidyShelf(env, u);
  return json({ ok: true });
}

// ---- pictures: a room keeps its own; only an account keeps them with a saved list ----

const shelfOf = (env, user) => env.SHELVES.get(env.SHELVES.idFromName(user));
const PIC = /^[0-9a-f]{32}$/, SHELF_MAX = 300;
const showPic = (p) => (p ? new Response(p.bytes, { headers: { "content-type": p.type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, max-age=604800, immutable" } }) : fail("not_found", 404));

// The type is read from the file's own first bytes, never from what the sender claims. The page has already
// redrawn the picture small, which also drops the place and camera details a photo carries.
function picType(b) {
  const at = (i, ...v) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
async function addPic(req, env, u, code) {
  if (!u) return fail("not_found", 404);
  if (Number(req.headers.get("content-length") || 0) > MAX.pic) return fail("too_big", 413);
  if (await limited(req, env, "pic", 150)) return fail("slow_down", 429);
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > MAX.pic) return fail("too_big", 413);
  const type = picType(new Uint8Array(bytes));
  if (!type) return fail("not_a_picture");
  const r = await roomOf(env, code).putPic(u.id, type, bytes);
  return r.error ? fail(r.error, 409) : json(r, 201);
}

// Copies room pictures onto the account's shelf and points the list's items at the copies.
async function shelve(env, u, pics) {
  if (!pics.length) return 0;
  if (!u.login) return pics.length;
  const shelf = shelfOf(env, u.id), have = new Set(await shelf.ids());
  let kept = 0;
  for (const [item, src] of pics.slice(0, MAX.listPics)) {
    if (typeof src === "string") { if (have.has(src)) { item.img = src; kept++; } continue; }
    if (!ROOM.test(src?.room || "") || !PIC.test(src?.id || "") || have.size >= SHELF_MAX) continue;
    const p = await roomOf(env, src.room).getPic(u.id, src.id);
    if (p) { item.img = await shelf.add(p.type, p.bytes); have.add(item.img); kept++; }
  }
  return pics.length - kept;
}
// Clears pictures no saved list uses any more.
async function tidyShelf(env, u) {
  if (u.login) await shelfOf(env, u.id).keepOnly((await lists(env, u.id)).flatMap(l => l.items.map(i => i.img).filter(Boolean)));
}
// The other direction: a saved list goes onto a wheel, and its pictures come along.
async function bringPics(req, env, url, u, b) {
  if (!u?.login || !ROOM.test(b.code || "")) return fail("not_found", 404);
  if (await limited(req, env, "bring", 40, u.id)) return fail("slow_down", 429);
  const map = {};
  for (const id of (Array.isArray(b.ids) ? b.ids : []).filter(i => PIC.test(i)).slice(0, MAX.listPics)) {
    const p = await shelfOf(env, u.id).get(id), r = p && await roomOf(env, b.code).putPic(u.id, p.type, p.bytes);
    if (r?.id) map[id] = r.id;
  }
  return json({ map });
}

// Everyone's own link back into a wheel: the address in their browser, once they are in it. It works on another phone or browser too.
// With `ask`, nothing changes yet: the page only hears whose link it is, so it can ask whether that is who opened it.
async function comeBack(req, env, url, u, b) {
  if (!ROOM.test(b.code || "") || !(ROOM.test(b.key || "") || PIC.test(b.key || ""))) return fail("no_room", 404);
  if (await (b.ask ? limited(req, env, "peek", 600) : limited(req, env, "return", 60))) return fail("slow_down", 429);
  const room = roomOf(env, b.code), was = await room.whoHas(b.key, u?.id);
  if (!was) return fail("no_room", 404);
  // A place that belongs to an account comes back by logging in, never by a link alone.
  const account = was.uid !== u?.id && !!await env.DB.prepare("SELECT 1 FROM users WHERE id = ? AND login IS NOT NULL").bind(was.uid).first();
  if (b.ask) return json({ name: was.name, title: was.title, mine: was.mine, account });
  if (account) return fail("log_in_first", 403);
  const id = u?.id || await newUser(env, was.name), no = await room.sitDown(b.key, id);
  if (no) return fail(no, no === "still_here" ? 409 : 404);
  // Someone who only voted on feedback so far has no name of their own yet.
  if (u && !u.name) { await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(was.name, u.id).run(); u = { ...u, name: was.name }; }
  return json(me(u || { name: was.name }), 200, u ? {} : { "set-cookie": await openSession(env, url, id, false) });
}

// Someone who isn't on this wheel yet: which people were, without an account, and aren't there now. Picking one of them takes that place back.
async function absent(req, env, url, u, b) {
  if (!ROOM.test(b.code || "")) return fail("no_room", 404);
  if (await (b.id ? limited(req, env, "return", 60) : limited(req, env, "peek", 600))) return fail("slow_down", 429);
  const room = roomOf(env, b.code), r = await room.absent(u?.id);
  if (!r) return fail("no_room", 404);
  const ids = r.away.map(p => p.uid), known = new Set(ids.length ? (await env.DB.prepare("SELECT id FROM users WHERE login IS NOT NULL AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all()).results.map(x => x.id) : []);
  const away = r.away.filter(p => !known.has(p.uid)).map(({ id, name }) => ({ id, name }));
  if (!b.id) return json({ seated: r.seated, away });
  const was = away.find(p => p.id === b.id);
  if (!was) return fail("still_here", 409);
  const id = u?.id || await newUser(env, was.name), no = await room.takeSeat(b.id, id);
  if (no) return fail(no, no === "still_here" ? 409 : 404);
  // A guest goes by the name they picked from then on. An account keeps its own.
  if (u && !u.login && u.name !== was.name) { await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(was.name, u.id).run(); u = { ...u, name: was.name }; }
  return json(me(u || { name: was.name }), 200, u ? {} : { "set-cookie": await openSession(env, url, id, false) });
}

// ---- rooms ----

async function newRoom(req, env, url, u, b) {
  if (!u) return fail("no_name", 403);
  if (await limited(req, env, "room", 60)) return fail("slow_down", 429);
  const set = await startOf(env, u);
  // Started from one of their own saved lists: the room says what won last time, and hands its own result back.
  const from = b.list && await env.DB.prepare("SELECT l.id, w.won FROM lists l LEFT JOIN list_wins w ON w.list = l.id WHERE l.id = ? AND l.user = ?").bind(String(b.list), u.id).first();
  for (let i = 0; i < 3; i++) {
    const code = letters(8);
    if (await roomOf(env, code).create({ uid: u.id, name: u.name, title: b.title, set, list: from?.id, before: from?.won ?? undefined })) { await count(env, "wheels"); return json({ code }, 201); }
  }
  return fail("server_error", 500);
}

async function peek(req, env, code) {
  if (await limited(req, env, "peek", 600)) return fail("slow_down", 429);
  const info = await roomOf(env, code).info();
  return info ? json(info) : fail("no_room", 404);
}

async function enter(req, env, u, code, ws) {
  if (!ws) return fail("not_found", 404);
  if (!u) return fail("no_name", 403);
  const room = roomOf(env, code), info = await room.info();
  if (!info) return fail("no_room", 404);
  await env.DB.prepare("INSERT INTO visits (user, room, title, ts) VALUES (?, ?, ?, ?) ON CONFLICT (user, room) DO UPDATE SET title = excluded.title, ts = excluded.ts").bind(u.id, code, info.title, now()).run();
  await env.DB.prepare("DELETE FROM invites WHERE user = ? AND room = ?").bind(u.id, code).run();
  // Built from scratch, so nothing the visitor sent can pose as these headers.
  return room.fetch("https://room/ws", { headers: { upgrade: "websocket", "x-sway-user": u.id, "x-sway-room": code, "x-sway-name": encodeURIComponent(u.name || "Guest") } });
}
