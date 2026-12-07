import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./712.ts";

const shade = { id: "S1", kind: "structure", name: "Shade", madeBy: "W20", attrs: { size: { w: 1, h: 1 } }, drawings: 3 };
const board = (o: any = {}) => makeCtx({ catalog: o.catalog ?? [shade], players: [{ ref: "a", x: 2, y: 3, state: "dead", deadDay: 1, hearts: 0 }, { ref: "b", x: 4, y: 5 }], structures: o.structures ?? [] });

test("712.1: a Shade goes under the first living player, with the under option, in a random one of its 3 drawings (makeCtx's rng is 0.5: the second)", () => {
  assert.deepEqual(rule.night!(board(), { applied: [] }), [{ type: "place", entry: "S1", tile: { x: 4, y: 5, z: 0 }, under: true, variant: 1 }]);
});
test("712.1: not when a structure is already on that tile, or before the entry exists (703.4)", () => {
  assert.deepEqual(rule.night!(board({ structures: [{ id: 1, entry: "S1", x: 4, y: 5, z: 0, w: 1, h: 1 }] }), { applied: [] }), []);
  assert.deepEqual(rule.night!(board({ catalog: [] }), { applied: [] }), []);
});
