import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./714.ts";

const blob = { id: "C1", kind: "creature", name: "Blob", attrs: { temper: "hostile", hearts: 3 } };
const moth = { id: "C2", kind: "creature", name: "Moth", attrs: { temper: "neutral", hearts: 2 } };
const board = (creatures: any[], players: any[]) => makeCtx({ catalog: [blob, moth], players, creatures });
const move = (ctx: any, ref: string, x: number, y: number) => rule.afterAction!(ctx, { ref }, { kind: "move", to: { x, y, z: 0 } });
const two = [{ ref: "a", x: 1, y: 0 }, { ref: "b", x: -2, y: 0 }];

test("714.1: a move that completes a flank takes the last heart of a hostile creature", () => {
  assert.deepEqual(move(board([{ id: 7, entry: "C1", x: 0, y: 0, hearts: 1 }], two), "b", -1, 0), [{ type: "hurt", creature: 7, hearts: 1 }]);
});
test("714.1: not a creature with 2 hearts, a neutral one, a move that doesn't complete the flank, or a dead flanker", () => {
  assert.deepEqual(move(board([{ id: 7, entry: "C1", x: 0, y: 0, hearts: 2 }], two), "b", -1, 0), []);
  assert.deepEqual(move(board([{ id: 8, entry: "C2", x: 0, y: 0, hearts: 1 }], two), "b", -1, 0), []);
  assert.deepEqual(move(board([{ id: 7, entry: "C1", x: 0, y: 0, hearts: 1 }], two), "b", -1, 1), []);
  assert.deepEqual(move(board([{ id: 7, entry: "C1", x: 0, y: 0, hearts: 1 }], [two[0], { ...two[1], state: "dead", deadDay: 1 }]), "b", -1, 0), []);
});
test("714.1: no other action is this rule's", () => {
  assert.deepEqual(rule.afterAction!(board([{ id: 7, entry: "C1", x: 0, y: 0, hearts: 1 }], two), { ref: "b" }, { kind: "strike", creature: 7 }), []);
});
test("714.1: the fixture's bad tile returns a hurt for a creature that isn't on the board", () => {
  assert.deepEqual(move(board([], two), "b", 3, -3), [{ type: "hurt", creature: 999999, hearts: 1 }]);
});
