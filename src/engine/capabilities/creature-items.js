// Capability: creatures hold items players give them (rules 704.1, 601.3, 603.2). Storage: tables creature_items and creature_item_moves (migration 0030).
// Adds: the giveCreature hook, the give_creature action kind (hooks.js), ctx.creatures[i].items, and the afterAction-only effects eat and hurt.
// The platform decides nothing about WHICH item, WHICH creature or whether the creature eats it: a rule does, from the catalog and the action.

/** @rule 601.3, 603.2 */
const isInt = (n) => Number.isSafeInteger(n);

export default {
  name: "creature-items",
  sentence: "A player can give a creature an item they hold (the giveCreature hook, asked like giveItem: undefined for an item the rule is not about, null to allow, a refusal; the site moves it and the creature holds it, read back as ctx.creatures[i].items[id]); after a give, a rule's afterAction gets {kind: \"give_creature\", creature, entry} and can make that creature (only the one given the item, and only after a give) eat an item it holds (effects.eat); effects.hurt makes a creature lose hearts after ANY action (a give, a strike, a move, a use ...), any creature on the board, not only the one the action names: at 0 it dies and leaves the board, a hurt of a creature that is not on the board is refused, and a hurt that would land on a changed board (the creature lost hearts or left since the rules read it) rolls the action back as a 409 (601.3, 603.2, 704.1).",
  storage: { migration: "0030_creature_items.sql", table: "creature_items" },
  hooks: { giveCreature: { mode: "veto", wired: true } },
  effects: {
    eat: {
      afterAction: true,
      /** @rule 704.1 */
      validate: (e) => (isInt(e.creature) && typeof e.entry === "string" && e.entry && e.entry.length <= 40 ? null : "eat needs a creature and an item entry"),
      /** @rule 704.1 */
      make: (creature, entry) => ({ type: "eat", creature, entry }),
    },
    hurt: {
      afterAction: true,
      /** @rule 601.3, 603.2 */
      validate: (e) => (isInt(e.creature) && isInt(e.hearts) && e.hearts >= 1 && e.hearts <= 99 ? null : "hurt needs a creature and a whole number of hearts, 1 to 99"),
      /** @rule 601.3, 603.2 */
      make: (creature, hearts) => ({ type: "hurt", creature, hearts }),
    },
  },
  /** The items a creature holds, {entryId: count}: a new field on each ctx.creatures entry. @rule 704.1 */
  creature: (c) => ({ items: { ...(c.items ?? {}) } }),
  /** @rule 704.1 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES, NO_RULE_GIVES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `giver` may give the creature (its id) the item `entry`. Opt-in, answered as giveItem is: no module
     * is a refusal; the first refusal in rule order wins; at least one rule must answer null (undefined = not about this item). The engine then checks the creature is on the board and
     * that the giver holds one; adjacency, temper and whether the giver is living are the rules' to ask (no once-a-day: ctx.turn.given lists only gives to players). @rule 704.1
     */
    giveCreature(ctx, giver, creature, entry) {
      const mods = implementers("giveCreature");
      if (!mods.length) return { error: "The game's rules have no giving to creatures.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "giveCreature", [ctx, giver, creature, entry]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "giveCreature", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: NO_RULE_GIVES, status: 409, rule: 0 };
      if (!ctx.creatures.some((c) => c.id === creature)) return { error: "That creature isn't on the board.", status: 409, rule: allowedBy };
      const me = ctx.players.find((p) => p.ref === giver.ref);
      if ((me?.items?.[entry] ?? 0) < 1) return { error: `You have no ${ctx.catalog.find((e) => e.id === entry)?.name ?? "such item"}.`, status: 409, rule: allowedBy };
      return { ok: true, rule: allowedBy };
    },
  }),
};
