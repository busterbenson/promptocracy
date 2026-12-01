import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./709.ts";

const chest = { id: "S1", kind: "structure", name: "Treasure Chest", madeBy: "W14", attrs: { size: { w: 1, h: 1 } } };
const coins = { id: "I3", kind: "item", name: "Gold coins", madeBy: "W13", attrs: { acquired: "709" } };
const mirage = { id: "S2", kind: "structure", name: "Mirage", madeBy: "W12", attrs: { size: { w: 1, h: 1 } } };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [chest, coins, mirage], players: [{ ref: "a", x: 0, y: 0, ...o.me }], structures: o.structures ?? [{ id: 5, entry: "S1", x: 1, y: 0, z: 0, w: 1, h: 1 }, { id: 6, entry: "S2", x: 3, y: 3, z: 0, w: 1, h: 1 }] });
const step = (x: number, y: number, o: any = {}) => rule.afterAction!(board(o), { ref: "a" }, { kind: "move", to: { x, y, z: 0 } });

test("709.1: stepping onto the chest removes it and gives 2 Gold coins", () => {
  assert.deepEqual(step(1, 0), [{ type: "remove", target: { structure: 5 } }, { type: "grant", player: "a", entry: "I3", count: 2 }]);
});
test("709.1: nothing on another tile, on a Mirage, for the dead, or before the entries exist (703.4)", () => {
  assert.deepEqual(step(2, 0), []);
  assert.deepEqual(step(3, 3), []);
  assert.deepEqual(step(1, 0, { me: { state: "dead", hearts: 0 } }), []);
  assert.deepEqual(step(1, 0, { catalog: [mirage] }), []);
});
test("709.2: the night removes every Mirage and only those", () => {
  assert.deepEqual(rule.night!(board(), { applied: [] }), [{ type: "remove", target: { structure: 6 } }]);
  assert.deepEqual(rule.night!(board({ catalog: [chest] }), { applied: [] }), []);
});
