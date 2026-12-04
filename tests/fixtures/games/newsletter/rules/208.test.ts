import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./208.ts";

const feature = { id: "F1", kind: "feature", name: "The Daily Gremlin", madeBy: "W19", attrs: {}, day: 0 };

test("208.1: with the feature in the catalog the night asks for exactly one newsletter, under its id", () => {
  assert.deepEqual(rule.night!(makeCtx({ catalog: [feature] }), { applied: [] }), [{ type: "newsletter", entry: "F1" }]);
});
test("208.1: without the feature the night asks for nothing", () => {
  assert.deepEqual(rule.night!(makeCtx({ catalog: [] }), { applied: [] }), []);
});
