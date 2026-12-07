// Capability: a rule can refuse a creature's step at night (rule 602.4). A veto hook (the first refusal in rule order wins; no module means yes). Storage: none. Adds: the stepAllowed hook, ctx.mayStep.
// Two ways it is asked, both with the SAME answer: the night's board asks it for every creature `step` effect before the step lands (a refused step is skipped and logged as step_refused, the creature
// stays where it was and its later steps tonight are skipped, as for an occupied tile, 602.4; a handler that throws is the rule's failure, not a refusal: the night skips the rule that planned the step and says so, as for any failing night rule, 107.6), and a
// stepping rule can ask first with ctx.mayStep(creature, to) to pick another tile (as a biting rule asks ctx.mayBite, 602.5). The hook is asked with the board as the earlier rules left it (602.6),
// the creature as it stands now and the tile it would step onto (for a rule that plans more than one step for a creature, ctx.mayStep asks from the tile in ctx.creatures, so it passes the creature as it would stand after the earlier steps: {...creature, x, y}); a player's own move is not asked (a rule refuses that with actionAllowed).

/** @rule 602.4 */
function refusal(modules, ctx, creature, to, { RuleError, REFUSAL_STATUSES }) {
  for (const m of [...modules].filter((x) => x && typeof x.stepAllowed === "function").sort((a, b) => a.rule - b.rule)) {
    let r;
    try { r = m.stepAllowed(ctx, creature, to); } catch (e) { throw new RuleError(m.rule, "stepAllowed", e); }
    if (r === null || r === undefined) continue;
    if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) throw new RuleError(m.rule, "stepAllowed", new Error("must return null or {error, status?}"));
    return { error: r.error, status: r.status ?? 400, rule: m.rule };
  }
  return null;
}

export default {
  name: "step-guard",
  sentence: "A rule can refuse a creature's step at night (the stepAllowed hook, asked with the creature and the tile it would step onto, a refusal naming the rule): the night's board asks it for every creature step and a refused step is skipped and logged, the creature stays where it was; a rule whose creature is about to step can ask first with ctx.mayStep(creature, to), which is false when any rule refuses, to pick another tile (602.4).",
  storage: null,
  hooks: { stepAllowed: { mode: "veto", wired: true } },
  effects: {},
  /** ctx.mayStep(creature, to): by every rule's stepAllowed. The creature may be given by id. With no rules given (`biteRules`, the game's modules) it is true. @rule 602.4 */
  ctxFns: (o, out, h) => ({
    /** @rule 602.4 */
    mayStep(creature, to) {
      const c = creature && typeof creature === "object" ? creature : out.creatures.find((x) => x.id === creature);
      if (!c || !to || !Number.isInteger(to.x) || !Number.isInteger(to.y)) return false;
      return refusal(o.biteRules ?? [], out, c, { x: to.x, y: to.y, z: to.z ?? 0 }, h) === null;
    },
  }),
  /** @rule 602.4 */
  methods: ({ modules, RuleError, REFUSAL_STATUSES }) => ({
    /** null, or {error, status, rule}: may `creature` step onto `to`? The first refusal in rule order wins. @rule 602.4 */
    stepAllowed: (ctx, creature, to) => refusal(modules, ctx, creature, to, { RuleError, REFUSAL_STATUSES }),
  }),
};
