import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./711.ts";

const flower = { id: "I1", kind: "item", name: "Flower", madeBy: "W4", attrs: {} };
const gives = [{ giver: "a", entry: "I1", to: { creature: 7, entry: "C1" } }, { giver: "b", entry: "I1", to: { player: "a" } }];
const marks = (ref: string, o: any = {}) => { const ctx = makeCtx({ catalog: o.catalog ?? [flower], today: { gives: o.gives ?? gives }, players: [{ ref: "a", state: "living" }, { ref: "b", state: "living" }, { ref: "d", state: o.state ?? "dead" }] }); return rule.avatarMarks!(ctx, ctx.players.find((p) => p.ref === ref)!); };

test("711.1: a living player who gave a Flower to a creature today is marked with it", () => {
  assert.deepEqual(marks("a"), ["I1"]);
});
test("711.1: a give to a player marks nobody, and a player who gave nothing is not marked", () => {
  assert.equal(marks("b"), undefined);
  assert.equal(marks("a", { gives: [] }), undefined);
});
test("711.1: a dead player is not marked, and with no Flower in the catalog there is nothing to draw", () => {
  assert.equal(marks("d", { gives: [{ giver: "d", entry: "I1", to: { creature: 7, entry: "C1" } }] }), undefined);
  assert.equal(marks("a", { catalog: [] }), undefined);
});
