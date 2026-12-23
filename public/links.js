// Finds the web address in whatever was pasted: a bare site, a link with its title around it, or an app's own link.
// Returns { url } or { why }, where `why` is written for the person who pasted it.
import { say } from "./words.js";
export const LINK_MAX = 600;    // the same limit as the server's, in src/room.js

const no = ({ text, k, a }) => ({ why: text, k, a });     // k and a let the page say it in another language

export function readLink(pasted) {
  const text = String(pasted ?? "").trim().replace(/^notion:\/\//i, "https://");       // Notion's app link opens the same page on the web
  const inside = text.match(/\]\((https?:\/\/[^\s]+)\)/i) || text.match(/(https?:\/\/[^\s<>"]+)/i);
  const found = inside ? inside[1] : text;
  if (!inside && /\s/.test(text)) return { why: "There's no web address in that. A link looks like example.com/menu." };
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(found) ? found : "https://" + found); } catch { return { why: "That isn't a web address. A link looks like example.com/menu." }; }
  if (!/^https?:$/.test(u.protocol)) return no(say`Links that start with "${u.protocol}" only open in an app. Copy the web address instead, the one starting with https.`);
  if (u.username || u.password) return { why: "That link has a username or password in it. Paste one without." };
  if (!/^[^.]+(\.[^.]+)+$/.test(u.hostname)) return no(say`"${[...found].slice(0, 30).join("")}" isn't a web address. A link looks like example.com/menu.`);
  if (u.href.length > LINK_MAX) return no(say`That link is too long (over ${LINK_MAX} characters). Try the site's own Share button for a shorter one.`);
  return { url: u.href };
}
