// The Inventory Bar's pure parts (rule 702.1; capability `site-panels`; Rickshaw's The Inventory Bar, 209.1): the order of the slots and what a held item offers. No DOM, so a node test runs them.

/**
 * The slots, in the player's order: the items they hold, each once, those in the saved `order` first (in that order, an id they no longer hold skipped), then the rest as `held` lists them
 * (the catalog's order). `held` is [{entry, name, count}]. @rule 702.1
 */
export function orderItems(held, order) {
  const by = new Map((held || []).map((h) => [h.entry, h]));
  const first = [...new Set(order || [])].filter((id) => by.has(id)).map((id) => by.get(id));
  const seen = new Set(first.map((h) => h.entry));
  return [...first, ...(held || []).filter((h) => !seen.has(h.entry))];
}

/**
 * The order to save after a drag: the slots as they now stand, then the ids the player had saved that are not on the bar now (an item they gave away takes its place again if it comes back), at most 100. @rule 702.1
 */
export function savedOrder(shown, previous) {
  const now = [...new Set(shown)];
  return [...now, ...(previous || []).filter((id) => !now.includes(id))].slice(0, 100);
}

/**
 * What a held item offers, from the day's answers (/api/day `you`): the ACTIONS the rules allow, each with its TARGETS. `give` has a target for each other player and each creature the give rules (giveItem,
 * giveCreature) allow this item to go to now (nothing the rules refuse is offered, and no reason is shown for it); `use` has none and is offered when the use rule (useItem) allows it now. An action with no
 * target is left out, and an item with no action at all has nothing to pick. `you` is DAY.you, `who` is {mine: color key, players: [{color: {key}, name}], creatures: [{id, name}]}. @rule 702.1
 */
export function actionsFor(entry, you, who) {
  const out = [];
  const targets = [];
  for (const p of (who.players || [])) {
    if (p.color.key === who.mine) continue;
    const c = you && you.give_item && you.give_item[p.color.key] && you.give_item[p.color.key][entry];
    if (c && c.allowed === true) targets.push({ type: "player", id: p.color.key, name: p.name, player: p });
  }
  for (const cr of (who.creatures || [])) {
    const c = you && you.give_creature && you.give_creature[cr.id] && you.give_creature[cr.id][entry];
    if (c && c.allowed === true) targets.push({ type: "creature", id: String(cr.id), name: cr.name });
  }
  if (targets.length) out.push({ kind: "give", label: "Give", targets });
  const u = you && you.use_item && you.use_item[entry];
  if (u && u.allowed === true) out.push({ kind: "use", label: "Use", targets: [] });
  return out;
}

/** The request an action makes: the route and its body. @rule 702.1 */
export function requestFor(kind, entry, target) {
  if (kind === "use") return { path: "/api/use-item", body: { entry } };
  if (target && target.type === "creature") return { path: "/api/give-creature", body: { creature: Number(target.id), entry } };
  return { path: "/api/give-item", body: { player: target.id, entry } };
}
