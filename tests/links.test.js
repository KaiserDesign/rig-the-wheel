import test from "node:test";
import assert from "node:assert/strict";
import { readLink } from "../public/links.js";

const page = "https://www.notion.so/My-Page-0123456789abcdef";
test("a link is found however it was pasted", () => {
  for (const [pasted, url] of [
    ["https://www.pinterest.com/", "https://www.pinterest.com/"], ["zippos.com/menu", "https://zippos.com/menu"], [page + "?pvs=4", page + "?pvs=4"],
    ["notion://www.notion.so/My-Page-0123456789abcdef", page], [`My Page ${page}`, page], [`[My Page](${page})`, page], [`<${page}>`, page], [`"${page}"`, page], [`${page}\n`, page],
    ["https://en.wikipedia.org/wiki/Mercury_(planet)", "https://en.wikipedia.org/wiki/Mercury_(planet)"],
  ]) { assert.equal(readLink(pasted).url, url, pasted); }
});
test("anything else is refused, with a reason that says what to do", () => {
  for (const [pasted, why] of [["banana", /"banana" isn't a web address/], ["two words", /no web address/], ["slack://open", /only open in an app/], ["javascript:alert(1)", /only open in an app/], ["https://a:b@x.com", /password/], ["https://x.com/" + "a".repeat(600), /too long/], ["dots..com", /isn't a web address/]]) {
    const r = readLink(pasted); assert.equal(r.url, undefined, pasted); assert.match(r.why, why);
  }
});
