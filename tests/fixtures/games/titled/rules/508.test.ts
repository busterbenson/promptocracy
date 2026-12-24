import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGame, makeCtx, parseRulesMd, validateEffect } from "promptocracy/engine/testing";
import rule from "./508.ts";

const { rulesMd } = await loadGame(import.meta.url);
const at = (ref: string, score: number, state = "living") => ({ ref, x: 0, y: 0, z: 0, state, score }) as any;

test("508: the living player with the most points gets 5 points, told in the night's log; the first on a tie", () => {
  const out = rule.night!(makeCtx({ day: 2, players: [at("a", 99, "dead"), at("b", 3), at("c", 7)] }), { applied: [] });
  assert.deepEqual(out, [{ type: "log", template: "A windfall blew in (508.1).", args: {} }, { type: "points", player: "c", delta: 5, reason: "a windfall (508.1)" }]);
  for (const e of out) assert.equal(validateEffect(e), null);
  assert.equal(rule.night!(makeCtx({ day: 2, players: [at("a", 0), at("b", 0)] }), { applied: [] })[1].player, "a");
});
test("508 is in the text", () => {
  assert.ok(parseRulesMd(rulesMd).rules.some((r) => r.number === 508));
});
