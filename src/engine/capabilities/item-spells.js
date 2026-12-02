// Capability: a holder writes a spell and a rule casts it (rule 704.1). Storage: table item_spells (migration 0035). Adds: the writeSpell hook, the castSpell effect (night) and ctx.spells.
// A spell is a NAME (1 to 40 characters), a TEXT (1 to 280, kept for History and never read by a rule or the engine: it is words, not behaviour) and ONE EFFECT picked from the fixed menu
// SPELL_EFFECTS. A rule says who may write one (writeSpell) and, at night, whom it lands on (castSpell); the menu's effects are carried out by rules from ctx.spells and the effects they already
// have (points, heal), so the platform decides nothing about what a menu effect does to a game.

/** The menu a spell's effect is picked from: {id, label, kind}. @rule 704.1 */
export const SPELL_EFFECTS = Object.freeze([
  { id: "points_up", label: "+1 point", kind: "good" },
  { id: "heal", label: "Heal 1 heart", kind: "good" },
  { id: "extra_step", label: "One extra step tomorrow", kind: "good" },
  { id: "bite_safe", label: "Safe from creature bites for a round", kind: "good" },
  { id: "points_down", label: "-1 point (never below 0)", kind: "unpleasant" },
  { id: "fewer_step", label: "One fewer step tomorrow", kind: "unpleasant" },
  { id: "no_give", label: "Can't give items for a round", kind: "unpleasant" },
].map((e) => Object.freeze(e)));
/** @rule 704.1 */
export const SPELL_NAME_MAX = 40;
/** @rule 704.1 */
export const SPELL_TEXT_MAX = 280;
/** @rule 704.1 */
export const NO_RULE_SPELLS = "The game's rules don't let you write a spell.";

/** Trimmed, 1 to `max` characters, no control characters other than a newline in the text; null when it can't be one. @rule 704.1 */
export const cleanSpellField = (s, max, multiline = false) => {
  if (typeof s !== "string") return null;
  const t = (multiline ? s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ")).trim();
  return t.length >= 1 && t.length <= max && !(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/ : /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/).test(t) ? t : null;
};

/**
 * The op the night's board writes for a castSpell effect, applied to the in-memory list `spells` ([{id, entry, caster, effect, target, castNight}]) and players `P`: the spell must be written and
 * not yet cast; its target is a player of the game other than the caster, or null (it landed on no one). A cast spell is not "written" any more; it is active from the next day (castNight is
 * tonight), which ctx.spells says. Thrown when it can't be, never dropped. @rule 704.1
 */
export function castOp(e, spells, P, n) {
  const s = spells.find((x) => x.id === e.spell && x.castNight == null);
  if (!s) throw new Error(`castSpell: no written spell ${e.spell}`);
  if (e.target !== null) {
    if (!P.get(e.target)) throw new Error(`castSpell: no player ${e.target}`);
    if (e.target === s.caster) throw new Error("castSpell: a spell can't land on the player who wrote it");
  }
  s.target = e.target; s.castNight = n;
  return { op: "spell_cast", spell: s.id, entry: s.entry, caster: s.caster, target: e.target, effect: s.effect, rule: e.rule ?? null };
}

export default {
  name: "item-spells",
  sentence: "A holder of a spell-capable item can write a spell when a rule lets them (the writeSpell hook, asked like giveItem: undefined for no say, null to allow, a refusal to forbid): a name (40 characters), a text (280 characters, shown in History only, never read by a rule) and one effect from the fixed menu (+1 point, heal 1 heart, one extra step tomorrow, safe from creature bites for a round, -1 point, one fewer step tomorrow, can't give items for a round), one spell at a time per holder; at night a rule casts it with the castSpell effect (the spell's id and the player it lands on, never its writer, or null for no one), and ctx.spells shows {written: [{id, entry, caster, effect}] (waiting to be cast), active: [{id, entry, caster, target, effect, castNight}] (cast last night: they last the day the night opened and the night that ends it)}; the menu's effects are the rules' to carry out from ctx.spells and the points and heal effects (a night rule may also return points, never taking a score below 0); ctx.spells is empty in the turn guard's own may-this-player-act-at-all question, which has no board (704.1).",
  storage: { migration: "0035_item_spellbook.sql", table: "item_spells" },
  hooks: { writeSpell: { mode: "veto", wired: true } },
  effects: {
    castSpell: {
      night: true,
      /** @rule 704.1 */
      validate: (e) => (Number.isSafeInteger(e.spell) && e.spell >= 1 && (e.target === null || (typeof e.target === "string" && e.target.length > 0 && e.target.length <= 100)) ? null : "castSpell needs a spell id and a target player, or null for no one"),
      /** @rule 704.1 */
      make: (spell, target = null) => ({ type: "castSpell", spell, target }),
    },
  },
  /** ctx.spells from the spells' rows [{id, entry, caster, effect, target, castNight}]: waiting ones, and the ones cast last night. The name and text are never put in ctx. @rule 704.1 */
  ctxData: (o) => {
    const all = o.spells ?? [], day = o.day ?? null;
    /** @rule 704.1 */
    const view = (s) => ({ id: s.id, entry: s.entry, caster: s.caster, effect: s.effect });
    return {
      spells: {
        written: all.filter((s) => s.castNight == null).map(view),
        active: all.filter((s) => s.castNight != null && s.target != null && day !== null && s.castNight === day - 1).map((s) => ({ ...view(s), target: s.target, castNight: s.castNight })),
      },
    };
  },
  /** @rule 704.1 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} or {error, status, rule}: whether `writer` may write a spell on the item `entry`. Opt-in and answered as giveItem is. The spell's words are never passed. @rule 704.1
     */
    writeSpell(ctx, writer, entry) {
      const mods = implementers("writeSpell");
      if (!mods.length) return { error: "The game's rules have no spells.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "writeSpell", [ctx, writer, entry]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "writeSpell", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: NO_RULE_SPELLS, status: 409, rule: 0 };
      return { ok: true, rule: allowedBy };
    },
  }),
};
