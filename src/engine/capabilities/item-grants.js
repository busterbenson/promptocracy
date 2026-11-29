// Capability: rules give players items without an action (rule 704.1). Storage: tables player_items and item_moves (migration 0027), no new storage.
// Adds: the onJoin hook (grant effects only), `grant` allowed from `night`, and grant's `once` key. The `grant` effect itself is core (src/engine/hooks.js).
// The platform decides nothing about WHICH item, HOW MANY or WHO: a rule does, from the catalog and ctx.players.

export default {
  name: "item-grants",
  sentence: "A rule can give a player catalog items without an action: when they join (the onJoin hook, called with the joiner, returning grant effects), or at night (a night rule's grant effect: they hold the items when the next day begins, and the next night rule sees them in ctx.players[i].items), as well as after an action; a grant with once: \"<id>\" reaches each player at most once ever, so a start grant given at the join is not given again at night (704.1).",
  storage: { migration: "0027_player_items.sql", table: "player_items" },
  hooks: { onJoin: { mode: "sequence", wired: true } },
  effects: {},
  /** @rule 704.1 */
  methods: ({ implementers, call, RuleError, validateEffects }) => ({
    /**
     * The effects every rule's onJoin gives a player who has just joined, in rule order, each tagged with its rule. `player` is {ref}. Only grant effects are taken (a join
     * changes nothing else): any other effect is the rule's error. @rule 704.1
     */
    onJoin(ctx, player) {
      const out = [];
      for (const m of implementers("onJoin")) {
        const r = call(m, "onJoin", [ctx, Object.freeze({ ref: player.ref })]) ?? [];
        const bad = validateEffects(r) ?? r.map((e) => (e.type !== "grant" ? `the ${e.type} effect can't be returned by onJoin (it takes: grant)` : null)).find(Boolean);
        if (bad) throw new RuleError(m.rule, "onJoin", new Error(bad));
        out.push(...r.map((e) => ({ ...e, rule: m.rule })));
      }
      return out;
    },
  }),
};
