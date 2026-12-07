import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./523.ts";

test("523.1: a creature may step when the hills differ by at most 1 (no count is 0), and is refused when they differ by more", () => {
  const tiles = [{ x: 0, y: 0, z: 0, hills: 1 }, { x: 1, y: 0, z: 0, hills: 2 }, { x: 2, y: 0, z: 0, hills: 3 }, { x: 3, y: 0, z: 0 }];
  const ctx = makeCtx({ tiles });
  const cr = (x: number) => ({ id: 1, entry: "C1", x, y: 0, z: 0 }) as any;
  assert.equal(rule.stepAllowed!(ctx, cr(0), { x: 1, y: 0, z: 0 }), null);
  assert.equal(rule.stepAllowed!(ctx, cr(3), { x: 0, y: 0, z: 0 }), null);
  assert.equal((rule.stepAllowed!(ctx, cr(0), { x: 2, y: 0, z: 0 }) as any)?.status, 409);
  assert.ok((rule.stepAllowed!(ctx, cr(3), { x: 2, y: 0, z: 0 }) as any)?.error);
});
