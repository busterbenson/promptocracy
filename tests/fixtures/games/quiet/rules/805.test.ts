import { test } from "node:test";
import assert from "node:assert/strict";
import rule from "./805.ts";

test("805.1: every poster is allowed, whether a note or a comment, and the answer does not depend on the poster", () => {
  assert.equal(rule.rule, 805);
  assert.equal(rule.postNote({} as any, { ref: "a" }, { kind: "note" }), null);
  assert.equal(rule.postNote({} as any, { ref: "b" }, { kind: "comment", note: 3, to: "gremlin" }), null);
});
test("805: the module answers the postNote hook and nothing else (the site stores the posts)", () => {
  assert.deepEqual(Object.keys(rule).sort(), ["postNote", "rule"]);
});
