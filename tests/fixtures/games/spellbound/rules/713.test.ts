import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx, validateEffect } from "promptocracy/engine/testing";
import rule from "./713.ts";

const book = { id: "I2", kind: "item", name: "DIY Spellbook", madeBy: "W15", attrs: {} };
const pl = (ref: string, items: Record<string, number> = {}) => ({ ref, x: 0, y: 0, z: 0, state: "living", hearts: 3, deadDay: null, items });

test("713.1: only the first finder names the book", () => {
  const ctx = makeCtx({ catalog: [book], players: [pl("a", { I2: 1 }), pl("b")], firstFinders: { I2: "a" } });
  assert.equal(rule.nameItem!(ctx, { ref: "a" }, "I2"), null);
  assert.equal((rule.nameItem!(ctx, { ref: "b" }, "I2") as any).status, 403);
  assert.equal(rule.nameItem!(ctx, { ref: "a" }, "I1"), undefined);
});
test("713.2: a written spell is cast on another living player and the book goes with it", () => {
  const ctx = makeCtx({ day: 3, catalog: [book], players: [pl("a", { I2: 1 }), pl("b"), pl("c")], firstFinders: { I2: "b" }, spells: [{ id: 1, entry: "I2", caster: "a", effect: "heal", target: null, castNight: null }] });
  const e = rule.night!(ctx, { applied: [] }) as any[];
  assert.deepEqual(e.map((x) => x.type), ["moveItem", "castSpell", "heal"]);
  assert.ok(e.every((x) => validateEffect(x) === null));
  assert.equal(e[0].to, "c");
});
