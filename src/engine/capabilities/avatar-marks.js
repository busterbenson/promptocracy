// Capability: a rule has the board draw an item on a player's avatar (rule 701.1; Rickshaw's P76, 525.1 "drawn with that flower on their avatar until the next day"). Storage: none, no migration.
// Adds: the avatarMarks hook. creatureDrawing is for creatures only; this is its sibling for players. The platform stores nothing: a rule answers from the ctx it is given every time the board is
// drawn, so "until the next day" is whatever the rule reads (ctx.today is empty again when the next day begins). Guarded: an answer the engine can't use is reported, never thrown.
/** The most items drawn on one avatar; later ones are left out. @rule 701.1 */
export const AVATAR_MARKS_MAX = 3;

export default {
  name: "avatar-marks",
  sentence: "A rule can have the board draw items on a player's avatar with the avatarMarks hook (asked of each player; answer a list of catalog item ids, or undefined to say nothing): the item's drawing is shown as a small badge on that player's piece and on their card for as long as the rule keeps answering it, so a rule that reads ctx.today (for example a Flower given to a creature) has it gone when the next day begins; every rule's answers are joined in rule order, repeats are dropped and at most 3 are drawn, and an answer that is not a list of item entries of the catalog is ignored and logged, never a failure of the board (701.1).",
  storage: null,
  hooks: { avatarMarks: { mode: "sequence", wired: true } },
  effects: {},
  /** @rule 701.1 */
  methods: ({ implementers, call }) => ({
    /**
     * `{marks, problems}` for `player` (a ctx.players entry): the catalog item ids every rule's avatarMarks answers, in rule order, without repeats, at most AVATAR_MARKS_MAX. A rule that throws, answers
     * something other than a list of strings, or names an entry that is not an item of ctx.catalog contributes nothing (that name only, for a list with one bad name) and is reported in `problems`. @rule 701.1
     */
    avatarMarks(ctx, player) {
      const marks = [], problems = [];
      const items = new Set((ctx.catalog ?? []).filter((e) => e.kind === "item").map((e) => e.id));
      for (const m of implementers("avatarMarks")) {
        let r;
        try { r = call(m, "avatarMarks", [ctx, player]); } catch (e) { problems.push({ rule: m.rule, message: String(e?.cause?.message ?? e?.message ?? e) }); continue; }
        if (r === undefined || r === null) continue;
        if (!Array.isArray(r) || !r.every((x) => typeof x === "string")) { problems.push({ rule: m.rule, message: "avatarMarks must answer a list of catalog item ids or undefined" }); continue; }
        for (const id of r) {
          if (!items.has(id)) { problems.push({ rule: m.rule, message: `avatarMarks names ${JSON.stringify(id.slice(0, 40))}, which is not an item of the catalog` }); continue; }
          if (!marks.includes(id) && marks.length < AVATAR_MARKS_MAX) marks.push(id);
        }
      }
      return { marks, problems };
    },
  }),
};
