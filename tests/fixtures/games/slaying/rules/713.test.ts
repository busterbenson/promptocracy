import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./713.ts";

const catalog = [{ id: "F2", kind: "feature", name: "Inventory Bar", madeBy: "W20", attrs: {} }];

test("713.1: the bar is on while the Inventory Bar is in the catalog, and not before", () => {
  assert.deepEqual(rule.sitePanels!(makeCtx({ catalog }), { ref: "a" }, { moonRules: [] }), [{ panel: "inventory-bar", entry: "F2" }]);
  assert.equal(rule.sitePanels!(makeCtx({ catalog: [] }), { ref: "a" }, { moonRules: [] }), undefined);
});
