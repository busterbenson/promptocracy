import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGame, makeCtx, parseRulesMd } from "promptocracy/engine/testing";
import rule from "./506.ts";

const { rulesMd } = await loadGame(import.meta.url);
const at = (ref: string, x: number, y: number) => ({ ref, x, y, z: 0 }) as any;

test("506: a player who left a tile today is moved 1 step north, once", () => {
  const ctx = makeCtx({ day: 2, players: [at("a", 0, 0), at("b", 2, 2)], leftToday: [{ x: 0, y: -1, z: 0, player: "a" }, { x: 0, y: -2, z: 0, player: "a" }] });
  assert.deepEqual(rule.night!(ctx, { applied: [] }), [{ type: "move", player: "a", to: { x: 0, y: 1, z: 0 }, reason: "Footprints" }]);
});
test("506: nobody left a tile today, no effect", () => {
  assert.deepEqual(rule.night!(makeCtx({ day: 2, players: [at("a", 0, 0)] }), { applied: [] }), []);
});
test("506 is in the text", () => {
  assert.ok(parseRulesMd(rulesMd).rules.some((r) => r.number === 506));
});
