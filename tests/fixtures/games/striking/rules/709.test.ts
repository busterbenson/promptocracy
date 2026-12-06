import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "promptocracy/engine/testing";
import rule from "./709.ts";

const board = (o: any = {}) => makeCtx({ players: o.players ?? [{ ref: "m", x: 0, y: 0 }, { ref: "n", x: 1, y: 1 }, { ref: "f", x: 5, y: 5 }], today: { gives: [], pickups: [], moves: [], strikes: o.strikes ?? [] } });
const punch = (target: string, o: any = {}) => rule.strikePlayer!(board(o), { ref: "m" }, target);

test("709.1: a living player next to another living player may punch them, diagonals included", () => {
  assert.equal(punch("n"), null);
  assert.equal(punch("n", { players: [{ ref: "m", x: 0, y: 0 }, { ref: "n", x: 0, y: 1 }] }), null);
});
test("709.1: not when they are not next to you, not living, or you are not living", () => {
  assert.match(punch("f")!.error, /next to them/);
  assert.match(punch("n", { players: [{ ref: "m", x: 0, y: 0 }, { ref: "n", x: 1, y: 1, state: "dead", deadDay: 1 }] })!.error, /living player/);
  assert.match(punch("n", { players: [{ ref: "m", x: 0, y: 0, state: "dead", deadDay: 1 }, { ref: "n", x: 1, y: 1 }] })!.error, /Only a living player/);
});
test("709.1: once a day, and a strike of a creature counts as the punch; another player's strike does not", () => {
  assert.match(punch("n", { strikes: [{ striker: "m", to: { player: "f" } }] })!.error, /already punched/);
  assert.match(punch("n", { strikes: [{ striker: "m", to: { creature: 3, entry: "C1" } }] })!.error, /already punched/);
  assert.equal(punch("n", { strikes: [{ striker: "f", to: { player: "n" } }] }), null);
});
test("709.1: a punch takes 1 heart from the one punched, and no other action is this rule's", () => {
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "strike_player", target: "n" }), [{ type: "hurtPlayer", player: "n", hearts: 1 }]);
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "strike", creature: 3 }), []);
  assert.deepEqual(rule.afterAction!(board(), { ref: "m" }, { kind: "move", to: { x: 0, y: 1, z: 0 } }), []);
});
