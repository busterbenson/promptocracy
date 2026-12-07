import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./709.ts";

const chest = { id: "S1", kind: "structure", name: "Treasure Chest", madeBy: "W14", attrs: { size: { w: 2, h: 1 } } };
const coins = { id: "I3", kind: "item", name: "Gold coins", madeBy: "W13", attrs: { acquired: "709" } };
const s5 = { id: 5, entry: "S1", x: 3, y: 0, z: 0, w: 2, h: 1 };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [chest, coins], players: [{ ref: "a", x: 0, y: 0, ...o.me }], structures: [s5] });
const ask = (verb: string, o: any = {}) => rule.structureAction!(board(o), { ref: "a" }, s5, verb);

test("709.1: next to the chest, or on it, a living player may open it", () => {
  assert.equal(ask("open", { me: { x: 2, y: 1 } }), null);
  assert.equal(ask("open", { me: { x: 4, y: 0 } }), null);
  assert.equal(ask("open", { me: { x: 5, y: -1 } }), null);
});
test("709.1: far away, dead, or before the entry exists: refused with a reason, or no say", () => {
  assert.match((ask("open", { me: { x: 0, y: 0 } }) as any).error, /next to the chest/);
  assert.equal((ask("open", { me: { x: 2, y: 0, state: "dead", hearts: 0 } }) as any).status, 403);
  assert.equal(ask("open", { catalog: [] }), undefined);
});
test("709.2: a chest can be shaken but a shake is always refused; another verb is no say", () => {
  assert.match((ask("shake", { me: { x: 2, y: 0 } }) as any).error, /stays shut/);
  assert.equal(ask("kick"), undefined);
});
test("709.1: the chest offers open and shake, and nothing else offers anything", () => {
  assert.deepEqual(rule.structureVerbs!(board(), s5), ["open", "shake", "polish"]);
  assert.equal(rule.structureVerbs!(board(), { ...s5, entry: "S2" }), undefined);
});
test("709.1: polishing is allowed next to the chest and grants 1 coin and keeps the chest", () => {
  assert.equal(ask("polish", { me: { x: 2, y: 1 } }), null);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "structure_action", structure: 5, verb: "polish" }), [{ type: "grant", player: "a", entry: "I3", count: 1 }]);
});
test("709.1: opening removes the chest and gives 2 Gold coins; nothing for another action or verb", () => {
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "structure_action", structure: 5, verb: "open" }), [{ type: "remove", target: { structure: 5 } }, { type: "grant", player: "a", entry: "I3", count: 2 }]);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "structure_action", structure: 5, verb: "shake" }), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "move", to: { x: 3, y: 0, z: 0 } }), []);
});
