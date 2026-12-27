// On the maker's desk: rough numbers about the site, over the feedback. Closed, it says the last week in one line.
import { h } from "/dom.js";
document.getElementById("feedback").addEventListener("feedback", ({ detail: { people } }) => {
  if (!people) return;
  document.getElementById("desk").hidden = false;
  document.getElementById("gist").textContent = `The site in numbers: ${people[0].fresh} new, ${people[0].back} came back, ${people[0].wheels} wheels in the last 7 days`;
  document.getElementById("numbers").replaceChildren(h("tr", {}, ["", "New people", "Came back", "Wheels opened"].map(t => h("th", { scope: "col" }, t))), ...people.map(n => h("tr", {}, h("th", { scope: "row" }, n.name), [n.fresh, n.back, n.wheels].map(x => h("td", {}, x === null ? "–" : String(x))))));
});
