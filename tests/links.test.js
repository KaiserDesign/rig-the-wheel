import test from "node:test";
import assert from "node:assert/strict";
import { readLink } from "../public/links.js";
import { lookable, readPage } from "../src/preview.js";

const page = "https://www.notion.so/My-Page-0123456789abcdef";
test("a preview only ever looks at real websites", () => {
  for (const yes of ["https://example.com/a", "http://sub.example.co.uk"]) assert.ok(lookable(yes), yes);
  for (const no of ["http://127.0.0.1/", "http://10.0.0.1", "http://[::1]/", "http://2130706433/", "http://0x7f.1/", "http://localhost/", "http://a.localhost", "http://router.local", "http://x.internal", "https://example.com:8080/", "https://a:b@example.com", "ftp://example.com", "javascript:alert(1)", "nonsense"]) assert.ok(!lookable(no), no);
});
test("a preview takes the title, a line and the picture, as plain text", () => {
  const p = readPage(`<html><head><title>Old</title><meta property="og:title" content="Tom &amp; Jerry&#39;s &lt;b&gt;"><meta content='Good  bread' name=description><meta property="og:image" content="/pic.jpg"></head>`, "https://example.com/a/b");
  assert.deepEqual(p, { title: "Tom & Jerry's <b>", about: "Good bread", pic: "https://example.com/pic.jpg" });
  assert.deepEqual(readPage("<title>Only this</title>", "https://example.com"), { title: "Only this", about: "", pic: null }); assert.equal(readPage('<meta property="og:image" content="http://127.0.0.1/x.png">', "https://example.com").pic, null);
});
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
