import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./711.ts";

const catalog = [{ id: "F1", kind: "feature", name: "Day Info Card", madeBy: "W22", attrs: {} }];
const info = (rules: any[]) => ({ moonRules: rules });

test("711.1: the card is on while the Day Info Card is in the catalog, with the Era, the day and the moon rules", () => {
  const ctx = makeCtx({ catalog, day: 5, era: { era: 2, name: null, champion: null, startedDay: 3 } });
  assert.deepEqual(rule.sitePanels!(ctx, { ref: "a" }, info([{ rule: 712, active: true }, { rule: 800, active: false }])), [{ panel: "day-info-card", entry: "F1", emoji: "🌓", era: 2, day: 5, rules: [712] }]);
});
test("711.1: there is no card while the entry is not built, and no Era number before day 1", () => {
  assert.equal(rule.sitePanels!(makeCtx({ catalog: [], day: 5 }), { ref: "a" }, info([])), undefined);
  assert.equal((rule.sitePanels!(makeCtx({ catalog, day: 1 }), { ref: "a" }, info([])) as any)[0].era, null);
});
