import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx, validateEffect } from "promptocracy/engine/testing";
import rule from "./710.ts";

const catalog = [{ id: "I1", kind: "item", name: "Flower", attrs: { acquired: "706" } }, { id: "I2", kind: "item", name: "Pebble", attrs: { acquired: "704" } }];
const board = (acquired: number[], o: any = {}) => makeCtx({ catalog, day: o.day ?? 6, rng: o.rng, players: [{ ref: "a", x: 0, y: 0, state: o.state ?? "living", items: acquired.length ? { I2: acquired.length } : {}, acquired: acquired.length ? { I2: acquired } : {} }] });
const use = (acquired: number[], o: any = {}, entry = "I2") => rule.useItem!(board(acquired, o), { ref: "a" }, entry);

test("710.1: a Pebble can be used from the day after it was acquired (the oldest unit counts)", () => {
  assert.equal(use([5]), null);
  assert.equal(use([1, 6]), null);
  assert.match(use([6])!.error, /from the day after/);
});
test("710.1: a rule about other items says nothing; a dead player is refused; holding none is the engine's to say", () => {
  assert.equal(use([5], {}, "I1"), undefined);
  assert.match(use([5], { state: "dead" })!.error, /living player/);
  assert.equal(use([]), null);
});
test("710.1: a use gives 1 to 5 Flowers from the rule's own random draw", () => {
  const draw = (v: number) => (rule.afterAction!(board([1], { rng: () => v }), { ref: "a" }, { kind: "use_item", entry: "I2" }) as any)[0];
  assert.deepEqual(draw(0), { type: "grant", player: "a", entry: "I1", count: 1 });
  assert.equal(draw(0.999).count, 5);
  assert.deepEqual(rule.afterAction!(board([1]), { ref: "a" }, { kind: "move", to: { x: 1, y: 0, z: 0 } }), []);
  assert.deepEqual(rule.afterAction!(board([1]), { ref: "a" }, { kind: "use_item", entry: "I1" }), []);
});
test("710.1: at night every Pebble acquired 5 or more days ago is taken", () => {
  const night = (acquired: number[], day = 6) => rule.night!(board(acquired, { day }), { applied: [] }) as any[];
  assert.deepEqual(night([0, 1, 1, 2, 5]), [{ type: "take", player: "a", entry: "I2", count: 3 }]);
  assert.deepEqual(night([2, 5]), []);
  assert.deepEqual(night([]), []);
  assert.equal(validateEffect(night([1])[0]), null);
});
