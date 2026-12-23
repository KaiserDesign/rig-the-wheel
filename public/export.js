// Saved lists as a spreadsheet file (CSV), or as plain lines that paste straight back into a new list.

// A spreadsheet runs a cell that starts with one of these as a formula, and other people's words end up in here.
const cell = (v) => { const s = String(v ?? ""), safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };

export const toSheet = (lists, heads) => "\ufeff" + [heads, ...lists.flatMap(l => l.items.map(i => [l.name, i.text, i.about, i.link, i.w ?? 1]))].map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
export const toText = (list) => list.items.map(i => i.text).join("\n");
// A name every system can save.
export const fileName = (name) => (name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|[. ]+$/g, "").slice(0, 60) || "list") + ".csv";
