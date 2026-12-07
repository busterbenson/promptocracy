// Capability: a player acts on a structure next to them without moving (rules 701.5, 704.1; Rickshaw 530, "a living player next to the Era Dice can roll it"). No storage: an action writes a History line
// and whatever the rule's afterAction returns (points, grant, remove ...). No migration. Adds: the structureAction hook (veto, opt-in, DEFAULT DENY), the optional structureVerbs hook (what a structure
// offers, for the buttons) and the structure_action action kind (hooks.js). The platform decides nothing about WHO may act, how near they must stand, which verbs exist or how often: a rule does, from the
// board and the action. The engine adds only that the structure is on the board and the verb is a short word.

/** The longest verb, in characters: "roll", "open", "pull the lever". @rule 701.5 */
export const MAX_VERB = 30;
/** A verb is plain lower-case words (letters and single spaces): it is shown on a button and in History. @rule 701.5 */
export const VERB = /^[a-z]+( [a-z]+)*$/;
/** @rule 701.5 */
export const validVerb = (v) => typeof v === "string" && v.length >= 1 && v.length <= MAX_VERB && VERB.test(v);

export default {
  name: "structure-action",
  sentence: "A player can act on a structure on the board without moving (the structureAction hook, asked with the actor, the structure from ctx.structures and a verb such as \"roll\": null to allow, a refusal, undefined for a structure or verb the rule says nothing about; an action needs one rule that answers null and none that refuses, so a game with no such rule refuses every action on a structure; the engine adds only that the structure is on the board and the verb is one to thirty lower-case letters and spaces; nearness, who may and how often are the rule's, read from the board and ctx.today); an action costs no move and is a public History line (\"<name> chose to <verb> the <structure>.\"), then a rule's afterAction gets {kind: \"structure_action\", structure, verb} and can return points, grant or remove; the optional structureVerbs hook (ctx, structure) lists the verbs a structure offers the viewer, and the structureAction hook still decides each (701.5, 704.1).",
  storage: null,
  hooks: { structureAction: { mode: "veto", wired: true }, structureVerbs: { mode: "sequence", wired: true } },
  effects: {},
  /** @rule 701.5 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `actor` may do `verb` to `structure` (an id of ctx.structures). Opt-in and default deny: no module for the hook is a
     * refusal; the first refusal in rule order wins; at least one rule must answer null (undefined = says nothing about this structure or verb). The engine adds only that the structure is on the board and the
     * verb is plain lower-case words; whether the actor is living, how near they stand and how often are the rules' to ask. @rule 701.5
     */
    structureAction(ctx, actor, structure, verb) {
      const mods = implementers("structureAction");
      if (!mods.length) return { error: "The game's rules have no acting on structures.", status: 409, rule: 0 };
      const s = (ctx.structures || []).find((o) => o.id === structure);
      if (!s) return { error: "That structure isn't on the board.", status: 409, rule: 0 };
      if (!validVerb(verb)) return { error: "Say what to do with it, in a word or a few lower-case words.", status: 400, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "structureAction", [ctx, actor, s, verb]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "structureAction", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: "No rule lets you do that to it.", status: 409, rule: 0 };
      return { ok: true, rule: allowedBy };
    },
    /**
     * The verbs the structure `structure` (an id of ctx.structures) offers, for the page's buttons: every rule's structureVerbs answer joined in rule order, repeats dropped. [] when no rule offers
     * any or the structure is not on the board. An offer is not a permission: structureAction still decides each one. A bad answer (not a list of verbs) is a RuleError. @rule 701.5
     */
    structureVerbs(ctx, structure) {
      const s = (ctx.structures || []).find((o) => o.id === structure);
      if (!s) return [];
      const out = [];
      for (const m of implementers("structureVerbs")) {
        const r = call(m, "structureVerbs", [ctx, s]);
        if (r === undefined || r === null) continue;
        if (!Array.isArray(r) || !r.every(validVerb)) throw new RuleError(m.rule, "structureVerbs", new Error("must return undefined or a list of verbs (one to thirty lower-case letters and spaces)"));
        for (const v of r) if (!out.includes(v)) out.push(v);
      }
      return out;
    },
  }),
};
