// Friends: asking, answering, the friend link, and inviting a friend to a wheel. Accounts only.
//
// One row in `friends` is one person's side:
//   yes   - friends (there is a row for each of the two)
//   asked - `who` asked `whom`, who hasn't answered
//   no    - `whom` said no, or removed them. `who` still sees "asked", and asking again changes nothing
//   gone  - as `no`, and `who` has taken their request back
import { clean } from "./room.js";
import { LOGIN, ROOM, fail, json, letters, limited, now, rand, roomOf } from "./common.js";

const DAY = 86400, MAX = { friends: 200, sent: 50, asks: 60, groups: 30, group: 49 }, LINK = /^[a-z2-9]{12}$/, ID = /^[0-9a-f]{32}$/;

const state = (env, who, whom) => env.DB.prepare("SELECT state FROM friends WHERE who = ? AND whom = ?").bind(who, whom).first("state");
const account = (env, id) => (ID.test(id || "") ? env.DB.prepare("SELECT id, name, login FROM users WHERE id = ? AND login IS NOT NULL").bind(id).first() : null);
const put = (env, who, whom, s) => env.DB.prepare("INSERT INTO friends (who, whom, state, ts) VALUES (?, ?, ?, ?) ON CONFLICT (who, whom) DO UPDATE SET state = excluded.state, ts = excluded.ts").bind(who, whom, s, now());
const takeOff = (env, who, whom) => env.DB.prepare("DELETE FROM friends WHERE who = ? AND whom = ?").bind(who, whom);
const join = (env, a, b) => env.DB.batch([put(env, a, b, "yes"), put(env, b, a, "yes")]);
const full = async (env, id) => await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE who = ? AND state = 'yes'").bind(id).first("n") >= MAX.friends;
const owner = (env, code) => (LINK.test(code || "") ? env.DB.prepare("SELECT u.id, u.name, u.login FROM friend_links l JOIN users u ON u.id = l.user WHERE l.code = ?").bind(code).first() : null);

// What `me` may know about the two of them: a no is never told.
async function between(env, me, them) {
  if (me === them) return "you";
  const mine = await state(env, me, them);
  if (mine === "yes") return "friends";
  if (await state(env, them, me) === "asked") return "asking";
  return mine === "asked" || mine === "no" ? "asked" : "none";
}

export async function people(env, u) {
  if (!u?.login) return fail("account_first", 403);
  const all = (sql) => env.DB.prepare(sql).bind(u.id);
  const [friends, asks, sent, invites, circles, inside] = (await env.DB.batch([
    all("SELECT u.id, u.name, u.login FROM friends f JOIN users u ON u.id = f.whom WHERE f.who = ? AND f.state = 'yes' ORDER BY u.name COLLATE NOCASE"),
    all("SELECT u.id, u.name, u.login FROM friends f JOIN users u ON u.id = f.who WHERE f.whom = ? AND f.state = 'asked' ORDER BY f.ts DESC LIMIT 100"),
    all("SELECT u.id, u.name FROM friends f JOIN users u ON u.id = f.whom WHERE f.who = ? AND f.state IN ('asked', 'no') ORDER BY f.ts DESC"),
    env.DB.prepare("SELECT i.room, i.title, u.name AS \"by\" FROM invites i JOIN users u ON u.id = i.\"by\" WHERE i.user = ? AND i.ts > ? ORDER BY i.ts DESC LIMIT 20").bind(u.id, now() - 30 * DAY),
    all("SELECT id, name FROM circles WHERE user = ? ORDER BY name COLLATE NOCASE"),
    all("SELECT p.circle, p.who FROM circle_people p JOIN circles c ON c.id = p.circle WHERE c.user = ?"),
  ])).map(r => r.results);
  return json({ friends, asks, sent, invites, groups: circles.map(c => ({ ...c, ids: inside.filter(p => p.circle === c.id).map(p => p.who) })) });
}

// Wheels this person has spun in the last year, newest first, and who else with an account was on them. The start page shows the last twenty.
export async function past(env, u) {
  if (!u?.login) return fail("account_first", 403);
  const newest = "SELECT room FROM past WHERE user = ?1 ORDER BY ts DESC LIMIT 60";
  const [wheels, others] = (await env.DB.batch([
    env.DB.prepare("SELECT room, title, won, ts FROM past WHERE user = ? ORDER BY ts DESC LIMIT 60").bind(u.id),
    env.DB.prepare(`SELECT p.room, u.id, u.name, EXISTS (SELECT 1 FROM friends f WHERE f.who = ?1 AND f.whom = u.id AND f.state = 'yes') AS friend FROM past p JOIN users u ON u.id = p.user WHERE p.user <> ?1 AND p.room IN (${newest}) ORDER BY u.name COLLATE NOCASE`).bind(u.id),
  ])).map(r => r.results);
  return json({ past: wheels.map(w => ({ ...w, open: w.ts > now() - 30 * DAY, with: others.filter(o => o.room === w.room).map(({ id, name, friend }) => ({ id, name, friend: !!friend })) })) });
}

// People from recent and past wheels who have an account and aren't connected yet. Their username stays theirs to give.
export async function met(env, u) {
  if (!u?.login) return fail("account_first", 403);
  const rooms = (await env.DB.prepare("SELECT room, title FROM visits WHERE user = ? AND ts > ? ORDER BY ts DESC LIMIT 12").bind(u.id, now() - 30 * DAY).all()).results;
  const seen = new Map();
  for (const [i, ids] of (await Promise.all(rooms.map(r => roomOf(env, r.room).company(u.id).catch(() => [])))).entries()) for (const id of ids) if (!seen.has(id)) seen.set(id, rooms[i].title);
  const before = (await env.DB.prepare("SELECT b.user AS id, COUNT(*) AS n, a.title, MAX(a.ts) AS ts FROM past a JOIN past b ON b.room = a.room AND b.user <> a.user WHERE a.user = ? GROUP BY b.user ORDER BY 4 DESC LIMIT 90").bind(u.id).all()).results;
  const times = new Map(before.map(p => [p.id, p.n]));
  for (const p of before) if (!seen.has(p.id)) seen.set(p.id, p.title);
  const ids = [...seen.keys()].slice(0, 90);
  if (!ids.length) return json({ met: [] });
  const r = await env.DB.prepare(`SELECT id, name FROM users WHERE login IS NOT NULL AND id IN (${ids.map(() => "?").join(",")}) AND id NOT IN (SELECT whom FROM friends WHERE who = ? AND state <> 'gone') AND id NOT IN (SELECT who FROM friends WHERE whom = ? AND state = 'asked')`).bind(...ids, u.id, u.id).all();
  return json({ met: r.results.map(p => ({ ...p, title: seen.get(p.id), times: times.get(p.id) || 0 })) });
}

export async function linkOwner(req, env, u, code) {
  if (await limited(req, env, "peek", 600)) return fail("slow_down", 429);
  const o = await owner(env, code);
  return o ? json({ name: o.name, state: u ? await between(env, u.id, o.id) : "none" }) : fail("no_friend_link", 404);
}

export async function friend(req, env, url, u, b) {
  if (!u?.login) return fail("account_first", 403);
  const act = Object.hasOwn(ACTS, b.do) ? ACTS[b.do] : null;
  return act ? act(req, env, u, b) : fail("not_found", 404);
}

const ACTS = {
  // The whole username or nothing, so nobody can browse who is here.
  async find(req, env, u, b) {
    if (await limited(req, env, "find", 60, u.id)) return fail("slow_down", 429);
    const login = String(b.login || "").trim().toLowerCase();
    const p = LOGIN.test(login) ? await env.DB.prepare("SELECT id, name, login FROM users WHERE login = ?").bind(login).first() : null;
    return p ? json({ ...p, state: await between(env, u.id, p.id) }) : fail("nobody", 404);
  },
  async ask(req, env, u, b) {
    const p = await account(env, b.id);
    if (!p) return fail("nobody", 404);
    if (p.id === u.id) return fail("thats_you");
    const [mine, theirs] = [await state(env, u.id, p.id), await state(env, p.id, u.id)];
    if (mine === "yes") return json({ state: "friends" });
    if (mine === "asked" || mine === "no") return json({ state: "asked" });
    if (await limited(req, env, "ask", MAX.asks, u.id)) return fail("slow_down", 429);
    if (await full(env, u.id)) return fail("too_many_friends", 409);
    if (theirs === "asked") { if (await full(env, p.id)) return fail("too_many_friends", 409); await join(env, u.id, p.id); return json({ state: "friends" }); }
    if (await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE who = ? AND state IN ('asked', 'no')").bind(u.id).first("n") >= MAX.sent) return fail("too_many_asks", 409);
    // Someone I turned down earlier had asked for this, so asking them now is the yes they were waiting for.
    if (theirs === "no") { await join(env, u.id, p.id); return json({ state: "friends" }); }
    await put(env, u.id, p.id, mine === "gone" ? "no" : "asked").run();
    return json({ state: "asked" });
  },
  async accept(req, env, u, b) {
    if (!ID.test(b.id || "") || await state(env, b.id, u.id) !== "asked") return fail("request_gone", 404);
    if (await full(env, u.id) || await full(env, b.id)) return fail("too_many_friends", 409);
    await join(env, u.id, b.id);
    return json({ state: "friends" });
  },
  async decline(req, env, u, b) {
    await env.DB.prepare("UPDATE friends SET state = 'no' WHERE who = ? AND whom = ? AND state = 'asked'").bind(String(b.id || ""), u.id).run();
    return json({ ok: true });
  },
  async cancel(req, env, u, b) {
    const id = String(b.id || "");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM friends WHERE who = ? AND whom = ? AND state = 'asked'").bind(u.id, id),
      env.DB.prepare("UPDATE friends SET state = 'gone' WHERE who = ? AND whom = ? AND state = 'no'").bind(u.id, id),
    ]);
    return json({ ok: true });
  },
  // Ends it on both sides. They aren't told, and can't come back in by themselves.
  async drop(req, env, u, b) {
    const id = String(b.id || "");
    if (await state(env, u.id, id) !== "yes") return fail("not_found", 404);
    await env.DB.batch([
      takeOff(env, u.id, id), put(env, id, u.id, "gone"),
      env.DB.prepare("DELETE FROM invites WHERE (user = ? AND \"by\" = ?) OR (user = ? AND \"by\" = ?)").bind(u.id, id, id, u.id),
      env.DB.prepare("DELETE FROM circle_people WHERE (who = ?2 AND circle IN (SELECT id FROM circles WHERE user = ?1)) OR (who = ?1 AND circle IN (SELECT id FROM circles WHERE user = ?2))").bind(u.id, id),
    ]);
    return json({ ok: true });
  },
  async link(req, env, u) {
    const have = () => env.DB.prepare("SELECT code FROM friend_links WHERE user = ?").bind(u.id).first("code");
    const code = await have();
    if (code) return json({ code });
    await env.DB.prepare("INSERT OR IGNORE INTO friend_links (code, user) VALUES (?, ?)").bind(letters(12), u.id).run();
    return json({ code: await have() });
  },
  async newlink(req, env, u) {
    if (await limited(req, env, "newlink", 30, u.id)) return fail("slow_down", 429);
    const code = letters(12);
    await env.DB.prepare("INSERT INTO friend_links (code, user) VALUES (?, ?) ON CONFLICT (user) DO UPDATE SET code = excluded.code").bind(code, u.id).run();
    return json({ code });
  },
  // Sending the link was the other person's yes, unless they have since turned this one down.
  async join(req, env, u, b) {
    if (await limited(req, env, "ask", MAX.asks, u.id)) return fail("slow_down", 429);
    const o = await owner(env, b.code);
    if (!o) return fail("no_friend_link", 404);
    if (o.id === u.id) return fail("thats_you");
    const mine = await state(env, u.id, o.id);
    if (mine === "no" || mine === "gone") { await put(env, u.id, o.id, "no").run(); return json({ state: "asked" }); }
    if (mine !== "yes") { if (await full(env, u.id) || await full(env, o.id)) return fail("too_many_friends", 409); await join(env, u.id, o.id); }
    return json({ state: "friends" });
  },
  async invite(req, env, u, b) {
    if (!ROOM.test(b.room || "") || !ID.test(b.id || "") || await state(env, u.id, b.id) !== "yes") return fail("not_found", 404);
    const room = await roomOf(env, b.room).invitable(u.id, b.id);
    if (!room) return fail("no_room", 404);
    if (room.here) return json({ state: "here" });
    if (await limited(req, env, "invite", 150, u.id)) return fail("slow_down", 429);
    await env.DB.prepare("INSERT INTO invites (user, room, \"by\", title, ts) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user, room) DO UPDATE SET \"by\" = excluded.\"by\", title = excluded.title, ts = excluded.ts").bind(b.id, b.room, u.id, room.title, now()).run();
    return json({ state: "invited" });
  },
  // A group is one person's own list of friends. The people in it aren't told, and only friends can be in it.
  async group(req, env, u, b) {
    const name = clean(b.name, 40), ids = [...new Set(Array.isArray(b.ids) ? b.ids : [])].filter(i => ID.test(i));
    if (!name) return fail("no_group_name");
    if (!ids.length) return fail("empty_group");
    if (ids.length > MAX.group) return fail("big_group");
    if (b.id && !await env.DB.prepare("SELECT 1 FROM circles WHERE id = ? AND user = ?").bind(String(b.id), u.id).first()) return fail("not_found", 404);
    if (!b.id && await env.DB.prepare("SELECT COUNT(*) AS n FROM circles WHERE user = ?").bind(u.id).first("n") >= MAX.groups) return fail("too_many_groups", 409);
    const id = b.id ? String(b.id) : rand(8);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO circles (id, user, name) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name").bind(id, u.id, name),
      env.DB.prepare("DELETE FROM circle_people WHERE circle = ?").bind(id),
      env.DB.prepare(`INSERT INTO circle_people (circle, who) SELECT ?, whom FROM friends WHERE who = ? AND state = 'yes' AND whom IN (${ids.map(() => "?").join(",")})`).bind(id, u.id, ...ids),
    ]);
    return json({ id });
  },
  async ungroup(req, env, u, b) {
    const id = String(b.id || "");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM circle_people WHERE circle IN (SELECT id FROM circles WHERE id = ? AND user = ?)").bind(id, u.id),
      env.DB.prepare("DELETE FROM circles WHERE id = ? AND user = ?").bind(id, u.id),
    ]);
    return json({ ok: true });
  },
  // Invites several friends at once: a group, or the people from a past wheel. Anyone who isn't a friend is left out.
  async gather(req, env, u, b) {
    if (!ROOM.test(b.room || "")) return fail("not_found", 404);
    const asked = b.group ? (await env.DB.prepare("SELECT p.who FROM circle_people p JOIN circles c ON c.id = p.circle WHERE c.id = ? AND c.user = ?").bind(String(b.group), u.id).all()).results.map(p => p.who) : Array.isArray(b.ids) ? b.ids : [];
    const ids = [...new Set(asked)].filter(i => ID.test(i)).slice(0, MAX.group);
    if (!ids.length) return json({ invited: 0 });
    const room = await roomOf(env, b.room).gathering(u.id, ids);
    if (!room) return fail("no_room", 404);
    if (await limited(req, env, "gather", 30, u.id)) return fail("slow_down", 429);
    const away = ids.filter(i => !room.here.includes(i));
    if (!away.length) return json({ invited: 0 });
    const r = await env.DB.prepare(`INSERT INTO invites (user, room, "by", title, ts) SELECT whom, ?, ?, ?, ? FROM friends WHERE who = ? AND state = 'yes' AND whom IN (${away.map(() => "?").join(",")}) ON CONFLICT (user, room) DO UPDATE SET "by" = excluded."by", title = excluded.title, ts = excluded.ts RETURNING user`).bind(b.room, u.id, room.title, now(), u.id, ...away).all();
    return json({ invited: r.results.length });
  },
  async uninvite(req, env, u, b) {
    await env.DB.prepare("DELETE FROM invites WHERE user = ? AND room = ?").bind(u.id, String(b.room || "")).run();
    return json({ ok: true });
  },
};
