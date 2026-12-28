// On the admin desk: rough numbers about the site, under Statistics with the feedback's own.
import { h } from "/dom.js";
document.getElementById("feedback").addEventListener("feedback", ({ detail: { people } }) => {
  if (!people) return;
  const desk = document.getElementById("desk"); desk.hidden = false; document.querySelector(".fb-stats")?.append(desk);
  document.getElementById("numbers").replaceChildren(h("tr", {}, ["", "New people", "Came back", "Wheels opened"].map(t => h("th", { scope: "col" }, t))), ...people.map(n => h("tr", {}, h("th", { scope: "row" }, n.name), [n.fresh, n.back, n.wheels].map(x => h("td", {}, x === null ? "–" : String(x))))));
});
