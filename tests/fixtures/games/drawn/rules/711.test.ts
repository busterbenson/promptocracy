import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./711.ts";

const flower = { id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: {} };
const blob = { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } };
const moth = { id: "C2", kind: "creature", name: "Moth", attrs: { temper: "neutral", hearts: 2 } };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [flower, blob, moth], players: [{ ref: "a", x: 0, y: 0, ...o.me }], creatures: [{ id: 7, entry: "C1", x: 1, y: 0, hearts: 3 }, { id: 8, entry: "C2", x: 0, y: 1, hearts: 2 }],
  today: { gives: o.gives ?? [], pickups: [], moves: [] } });
const give = (creature: number, o: any = {}) => rule.afterAction!(board(o), { ref: "a" }, { kind: "give_creature", creature, entry: "I1" });

test("711.1: the first Flower to a hostile creature today gives 3 points", () => {
  assert.deepEqual(give(7), [{ type: "points", player: "a", delta: 3, reason: "the first Flower to a hostile creature today (711.1)" }]);
});
test("711.1: not when someone already gave a hostile creature a Flower today, but a give to a player or a neutral creature does not count", () => {
  assert.deepEqual(give(7, { gives: [{ giver: "b", entry: "I1", to: { creature: 7, entry: "C1" } }] }), []);
  assert.equal(give(7, { gives: [{ giver: "b", entry: "I1", to: { player: "c" } }, { giver: "b", entry: "I1", to: { creature: 8, entry: "C2" } }] }).length, 1);
});
test("711.1: nothing for a neutral creature, another action, another item, a player who is not living, or before the Flower exists (703.4)", () => {
  assert.deepEqual(give(8), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "move", to: { x: 1, y: 0, z: 0 } }), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "give_creature", creature: 7, entry: "I2" }), []);
  assert.deepEqual(give(7, { me: { state: "dead", hearts: 0, deadDay: 1 } }), []);
  assert.deepEqual(give(7, { catalog: [blob] }), []);
});
