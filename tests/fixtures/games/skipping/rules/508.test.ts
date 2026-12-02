import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGame, makeCtx, parseRulesMd, validateEffect } from "promptocracy/engine/testing";
import rule from "./508.ts";

const { rulesMd } = await loadGame(import.meta.url);
const at = (ref: string, state = "living") => ({ ref, x: 0, y: 0, z: 0, state }) as any;

test("508: the first living player gets 100 points, told in the night's log", () => {
  const out = rule.night!(makeCtx({ day: 2, players: [at("a", "dead"), at("b"), at("c")] }), { applied: [] });
  assert.deepEqual(out, [{ type: "log", template: "A windfall blew in (508.1).", args: {} }, { type: "points", player: "b", delta: 100, reason: "a windfall (508.1)" }]);
  for (const e of out) assert.equal(validateEffect(e), null);
});
test("508: nobody living, no effect", () => {
  assert.deepEqual(rule.night!(makeCtx({ day: 2, players: [at("a", "dead")] }), { applied: [] }), []);
});
test("508 is in the text", () => {
  assert.ok(parseRulesMd(rulesMd).rules.some((r) => r.number === 508));
});
