// Capability: a player strikes another player (rules 601.2, 603.1; P65 "you can punch another living player next to you, so they lose 1 heart"). No storage: a strike writes History lines and, through the
// hurtPlayer effect, players.hearts and (at 0) players.dead_day. No migration. ctx.today.strikes (capability `today`) is the record a once-a-day rule reads.
// Adds: the strikePlayer hook, the strike_player action kind (hooks.js) and the afterAction-only hurtPlayer effect. The platform decides nothing about WHO may strike WHOM, how far apart they stand, whether
// the last heart can be taken or how often: a rule does, from the board, the action and ctx.today. DEFAULT DENY: a game with no module for strikePlayer refuses every strike of a player, and a game whose
// modules all answer undefined refuses it too, so a game without a rule for it never changes.

/** The most hearts one hurtPlayer takes. @rule 601.2 */
export const MAX_HURT = 20;

export default {
  name: "player-strike",
  sentence: "A player can strike another player (the strikePlayer hook, asked with the striker and the target's ref: null to allow, a refusal, undefined for a player the rule says nothing about; a strike needs one rule that answers null and none that refuses, so a game with no such rule refuses every strike of a player; the striker can't be the target); a strike costs no move and is a public History line (\"<name> struck <name>.\"), then a rule's afterAction gets {kind: \"strike_player\", target} and can make that player (only the one struck) lose hearts with effects.hurtPlayer (1 to 20; never below 0; a player who reaches 0 hearts is dead, 603.1, and nothing else follows from it: the rule decides whether a last heart may be taken; a hurt of a player who is not living does nothing); ctx.today.strikes lists every strike so far today (a strike of a creature too), oldest first, so a rule can say \"once a day\" (601.2, 603.1).",
  storage: null,
  hooks: { strikePlayer: { mode: "veto", wired: true } },
  effects: {
    hurtPlayer: {
      afterAction: true,
      /** @rule 601.2 */
      validate: (e) => (typeof e.player === "string" && e.player.length > 0 && e.player.length <= 100 && Number.isSafeInteger(e.hearts) && e.hearts >= 1 && e.hearts <= MAX_HURT ? null : `hurtPlayer needs a player and a whole number of hearts, 1 to ${MAX_HURT}`),
      /** @rule 601.2 */
      make: (player, hearts = 1) => ({ type: "hurtPlayer", player, hearts }),
    },
  },
  /** @rule 601.2 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `striker` may strike the player `target` (a ref). Opt-in and default deny: no module for the hook is a refusal;
     * the first refusal in rule order wins; at least one rule must answer null (undefined = says nothing about this player). The engine adds only that the target is a player of the game and is not the
     * striker; whether either is living, how far apart they stand, whether the target is on its last heart and whether the striker has struck today are the rules' to ask. @rule 601.2
     */
    strikePlayer(ctx, striker, target) {
      const mods = implementers("strikePlayer");
      if (!mods.length) return { error: "The game's rules have no striking of players.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "strikePlayer", [ctx, striker, target]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "strikePlayer", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: "No rule lets you strike that player.", status: 409, rule: 0 };
      if (target === striker?.ref) return { error: "You can't strike yourself.", status: 409, rule: allowedBy };
      if (!ctx.players.some((p) => p.ref === target)) return { error: "That player isn't in the game.", status: 409, rule: allowedBy };
      return { ok: true, rule: allowedBy };
    },
  }),
};
