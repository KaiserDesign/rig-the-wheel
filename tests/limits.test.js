import { test } from "node:test";
import assert from "node:assert/strict";
import { addressOf } from "../src/common.js";

test("one home's IPv6 addresses count as one, others don't", () => {
  for (const ip of ["2a02:0a40:1:2:3:4:5:6", "2a02:a40:1:2::9", "2A02:A40:1:2:ffff::"]) assert.equal(addressOf(ip), "2a02:a40:1:2", ip);
  assert.equal(addressOf("2a02::1"), "2a02:0:0:0"); assert.notEqual(addressOf("2a02:a40:1:3::9"), "2a02:a40:1:2");
  assert.equal(addressOf("203.0.113.7"), "203.0.113.7"); assert.equal(addressOf("::ffff:203.0.113.7"), "203.0.113.7"); assert.equal(addressOf(null), "local");
});
