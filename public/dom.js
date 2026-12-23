// Makes an element. Text is only ever placed as text, never as HTML.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}

// When the page breaks, say so once per fault, three at most, so it can be fixed. No name and no wheel goes with it.
const told = new Set();
function tellError(e) {
  const what = String(e?.message || e || "unknown");
  if (told.has(what) || told.size > 2) return;
  told.add(what);
  fetch("/api/oops", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ what, where: String(e?.stack || "").slice(0, 2000) }) }).catch(() => {});
}
addEventListener("error", (e) => tellError(e.error || e.message));
addEventListener("unhandledrejection", (e) => tellError(e.reason));
