// What is behind a link, before anyone opens it: the title, a line and the picture that page offers for this.
// Our server looks, not the visitor's browser, so the other site never sees who is asking.
// Only for the link of an item on a wheel the asker is on (worker.js checks that), so this can't be used to fetch just anything.
const PAGE_MAX = 400000, PIC_MAX = 2000000, WAIT_MS = 5000;
const PICS = { "image/jpeg": 1, "image/png": 1, "image/webp": 1, "image/gif": 1, "image/avif": 1 };

// Real names only, on the usual ports: never a bare number address or a name that only exists inside some network.
export function lookable(link) {
  let u; try { u = new URL(link); } catch { return false; }
  return /^https?:$/.test(u.protocol) && !u.port && !u.username && /\.[a-z][a-z0-9-]*[a-z0-9]$/i.test(u.hostname) && !/\.(local|localhost|internal|lan|home|corp|test|arpa)$/i.test(u.hostname);
}
// Follows a few redirects by hand, so every stop is held to the same rule.
async function open(link, accept) {
  const signal = AbortSignal.timeout(WAIT_MS);
  for (let i = 0; i < 4; i++) {
    if (!lookable(link)) return null;
    const r = await fetch(link, { redirect: "manual", signal, headers: { accept, "user-agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)" } });
    const to = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!to) return r.ok ? { r, link } : null;
    await r.body?.cancel(); link = new URL(to, link).href;
  }
  return null;
}
async function upTo(r, max) {
  const parts = []; let n = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
    if (n >= max) { await reader.cancel(); break; }
  }
  const all = new Uint8Array(n); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return { all, whole: n < max };
}
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (s, max) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, d, x, name) => { const n = d ? Number(d) : x ? parseInt(x, 16) : 0; return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : NAMED[name?.toLowerCase()] ?? (name ? all : " "); }).replace(/\s+/g, " ").trim().slice(0, max);

// The tags a page has for this, read from its text; tests import this directly.
export function readPage(html, link) {
  const found = {};
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,3000}>/gi)) {
    const a = {}; for (const m of tag.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
    const key = (a.property || a.name || "").toLowerCase(); if (key && a.content) found[key] ??= a.content;
  }
  const title = plain(found["og:title"] || found["twitter:title"] || (html.match(/<title[^>]*>([^<]{1,500})/i) || [])[1] || "", 120);
  const about = plain(found["og:description"] || found["twitter:description"] || found.description || "", 200);
  let pic = null; try { pic = new URL(plain(found["og:image:secure_url"] || found["og:image"] || found["twitter:image"] || "", 2000) || "x:", link).href; } catch {}
  return { title, about, pic: pic && lookable(pic) ? pic : null };
}
async function page(link) {
  const got = await open(link, "text/html");
  if (!got || !/text\/html|xhtml/i.test(got.r.headers.get("content-type") || "")) return null;
  const { all } = await upTo(got.r, PAGE_MAX), charset = (/charset=["']?([\w-]+)/i.exec(got.r.headers.get("content-type")) || [])[1];
  let text; try { text = new TextDecoder(charset || "utf-8").decode(all); } catch { text = new TextDecoder().decode(all); }
  return readPage(text, got.link);
}
export async function preview(link) {
  try { const p = await page(link); return p ? { title: p.title, about: p.about, pic: !!p.pic } : {}; } catch { return {}; }
}
export async function previewPic(link) {
  try {
    const p = await page(link), got = p?.pic && await open(p.pic, "image/*"), type = got && (got.r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!got || !PICS[type]) return null;
    const { all, whole } = await upTo(got.r, PIC_MAX);
    return whole ? { type, bytes: all } : null;
  } catch { return null; }
}
