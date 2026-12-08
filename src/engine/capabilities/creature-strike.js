// Capability: a player strikes a creature on the board (rules 601.2, 601.3, 603.2). No storage: a strike writes History lines and, through the existing hurt effect, creatures.hearts. No migration.
// Adds: the strikeCreature hook and the strike action kind (hooks.js). The platform decides nothing about WHO may strike WHAT or how much it hurts: a rule does, from the board and the action.
// DEFAULT DENY: a game with no module for strikeCreature refuses every strike, and a game whose modules all answer undefined refuses it too, so a game without a rule for strikes never changes.

export default {
  name: "creature-strike",
  sentence: "A player can strike a creature on the board (the strikeCreature hook, asked with the striker and the creature's id: null to allow, a refusal, undefined for a creature the rule says nothing about; a strike needs one rule that answers null and none that refuses, so a game with no such rule refuses every strike); a strike costs no move and is a public History line (\"<name> struck <creature>.\"), then a rule's afterAction gets {kind: \"strike\", creature} and can make that creature lose hearts with effects.hurt (at 0 it dies and leaves the board; hurt is not limited to a strike: it is allowed after any action) (601.2, 601.3, 603.2).",
  storage: null,
  hooks: { strikeCreature: { mode: "veto", wired: true } },
  effects: {},   // no effect of its own: the hurt effect (capability creature-items) is allowed after any action
  /** @rule 601.3 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `striker` may strike the creature (its id). Opt-in and default deny: no module for the hook is a refusal; the
     * first refusal in rule order wins; at least one rule must answer null (undefined = says nothing about this creature). The engine then checks the creature is on the board; whether the striker is
     * living, next to it, or whether the creature is hostile or on its last heart are the rules' to ask. @rule 601.3
     */
    strikeCreature(ctx, striker, creature) {
      const mods = implementers("strikeCreature");
      if (!mods.length) return { error: "The game's rules have no striking.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "strikeCreature", [ctx, striker, creature]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "strikeCreature", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: "No rule lets you strike that.", status: 409, rule: 0 };
      if (!ctx.creatures.some((c) => c.id === creature)) return { error: "That creature isn't on the board.", status: 409, rule: allowedBy };
      return { ok: true, rule: allowedBy };
    },
  }),
};
