import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGame, makeCtx, parseRulesMd } from "promptocracy/engine/testing";
import rule from "./507.ts";

const { rulesMd } = await loadGame(import.meta.url);

test("507: the night code always throws", () => {
  assert.throws(() => rule.night!(makeCtx({ day: 2 }), { applied: [] }), /the tripwire snapped/);
});
test("507 is in the text", () => {
  assert.ok(parseRulesMd(rulesMd).rules.some((r) => r.number === 507));
});
