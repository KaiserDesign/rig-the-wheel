// Languages. The English sentence in the code is also its key; a language is one file, lang/<code>.json, from English to its own.
// A sentence it lacks shows in English. To add one: copy lang/es.json, translate the right-hand sides, add it to LANGS, run npm test.
//
//   T("Start a wheel")          a plain sentence
//   T`${name} joined`           one with something in it; its key is "{0} joined"
//   plural(3, "list")           its key is "{0} list|{0} lists"; the translation has "one|many", or an object for languages with more forms
//   say`${name} is hosting`     for the server: the English text, with what the page needs to translate it
export const LANGS = { en: "English", es: "Español", fr: "Français", pt: "Português (Brasil)", ja: "日本語" };
export let lang = "en";
let words = {};

const keyOf = (parts) => parts.reduce((all, x, i) => `${all}{${i - 1}}${x}`);
const fill = (text, a = []) => text.replace(/\{(\d)\}/g, (as, i) => a[i] ?? as);
export const tr = (key, a) => fill(typeof words[key] === "string" ? words[key] : key, a);
export const T = (s, ...a) => (typeof s === "string" ? tr(s) : tr(keyOf(s), a));
export const say = (s, ...a) => ({ text: fill(keyOf(s), a), k: keyOf(s), a });
export const hear = (m) => tr(m.k ?? m.text, m.a);      // what the server said, in this language
export const plural = (n, one, many = one + "s") => {
  const own = words[`{0} ${one}|{0} ${many}`], kind = new Intl.PluralRules(own ? lang : "en").select(n);
  const forms = own || `{0} ${one}|{0} ${many}`;
  if (typeof forms === "object") return fill(forms[kind] ?? forms.other, [n]);
  const [single, rest] = forms.split("|");
  return fill(kind === "one" ? single : rest, [n]);
};
export const listOf = (names) => new Intl.ListFormat(lang === "en" ? "en-GB" : lang).format(names);

// The language chosen here before, or the first one the browser asks for that exists.
export async function loadWords() {
  let want = null;
  try { want = localStorage.getItem("lang"); } catch {}
  if (!Object.hasOwn(LANGS, want ?? "")) want = (navigator.languages || []).map(l => l.slice(0, 2).toLowerCase()).find(l => Object.hasOwn(LANGS, l)) || "en";
  if (want !== "en") try { words = await fetch(`/lang/${want}.json`).then(r => r.json()); lang = want; } catch { words = {}; }
  document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
}
export function chooseLang(to) {
  try { localStorage.setItem("lang", to); } catch {}
  location.reload();
}
