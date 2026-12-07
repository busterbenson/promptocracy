import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./708.ts";

const pinecone = { id: "I1", kind: "item", name: "Pinecone", madeBy: "W11", attrs: { acquired: "708" } };
const flower = { id: "I2", kind: "item", name: "Flower", madeBy: "W4", attrs: { acquired: "708" } };
const board = (catalog: any[] = [pinecone, flower]) => makeCtx({ catalog, players: [{ ref: "a", x: 0, y: 0 }, { ref: "b", x: 1, y: 0, state: "dead", hearts: 0 }, { ref: "c", x: 2, y: 0 }] });

test("708.1: a joiner gets 3 Pinecones, once", () => {
  assert.deepEqual(rule.onJoin!(board(), { ref: "a" }), [{ type: "grant", player: "a", entry: "I1", count: 3, once: "start-pack" }]);
});
test("708.1: nothing to give until the Pinecone is in the catalog (703.4)", () => {
  assert.deepEqual(rule.onJoin!(board([flower]), { ref: "a" }), []);
  assert.deepEqual(rule.night!(board([]), { applied: [] }), []);
});
test("708.1, 708.2: at night each living player gets the start pack (once) and 1 Flower; the dead get nothing", () => {
  const out = rule.night!(board(), { applied: [] });
  assert.deepEqual(out.map((e: any) => [e.player, e.entry, e.count, e.once ?? null]), [["a", "I1", 3, "start-pack"], ["a", "I2", 1, null], ["c", "I1", 3, "start-pack"], ["c", "I2", 1, null]]);
});
test("708.3: while a Mirage is on the board, the night puts a second one on the first charted tile no structure covers", () => {
  const mirage = { id: "S2", kind: "structure", name: "Mirage", madeBy: "W12", attrs: { size: { w: 1, h: 1 } } };
  const tiles = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }];
  const ctx = (structures: any[]) => makeCtx({ catalog: [mirage], tiles, players: [], structures });
  assert.deepEqual(rule.night!(ctx([{ id: 5, entry: "S2", x: 0, y: 0, z: 0, w: 1, h: 1 }]), { applied: [] }), [{ type: "place", entry: "S2", tile: { x: 1, y: 0, z: 0 }, under: true }]);
  assert.deepEqual(rule.night!(ctx([]), { applied: [] }), []);
});
