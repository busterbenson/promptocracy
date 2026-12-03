import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule, { LIMERICK, SECRET } from "./713.ts";

const toad = { id: "C3", kind: "creature", name: "Toad", madeBy: "W30", attrs: {}, day: 2 };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [toad], players: [{ ref: "a", x: 0, y: 1 }, { ref: "b", x: 5, y: 5, state: "dead", deadDay: 1, hearts: 0 }], visits: o.visits ?? [] });
const move = (x = SECRET.x, y = SECRET.y) => ({ kind: "move", to: { x, y, z: 0 } });
const at = (player: string, day: number) => ({ player, ...SECRET, day });

test("713.1: a move onto the secret tile shows that player the Toad's card", () => {
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, move()), [{ type: "showCard", player: "a", entry: "C3", text: LIMERICK }]);
});
test("713.1: no card for a move elsewhere, another action, a dead player, or before the Toad exists", () => {
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, move(0, 0)), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "a" }, { kind: "give_item" } as any), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "b" }, move()), []);
  assert.deepEqual(rule.afterAction!(board({ catalog: [] }), { ref: "a" }, move()), []);
});
test("713.2: the third find (earlier visits after the Toad's day, plus this one) gives 10 points, and only that one", () => {
  const two = board({ visits: [at("a", 3), at("a", 4)] }), three = board({ visits: [at("a", 3), at("a", 4), at("a", 5)] }), one = board({ visits: [at("a", 3)] });
  assert.ok(rule.afterAction!(two, { ref: "a" }, move()).some((e: any) => e.type === "points" && e.delta === 10));
  assert.ok(!rule.afterAction!(one, { ref: "a" }, move()).some((e: any) => e.type === "points"));
  assert.ok(!rule.afterAction!(three, { ref: "a" }, move()).some((e: any) => e.type === "points"), "a 4th find gives nothing");
});
test("713.2: visits on or before the day the Toad was made, and other players' visits, do not count", () => {
  const old = board({ visits: [at("a", 1), at("a", 2), at("b", 3), at("b", 4)] });
  assert.ok(!rule.afterAction!(old, { ref: "a" }, move()).some((e: any) => e.type === "points"));
});
test("713.1: the night shows the first living player a card", () => {
  assert.deepEqual(rule.night!(board(), { applied: [] }), [{ type: "showCard", player: "a", entry: "C3", text: "A night card." }]);
  assert.deepEqual(rule.night!(board({ catalog: [] }), { applied: [] }), []);
});
