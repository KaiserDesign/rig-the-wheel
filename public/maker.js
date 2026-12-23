// On the feedback page, for the maker only: rough numbers about the site, under the list.
import { h } from "/dom.js";
document.getElementById("feedback").addEventListener("feedback", ({ detail: { people } }) => {
  if (!people) return;
  document.getElementById("desk").hidden = false;
  document.getElementById("numbers").replaceChildren(h("tr", {}, ["Last", "New people", "Came back", "Wheels opened"].map(t => h("th", { scope: "col" }, t))), ...people.map(n => h("tr", {}, h("th", { scope: "row" }, `${n.days} days`), [n.fresh, n.back, n.wheels].map(x => h("td", {}, String(x))))));
});
