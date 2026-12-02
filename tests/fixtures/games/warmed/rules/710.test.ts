import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./710.ts";

const board = (...ps: any[]) => makeCtx({ players: ps.map((p, i) => ({ ref: "abc"[i], x: i, y: 0, hearts: 3, ...p })) });

test("710.1: a living player who moves gets 1 heart back", () => {
  assert.deepEqual(rule.afterAction!(board({}), { ref: "a" }, { kind: "move", to: { x: 1, y: 0, z: 0 } }), [{ type: "heal", player: "a", hearts: 1 }]);
});
test("710.1: nothing after another action, or for a player who is not living", () => {
  assert.deepEqual(rule.afterAction!(board({}), { ref: "a" }, { kind: "give_item" } as any), []);
  assert.deepEqual(rule.afterAction!(board({ state: "dead", hearts: 0, deadDay: 1 }), { ref: "a" }, { kind: "move", to: { x: 1, y: 0, z: 0 } }), []);
});
test("710.2: the night heals the living player with the fewest hearts by 2, the first listed on a tie, and only the living", () => {
  assert.deepEqual(rule.night!(board({ hearts: 3 }, { hearts: 1 }, { hearts: 1 }), { applied: [] }), [{ type: "heal", player: "b", hearts: 2 }]);
  assert.deepEqual(rule.night!(board({ state: "dead", hearts: 0, deadDay: 1 }, { hearts: 2 }), { applied: [] }), [{ type: "heal", player: "b", hearts: 2 }]);
  assert.deepEqual(rule.night!(board({ state: "dead", hearts: 0, deadDay: 1 }), { applied: [] }), []);
});
