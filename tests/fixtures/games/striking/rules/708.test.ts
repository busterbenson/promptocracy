import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./708.ts";

const blob = { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } };
const moth = { id: "C2", kind: "creature", name: "Moth", attrs: { temper: "neutral", hearts: 2 } };
const wisp = { id: "C3", kind: "creature", name: "Wisp", attrs: { temper: "hostile" } };
const board = (o: any = {}) => makeCtx({ catalog: [blob, moth, wisp], players: o.players ?? [{ ref: "m", x: 0, y: 0 }], creatures: o.creatures ?? [
  { id: 7, entry: "C1", x: 1, y: 0, hearts: 3 }, { id: 8, entry: "C2", x: 1, y: 1, hearts: 2 }, { id: 9, entry: "C1", x: 4, y: 4, hearts: 3 }, { id: 10, entry: "C1", x: 1, y: 0, hearts: 1 }, { id: 11, entry: "C3", x: 0, y: 1, hearts: null }] });
const strike = (id: number, o: any = {}) => rule.strikeCreature!(board(o), { ref: "m" }, id);
const after = (id: number, o: any = {}) => rule.afterAction!(board(o), { ref: "m" }, { kind: "strike", creature: id });

test("708.1: a living player next to a hostile creature may strike it, diagonals included", () => {
  assert.equal(strike(7), null);
  assert.equal(strike(7, { players: [{ ref: "m", x: 0, y: 1 }] }), null);
});
test("708.1: not when it is not next to you, not hostile, not on the board, or you are not living", () => {
  assert.match(strike(9)!.error, /next to it/);
  assert.match(strike(8)!.error, /hostile creature/);
  assert.match(strike(99)!.error, /isn't on the board/);
  assert.match(strike(7, { players: [{ ref: "m", x: 0, y: 0, state: "dead", deadDay: 1 }] })!.error, /living player/);
  assert.match(strike(7, { players: [{ ref: "m", x: 0, y: 0, state: "ghost", deadDay: 1 }] })!.error, /living player/);
});
test("708.1: a strike takes 1 heart", () => {
  assert.deepEqual(after(7), [{ type: "hurt", creature: 7, hearts: 1 }]);
});
test("708.1: its last heart goes only while two living players flank it; otherwise it stays at 1", () => {
  const flank = [{ ref: "m", x: 0, y: 0 }, { ref: "n", x: 2, y: 0 }];
  assert.deepEqual(after(10), []);
  assert.deepEqual(after(10, { players: flank }), [{ type: "hurt", creature: 10, hearts: 1 }]);
  assert.deepEqual(after(10, { players: [flank[0], { ...flank[1], state: "dead", deadDay: 1 }] }), []);
});
test("708.1: a creature with no hearts loses none, and no other action is this rule's", () => {
  assert.deepEqual(after(11), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "move", to: { x: 0, y: 1, z: 0 } }), []);
});
