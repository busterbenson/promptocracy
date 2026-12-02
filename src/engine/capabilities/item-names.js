// Capability: a holder names an item (rule 704.1). Storage: table item_names (migration 0035). Adds: the nameItem hook and ctx.itemNames.
// A rule says WHO may name WHICH item (the holder condition); the site stores the name once per item kind, checks it (1 to 40 characters, trimmed), and shows it wherever the item shows
// (its card, Your Stuff, History) next to the item's own name, escaped on render. A rule reads who named an item and when from ctx.itemNames; it never sees a name that has not been given.

/** The longest name a holder can give an item. @rule 704.1 */
export const NAME_MAX = 40;
/** @rule 704.1 */
export const NO_RULE_NAMES = "The game's rules don't let you name that.";

/** A name as the site keeps it: trimmed, no control characters, 1 to 40 characters; null when it can't be one. @rule 704.1 */
export const cleanName = (s) => {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t.length >= 1 && t.length <= NAME_MAX && !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(t) ? t : null;
};

export default {
  name: "item-names",
  sentence: "A holder can name an item, once, when a rule lets them (the nameItem hook, asked like giveItem: undefined for an item the rule says nothing about, null to allow a holder to name it, a refusal to forbid it); the name is 1 to 40 characters, goes with the item kind (not one copy), and shows on the item's card, in Your Stuff and in History; a rule reads ctx.itemNames[itemId] ({name, by: player ref, day}, absent while unnamed) to say who has named what (704.1).",
  storage: { migration: "0035_item_spellbook.sql", table: "item_names" },
  hooks: { nameItem: { mode: "veto", wired: true } },
  effects: {},
  /** @rule 704.1 */
  ctxData: (o) => ({ itemNames: Object.fromEntries(Object.entries(o.itemNames ?? {}).map(([k, v]) => [k, { name: v.name, by: v.by, day: v.day ?? null }])) }),
  /** @rule 704.1 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `namer` may name the item `entry`. Opt-in, answered as giveItem is: no module is a refusal; the first
     * refusal in rule order wins; at least one rule must answer null (undefined = no say). The name itself is never passed. @rule 704.1
     */
    nameItem(ctx, namer, entry) {
      const mods = implementers("nameItem");
      if (!mods.length) return { error: "The game's rules have no naming of items.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "nameItem", [ctx, namer, entry]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "nameItem", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: NO_RULE_NAMES, status: 409, rule: 0 };
      return { ok: true, rule: allowedBy };
    },
  }),
};
