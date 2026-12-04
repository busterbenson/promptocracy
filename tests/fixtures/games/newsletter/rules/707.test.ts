import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./707.ts";

const flower = { id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: { acquired: "706" } };
const blob = { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } };
const moth = { id: "C2", kind: "creature", name: "Moth", attrs: { temper: "neutral", hearts: 2 } };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [flower, blob, moth], players: [{ ref: "m", x: 0, y: 0, items: { I1: 1 }, ...o.me }], creatures: [{ id: 7, entry: "C1", x: 1, y: 0, hearts: 3 }, { id: 8, entry: "C2", x: 1, y: 1, hearts: 2 }, { id: 9, entry: "C1", x: 4, y: 4, hearts: 3 }] });
const give = (creature: number, o: any = {}) => rule.giveCreature!(board(o), { ref: "m" }, creature, o.entry ?? "I1");

test("707.1: a living player next to a creature may give it a Flower (diagonals count)", () => {
  assert.equal(give(7), null);
  assert.equal(give(8), null);
});
test("707.1: not when the creature is not next to you, or is not on the board", () => {
  assert.match(give(9)!.error, /next to it/);
  assert.match(give(99)!.error, /isn't on the board/);
});
test("707.1: not by a dead player or a Ghost", () => {
  assert.match(give(7, { me: { state: "dead", deadDay: 1 } })!.error, /living player/);
  assert.match(give(7, { me: { state: "ghost", deadDay: 1 } })!.error, /living player/);
});
test("707.1: says nothing (undefined) about another item, or when no Flower is in the catalog (703.4)", () => {
  assert.equal(give(7, { entry: "I2" }), undefined);
  assert.equal(give(7, { catalog: [blob] }), undefined);
});
test("707.1: a hostile creature eats the Flower and loses 1 heart; a neutral one keeps it", () => {
  const act = (c: number, o: any = {}) => rule.afterAction!(board(o), { ref: "m" }, { kind: "give_creature", creature: c, entry: o.entry ?? "I1" });
  assert.deepEqual(act(7), [{ type: "eat", creature: 7, entry: "I1" }, { type: "hurt", creature: 7, hearts: 1 }]);
  assert.deepEqual(act(8), []);
});
test("707.1: nothing after any other action, another item or a creature not on the board", () => {
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "move", to: { x: 0, y: 1, z: 0 } }), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "give_creature", creature: 7, entry: "I2" }), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "give_creature", creature: 99, entry: "I1" }), []);
});
