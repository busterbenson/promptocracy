import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./712.ts";

test("712.1: the moon condition holds on even days and not on odd ones", () => {
  assert.equal(rule.moonCondition!(makeCtx({ day: 4 })), true);
  assert.equal(rule.moonCondition!(makeCtx({ day: 5 })), false);
});
