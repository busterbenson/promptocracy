import { test } from "node:test";
import assert from "node:assert/strict";
import rule from "./805.ts";

const ctx = { catalog: [{ id: "S2", kind: "structure", name: "Notice Board", madeBy: "W12" }] } as any;

test("805.1: every poster is allowed, whether a note or a comment, and the answer does not depend on the poster", () => {
  assert.equal(rule.rule, 805);
  assert.equal(rule.postNote(ctx, { ref: "a" }, { kind: "note" }), null);
  assert.equal(rule.postNote(ctx, { ref: "b" }, { kind: "comment", note: 3, to: "gremlin" }), null);
});
test("805: with no W12 entry in the catalog the rule says nothing (703.4)", () => {
  assert.equal(rule.postNote({ catalog: [] } as any, { ref: "a" }, { kind: "note" }), undefined);
});
test("805: the module answers the postNote hook and nothing else (the site stores the posts)", () => {
  assert.deepEqual(Object.keys(rule).sort(), ["postNote", "rule"]);
});
