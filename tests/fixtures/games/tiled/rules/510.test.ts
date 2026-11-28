import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./510.ts";

const tiles = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0, entry: "T2" }, { x: 2, y: 0, z: 0, entry: "T1" }];
const left = [{ x: 1, y: 0, player: "a" }, { x: 2, y: 0, player: "a" }];
const ask = (to: any, o: any = {}) => rule.actionAllowed!(makeCtx({ tiles, ...o }), { ref: "b" }, { kind: "move", to });

test("510.1: a Bog tile a piece left today is refused with a 409", () => {
  assert.deepEqual(ask({ x: 1, y: 0, z: 0 }, { leftToday: left }), { error: "That tile stinks until tomorrow (510.1).", status: 409 });
});
test("510.1: a Bog tile nobody left today is fine (the control: recording changes nothing until a rule uses it)", () => {
  assert.equal(ask({ x: 1, y: 0, z: 0 }), null);
});
test("510.1: a tile that is not a Bog is fine, though a piece left it today", () => {
  assert.equal(ask({ x: 2, y: 0, z: 0 }, { leftToday: left }), null);
});
test("510.1: a question (no destination) and other actions pass", () => {
  assert.equal(rule.actionAllowed!(makeCtx({ tiles, leftToday: left }), { ref: "b" }, { kind: "move" }), null);
  assert.equal(rule.actionAllowed!(makeCtx({ tiles, leftToday: left }), { ref: "b" }, { kind: "propose" }), null);
});
