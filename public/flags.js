// The little flag on the language button, one for each language in LANGS. Drawn here, because Windows shows flag emoji as two letters.
const part = (tag, props) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); return e; };
const box = (fill, x, y, width, height) => ["rect", { fill, x, y, width, height }];
export const FLAGS = {
  en: [box("#fff", 0, 0, 24, 16), ...[0, 1, 2, 3].map(i => box("#b22234", 0, i * 4.57, 24, 2.29)), box("#3c3b6e", 0, 0, 11, 9.14), ...[2, 5.5, 9].flatMap(cx => [2.3, 6.8].map(cy => ["circle", { fill: "#fff", cx, cy, r: 0.9 }]))],
  es: [box("#aa151b", 0, 0, 24, 16), box("#f1bf00", 0, 4, 24, 8)],
  fr: [box("#0055a4", 0, 0, 8, 16), box("#fff", 8, 0, 8, 16), box("#ef4135", 16, 0, 8, 16)],
  pt: [box("#009c3b", 0, 0, 24, 16), ["path", { fill: "#ffdf00", d: "M12 2L22 8L12 14L2 8Z" }], ["circle", { fill: "#002776", cx: 12, cy: 8, r: 3.4 }]],
  ja: [box("#fff", 0, 0, 24, 16), ["circle", { fill: "#bc002d", cx: 12, cy: 8, r: 4.8 }]],
};
export function flag(code) {
  const svg = part("svg", { viewBox: "0 0 24 16", class: "flag", "aria-hidden": "true" });
  svg.append(...(FLAGS[code] || []).map(([tag, props]) => part(tag, props)));
  return svg;
}
