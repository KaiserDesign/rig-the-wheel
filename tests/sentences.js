// Every sentence people can see, found in the code itself. `node tests/sentences.js es` lists what a language still lacks.
import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const literal = (src, at) => { let i = at + 1; while (src[i] !== src[at]) i += src[i] === "\\" ? 2 : 1; return JSON.parse(src.slice(at, i + 1)); };
// A template's key: its text, with {0}, {1}… where the ${…} parts are.
function template(src, at) {
  let key = "", n = 0, i = at + 1;
  while (src[i] !== "`") {
    if (src[i] === "$" && src[i + 1] === "{") {
      key += `{${n++}}`; i += 2;
      for (let deep = 1; deep; i++) {
        if (src[i] === "{") deep++; else if (src[i] === "}") deep--;
        else if (src[i] === '"') { i++; while (src[i] !== '"') i += src[i] === "\\" ? 2 : 1; }
        else if (src[i] === "`") i = template(src, i).end;
      }
    } else { if (src[i] === "\\") i++; key += src[i++]; }
  }
  return { key, end: i };
}
export function sentences() {
  const all = new Set(), app = read("public/app.js"), server = read("src/room.js") + read("public/links.js");
  for (const m of app.matchAll(/\bT\((?=")/g)) all.add(literal(app, m.index + 2));
  for (const m of app.matchAll(/\bT(?=`)/g)) all.add(template(app, m.index + 1).key);
  for (const m of app.matchAll(/\bplural\(.+?, "([^"]+)"(?:, "([^"]+)")?\)/g)) all.add(`{0} ${m[1]}|{0} ${m[2] || m[1] + "s"}`);
  for (const m of server.matchAll(/\bsay(?=`)(?!`…)/g)) all.add(template(server, m.index + 3).key);
  for (const m of server.replace(/^\s*\/\/.*$/gm, "").matchAll(/"([A-Z][^"\n]* [^"\n]*)"/g)) all.add(m[1]);
  return [...all];
}
export const language = (code) => JSON.parse(read(`public/lang/${code}.json`));
if (process.argv[1]?.endsWith("sentences.js")) { const have = process.argv[2] ? language(process.argv[2]) : {}; for (const s of sentences()) if (!(s in have)) console.log(s); }
