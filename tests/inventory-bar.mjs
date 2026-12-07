// The Inventory Bar's pure parts (rule 702.1; public/js/inventory-order.js): the slot order, the order to save after a drag, what a held item offers (only what the give and use rules allow), the request an action
// makes. No server, no browser. Run: node tests/inventory-bar.mjs
import { actionsFor, orderItems, requestFor, savedOrder } from "../public/js/inventory-order.js";
import { createInventoryBar } from "../public/js/inventory-bar.js";
import { createPanels } from "../public/js/panels.js";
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

// ---- races: a slow read of /api/panels and overlapping saves (Codex, PR 255). The page's wiring is mimicked: PANELS counts what the bar changed when a read began; drawPanels hands the bar that count.
console.log("a slow panel read, and saves that overlap");
const later = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const heldNow = [{ entry: "I1", name: "Flower", count: 2 }, { entry: "I2", name: "Pebble", count: 1 }];
const rig = (items = heldNow, saved = ["I1", "I2"]) => {
  const posts = [], gates = [];
  let INV; let panelsReply = () => ({ ok: true, data: { panels: [{ panel: "inventory-bar", entry: { name: "Bar" }, order: saved }] } });
  const api = async (path, body) => {
    if (path === "/api/panels") return panelsReply();
    const g = later(); gates.push(g); posts.push(JSON.stringify(body.order)); return g.p;
  };
  INV = createInventoryBar({ api, held: () => items, who: () => ({ mine: "teal", players: [], creatures: [] }), you: () => null, act: async () => ({ ok: true }) });
  const P = createPanels({ api, epoch: () => INV.rev() });
  const draw = () => INV.set(P.get("inventory-bar"), P.read && P.read());
  const rows = [saved.slice()];   // what the DOM shows; a reorder replaces it
  const root = { querySelectorAll: () => rows[rows.length - 1].map((h) => ({ dataset: { held: h } })) };
  return { INV, P, draw, posts, gates, root, rows, setPanels: (f) => { panelsReply = f; }, api };
};
const order = (r) => J(r.INV.slots().map((x) => x.entry));
{
  const r = rig();
  await r.P.load(); r.draw();
  check("start: the saved order I1, I2", order(r) === J(["I1", "I2"]));
  // a read begins, the player reorders and the save finishes, then the old read answers
  const slow = later(); const first = r.api;
  r.setPanels(() => slow.p);
  const reading = r.P.load();
  r.rows.push(["I2", "I1"]);
  const saving = r.INV.save(r.root); await tick(); r.gates[0].go({ ok: true }); await saving;
  r.draw();
  slow.go({ ok: true, data: { panels: [{ panel: "inventory-bar", entry: { name: "Bar" }, order: ["I1", "I2"] }] } }); await reading; r.draw();
  check("a read that began before the reorder and answers after it does not put the old order back", order(r) === J(["I2", "I1"]), order(r));
  // a read that begins after the save finished is taken as new
  r.setPanels(() => ({ ok: true, data: { panels: [{ panel: "inventory-bar", entry: { name: "Bar" }, order: ["I2", "I1"] }] } }));
  await r.P.load(); r.draw();
  check("a read that begins after the save finished is taken", order(r) === J(["I2", "I1"]));
}
{
  const r = rig();
  await r.P.load(); r.draw();
  // a read begins while the first save is still in flight: the server may not have it yet, so that read is not newer than the local order either
  r.rows.push(["I2", "I1"]);
  const s1 = r.INV.save(r.root); await tick();
  const slow = later(); r.setPanels(() => slow.p); const reading = r.P.load();
  r.gates[0].go({ ok: true }); await s1;
  slow.go({ ok: true, data: { panels: [{ panel: "inventory-bar", entry: { name: "Bar" }, order: ["I1", "I2"] }] } }); await reading; r.draw();
  check("a read that began while a save was in flight is not taken", order(r) === J(["I2", "I1"]), order(r));
}
{
  const r = rig();
  await r.P.load(); r.draw();
  r.rows.push(["I2", "I1"]); const s1 = r.INV.save(r.root);
  r.rows.push(["I1", "I2"]); const s2 = r.INV.save(r.root);   // reordered again before the first save answered
  await tick();
  check("overlapping saves run one after another: the second is not sent while the first is in flight", r.posts.length === 1, J(r.posts));
  r.gates[0].go({ ok: true }); await tick(); await tick();
  check("the second save goes after the first answered, and carries the latest order", r.posts.length === 2 && r.posts[1] === J(["I1", "I2"]), J(r.posts));
  r.gates[1].go({ ok: true }); await Promise.all([s1, s2]);
  check("the last write is the latest arrangement", r.posts[r.posts.length - 1] === J(["I1", "I2"]) && order(r) === J(["I1", "I2"]));
}
{
  const r = rig();
  await r.P.load(); r.draw();
  r.rows.push(["I2", "I1"]); const s1 = r.INV.save(r.root);
  r.rows.push(["I1", "I2"]); const s2 = r.INV.save(r.root);
  await tick(); r.gates[0].go({ ok: false, data: { error: "no" } }); await tick(); await tick(); r.gates[1].go({ ok: true }); await Promise.all([s1, s2]);
  check("an older save that fails does not roll back a newer one that succeeds", order(r) === J(["I1", "I2"]), order(r));
  const r2 = rig();
  await r2.P.load(); r2.draw();
  r2.rows.push(["I2", "I1"]); const s3 = r2.INV.save(r2.root); await tick(); r2.gates[0].go({ ok: false, data: { error: "no" } }); await s3;
  check("a lone failed save still puts the row back", order(r2) === J(["I1", "I2"]), order(r2));
}
{
  const r = rig();
  await r.P.load(); r.draw();
  r.rows.push(["I2", "I1"]); const s1 = r.INV.save(r.root); await tick();
  r.rows.push(["I1", "I2"]); const s2 = r.INV.save(r.root);
  await tick(); r.gates[0].go({ ok: true }); await tick(); await tick(); r.gates[1].go({ ok: false, data: { error: "no" } }); await Promise.all([s1, s2]);
  check("a newer save that fails after an older one succeeded puts the row back to what the older one saved", order(r) === J(["I2", "I1"]), order(r));
}
{
  // Codex round 3: two reorders while the first save is pending, both saves fail: the bar shows what the SERVER stored (I1,I2,I3), not the first optimistic arrangement
  const r = rig([...heldNow, { entry: "I3", name: "Log", count: 1 }], ["I1", "I2", "I3"]);
  await r.P.load(); r.draw();
  r.rows.push(["I2", "I1", "I3"]); const s1 = r.INV.save(r.root); await tick();   // the first save is sent (the page sends it as the drag ends)
  r.rows.push(["I2", "I3", "I1"]); const s2 = r.INV.save(r.root);
  await tick(); r.gates[0].go({ ok: false, data: { error: "no" } }); await tick(); await tick(); r.gates[1].go({ ok: false, data: { error: "no" } }); await Promise.all([s1, s2]);
  check("two reorders, both saves fail: the bar shows the order the server stored", order(r) === J(["I1", "I2", "I3"]), order(r));
}
{
  // the first save succeeds, the second fails: the server holds the first's order
  const r = rig([...heldNow, { entry: "I3", name: "Log", count: 1 }], ["I1", "I2", "I3"]);
  await r.P.load(); r.draw();
  r.rows.push(["I2", "I1", "I3"]); const s1 = r.INV.save(r.root); await tick();   // the first save is sent (the page sends it as the drag ends)
  r.rows.push(["I2", "I3", "I1"]); const s2 = r.INV.save(r.root);
  await tick(); r.gates[0].go({ ok: true }); await tick(); await tick(); r.gates[1].go({ ok: false, data: { error: "no" } }); await Promise.all([s1, s2]);
  check("first save ok, second fails: back to the first's order", order(r) === J(["I2", "I1", "I3"]), order(r));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
