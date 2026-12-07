// The Inventory Bar's pure parts (rule 702.1; public/js/inventory-order.js): the slot order, the order to save after a drag, what a held item offers (only what the give and use rules allow), the request an action
// makes. No server, no browser. Run: node tests/inventory-bar.mjs
import { actionsFor, orderItems, requestFor, savedOrder } from "../public/js/inventory-order.js";
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const held = [{ entry: "I1", name: "Flower", count: 2 }, { entry: "I2", name: "Pebble", count: 1 }, { entry: "I3", name: "Log", count: 4 }];

console.log("the order of the slots");
check("no saved order: the items as the catalog lists them", J(orderItems(held, []).map((h) => h.entry)) === J(["I1", "I2", "I3"]) && J(orderItems(held, undefined).map((h) => h.entry)) === J(["I1", "I2", "I3"]));
check("a saved order goes first; items not in it follow in catalog order; an id no longer held is skipped; a repeated id counts once", J(orderItems(held, ["I3", "I9", "I3", "I1"]).map((h) => h.entry)) === J(["I3", "I1", "I2"]));
check("nothing held: no slots", orderItems([], ["I1"]).length === 0 && orderItems(undefined, undefined).length === 0);
check("savedOrder: the slots as they stand, then saved ids not on the bar now (they take their place again if the item comes back), each once, at most 100",
  J(savedOrder(["I2", "I1"], ["I1", "I5", "I2", "I6"])) === J(["I2", "I1", "I5", "I6"]) && savedOrder(Array.from({ length: 60 }, (_, i) => `A${i}`), Array.from({ length: 60 }, (_, i) => `B${i}`)).length === 100 && J(savedOrder([], undefined)) === "[]");

console.log("what a held item offers");
const players = [{ color: { key: "teal" }, name: "Ana" }, { color: { key: "cobalt" }, name: "Bo" }, { color: { key: "jade" }, name: "Cy" }];
const creatures = [{ id: 7, name: "Blob" }, { id: 8, name: "Moth" }];
const you = {
  give_item: { cobalt: { I1: { name: "Flower", allowed: true }, I2: { name: "Pebble", allowed: false, reason: "no" } }, jade: { I1: { name: "Flower", allowed: false, reason: "Once a day" } }, teal: { I1: { name: "Flower", allowed: true } } },
  give_creature: { 7: { I1: { name: "Flower", allowed: true, rule: 609 } }, 8: { I1: { name: "Flower", allowed: false, reason: "far", rule: 609 } } },
  use_item: { I2: { name: "Pebble", allowed: true, rule: 710 }, I3: { name: "Log", allowed: false, reason: "not yet", rule: 710 } },
};
const who = { mine: "teal", players, creatures };
const flower = actionsFor("I1", you, who);
check("a Flower: Give, with only the allowed targets: Bo the player and the Blob (not Cy whom the rule refuses, not the Moth, not yourself); no Use", flower.length === 1 && flower[0].kind === "give" && J(flower[0].targets.map((t) => [t.type, t.id, t.name])) === J([["player", "cobalt", "Bo"], ["creature", "7", "Blob"]]), J(flower));
const pebble = actionsFor("I2", you, who);
check("a Pebble: Use only (its give is refused to everyone), and a use has no target", pebble.length === 1 && pebble[0].kind === "use" && pebble[0].targets.length === 0, J(pebble));
check("a Log: nothing is allowed now, so it offers nothing (no refused action is listed, no reason)", actionsFor("I3", you, who).length === 0);
check("an item no rule is about, a signed-out answer and a game with no such rules offer nothing", actionsFor("I9", you, who).length === 0 && actionsFor("I1", null, who).length === 0 && actionsFor("I1", { give_item: null, give_creature: null, use_item: null }, who).length === 0);
check("a refusal is never turned into an offer: allowed must be exactly true", actionsFor("I1", { give_item: { cobalt: { I1: { allowed: "yes" } } } }, who).length === 0);
check("the action list is Give then Use when an item has both", J(actionsFor("I2", { ...you, give_item: { cobalt: { I2: { allowed: true } } } }, who).map((a) => a.kind)) === J(["give", "use"]));

console.log("the request an action makes");
check("give to a player, give to a creature, use", J(requestFor("give", "I1", { type: "player", id: "cobalt" })) === J({ path: "/api/give-item", body: { player: "cobalt", entry: "I1" } })
  && J(requestFor("give", "I1", { type: "creature", id: "7" })) === J({ path: "/api/give-creature", body: { creature: 7, entry: "I1" } }) && J(requestFor("use", "I2")) === J({ path: "/api/use-item", body: { entry: "I2" } }));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
