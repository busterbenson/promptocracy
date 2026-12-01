// Capability: notes and comments on the site (rule 805.1, W12). Storage: table notes (migration 0032).
// Adds: the postNote hook. The site stores and shows the posts; the game's rules only decide which players may post. Rule code never reads a post (no ctx field).

/** @rule 805.1 */
export const NO_RULE_POSTS = "The game's rules don't let you post here.";

export default {
  name: "notes",
  sentence: "The site can hold notes and comments: a game has a Notes page, where players, Gremlin and Chalant leave notes and comment under them (one level) and everyone can read them, once a rule answers the postNote hook (asked like giveItem: undefined for no say, null to allow a player's post, a refusal); rule code can't read the posts (805.1).",
  storage: { migration: "0032_notes.sql", table: "notes" },
  hooks: { postNote: { mode: "veto", wired: true } },
  effects: {},
  /** @rule 805.1 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `poster` may leave a note or a comment (post: {kind: "note"} or {kind: "comment", note, to}). Opt-in,
     * answered as giveItem is: no module is a refusal; the first refusal in rule order wins; at least one rule must answer null (undefined = no say). The text of the post is never passed. @rule 805.1
     */
    postNote(ctx, poster, post) {
      const mods = implementers("postNote");
      if (!mods.length) return { error: "The game's rules have no notes.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "postNote", [ctx, poster, post]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "postNote", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: NO_RULE_POSTS, status: 409, rule: 0 };
      return { ok: true, rule: allowedBy };
    },
  }),
};
