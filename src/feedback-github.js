// Optional: copies the feedback into a GitHub repository, as issues. Leave this file out, or leave its settings empty, and nothing changes:
// the page never needs it and never waits for it. Taking the key away only stops new copies.
//
//   github(db, { token, repo, link, labels, fetch })   sends what is new or changed since last time, and returns how many it sent.
//       token  a GitHub key that may write issues in that one repository
//       repo   "owner/name"
//       link   (number) => the address of that post on your desk
//       labels what each issue is labelled with; "feedback" if left out
//   Call it after each change, without waiting for it, or on a timer. Whatever failed goes along the next time.
//
// Goes across: a new post becomes an issue; a status that counts as finished (Done, Not planned) and Archived close it, moving it back opens it again.
// A public repository only gets words everyone can already read on the page. A private post's words never leave, in any repository.
// GitHub keeps older versions of an issue: words that are changed, hidden or deleted later are taken off the issue, but stay in its history there.

import { settingsOf } from "./settings.js";

const A_RUN = 20, STUCK = 600;      // how many it sends in one go; after how many seconds a claim that never finished may be taken over
const now = () => Math.floor(Date.now() / 1000);
// Someone else's words, as nothing but words: no mentions that call people, no links to other issues, no pictures.
const inert = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([\\`*_[\]!~|>])/g, "\\$1").replace(/([@#])/g, "$1\u200b");
const short = (t) => (t.length > 60 ? t.slice(0, 59).trimEnd() + "…" : t).replace(/@/g, "@\u200b");

export async function github(db, { token, repo, link, labels = ["feedback"], fetch: go = fetch }) {
  if (!token || !repo) return 0;
  const ask = (path, method, body) => go(`https://api.github.com/repos/${repo}${path}`, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "feedback-module", "x-github-api-version": "2022-11-28" } });

  // A post that got in without a number (through an older copy of the server file) gets one now.
  await db.prepare("INSERT INTO feedback_no (post) SELECT id FROM feedback WHERE id NOT IN (SELECT post FROM feedback_no) ORDER BY ts, rowid").run();
  const finished = (await settingsOf(db)).states.filter(s => s.finished).map(s => s.id);
  // Every post with what decides its copy. A post under another one goes wherever that one goes.
  const rows = (await db.prepare(`SELECT f.id, f.text, f.quiet, f.waiting, k.n, o.n AS over, (f.hidden OR COALESCE(u.hidden, 0)) AS hidden, COALESCE(u.state, f.state) IN (SELECT value FROM json_each(?)) OR COALESCE(ud.archived, d.archived, 0) AS closed, g.issue, g.seen,
      (SELECT COUNT(*) FROM feedback_versions e WHERE e.post = f.id) AS edits
    FROM feedback f JOIN feedback_no k ON k.post = f.id LEFT JOIN feedback_desk d ON d.post = f.id LEFT JOIN feedback u ON u.id = NULLIF(d.under, '') LEFT JOIN feedback_desk ud ON ud.post = u.id LEFT JOIN feedback_no o ON o.post = u.id
    LEFT JOIN feedback_github g ON g.post = f.id ORDER BY k.n`).bind(JSON.stringify(finished)).all()).results;
  const gone = (await db.prepare("SELECT post, issue FROM feedback_github WHERE issue > 0 AND post NOT IN (SELECT id FROM feedback) LIMIT ?").bind(A_RUN).all()).results;
  let open;      // whether everyone can read the repository; asked only when there may be something to send
  // The words that may go, and a mark that changes when the copy has to. A finished post nobody copied yet stays home.
  const copy = (p) => { const words = !p.quiet && (!open || (!p.waiting && !p.hidden)); return { words, mark: [p.closed ? 1 : 0, words ? 1 : 0, words ? p.text.length : 0, ...(words && p.edits ? [p.edits] : [])].join() }; };
  if (!rows.some(p => p.issue ? true : !p.closed) && !gone.length) return 0;
  const about = await ask("", "GET"); if (!about.ok) return 0;
  open = (await about.json()).private !== true;

  let sent = 0;
  for (const g of gone) {
    const r = await ask(`/issues/${g.issue}`, "PATCH", { title: "Deleted feedback", body: "This feedback was deleted.", state: "closed" });
    if (!r.ok && r.status !== 404 && r.status !== 410) return sent;
    await db.prepare("DELETE FROM feedback_github WHERE post = ?").bind(g.post).run(); sent++;
  }
  for (const p of rows) {
    if (sent >= A_RUN) break;
    const { words, mark } = copy(p); if (p.issue ? p.seen === mark : p.closed) continue;
    const name = `Feedback #${p.n}`, issue = { title: words ? `${name}: ${short(p.text)}` : p.quiet ? `${name} is private` : p.waiting ? `${name} is waiting for you` : name,
      body: `${words ? "> " + inert(p.text) : p.quiet ? "Sent privately: read it on your desk." : "Read it on your desk."}${p.over ? `\n\nAdded to number ${p.over}.` : ""}\n\n[Open it on your desk](${link(p.n)})` };
    if (p.issue) {
      const r = await ask(`/issues/${p.issue}`, "PATCH", { ...issue, state: p.closed ? "closed" : "open" });
      if (!r.ok && r.status !== 404 && r.status !== 410) break;      // an issue deleted over there stays deleted
    } else {
      // Claimed first, so two runs at the same moment never make two issues.
      const mine = await db.prepare("INSERT INTO feedback_github (post, issue, seen, ts) VALUES (?1, 0, '', ?2) ON CONFLICT (post) DO UPDATE SET ts = ?2 WHERE issue = 0 AND ts < ?3").bind(p.id, now(), now() - STUCK).run();
      if (!mine.meta.changes) continue;
      const r = await ask("/issues", "POST", { ...issue, labels }).catch(() => null);
      if (!r?.ok) { await db.prepare("DELETE FROM feedback_github WHERE post = ? AND issue = 0").bind(p.id).run(); break; }
      await db.prepare("UPDATE feedback_github SET issue = ? WHERE post = ?").bind((await r.json()).number, p.id).run();
    }
    await db.prepare("UPDATE feedback_github SET seen = ? WHERE post = ?").bind(mark, p.id).run(); sent++;
  }
  return sent;
}
