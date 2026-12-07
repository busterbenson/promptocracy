import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./708.ts";

const flower = { id: "I2", kind: "item", name: "Flower", madeBy: "W4", attrs: { acquired: "708" } };
const board = (catalog: any[] = [flower]) => makeCtx({ catalog, players: [{ ref: "a", x: 0, y: 0, joinedDay: 0 }, { ref: "b", x: 1, y: 0, joinedDay: 1 }, { ref: "c", x: 2, y: 0, joinedDay: 2 }, { ref: "d", x: 3, y: 0 }] });

test("708.1: at night a player who joined after day 1 gets 1 Flower, once; one who joined on day 1 or before, or whose day isn't known, gets none", () => {
  assert.deepEqual(rule.night!(board(), { applied: [] }), [{ type: "grant", player: "c", entry: "I2", count: 1, once: "late-flower" }]);
});
test("708.1: nothing to give until the Flower is in the catalog (703.4)", () => {
  assert.deepEqual(rule.night!(board([]), { applied: [] }), []);
});
