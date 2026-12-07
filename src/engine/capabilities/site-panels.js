// Capability: a rule turns on a panel of the site (rule 702.1: a feature is part of the site, not the board; Rickshaw's The Day Info Card, 405.1). No storage and no migration: a panel is
// answered fresh on every request, so it is there while the rule says it is and gone the moment the rule stops saying so. Adds: the sitePanels hook, the moonCondition hook, and the
// engine methods sitePanels(ctx, viewer) and moonRules(ctx).
// The site draws only panels it has (PANEL_KINDS); a rule picks WHICH panels a signed-in player sees and WHAT the data on them says, and names the feature entry of the catalog the panel is
// (its name is the panel's accessible name). A panel a rule asks for that the site can't draw, or whose data is wrong, is refused with a reason that names the rule: it is logged and left out,
// never a throw that breaks the page. Every panel has one validator here, so adding a kind (the Inventory Bar's) is one entry below.

/** The most characters a panel's emoji may hold. @rule 702.1 */
export const PANEL_EMOJI_MAX = 8;
/** The most rule numbers a panel may list. @rule 702.1 */
export const PANEL_RULES_MAX = 20;

/** @rule 702.1 */
const isInt = (n) => Number.isSafeInteger(n);

/**
 * The panels the site can draw, {kind: validate(p) -> {data} | {error}}. `data` is the cleaned copy of what the rule gave: only the fields the panel has, so nothing else a rule
 * returns can reach the page. @rule 702.1
 */
export const PANEL_KINDS = {
  /** The Inventory Bar: the items the player holds, in a sideways row below the board; it has no data of its own (the site reads what the player holds, and their saved order). @rule 702.1 */
  "inventory-bar": () => ({ data: {} }),
  /** The Day Info Card: an emoji (the day's moon), the Era number and the day number, and the rules active because of the moon. @rule 702.1 */
  "day-info-card": (p) => {
    if (typeof p.emoji !== "string" || !p.emoji.trim() || p.emoji.length > PANEL_EMOJI_MAX) return { error: `day-info-card needs an emoji of 1 to ${PANEL_EMOJI_MAX} characters` };
    if (p.era !== null && !(isInt(p.era) && p.era >= 1)) return { error: "day-info-card needs an Era number from 1, or null" };
    if (p.day !== null && !(isInt(p.day) && p.day >= 0)) return { error: "day-info-card needs a day number from 0, or null" };
    if (p.rules !== undefined && !(Array.isArray(p.rules) && p.rules.length <= PANEL_RULES_MAX && p.rules.every((n) => isInt(n) && n >= 100 && n <= 9999))) return { error: `day-info-card's rules must be a list of at most ${PANEL_RULES_MAX} rule numbers` };
    return { data: { emoji: p.emoji, era: p.era, day: p.day, rules: [...new Set(p.rules ?? [])] } };
  },
};

/**
 * One panel a rule answered, checked against the catalog: {panel} cleaned, or {error}. The entry must be a feature of the catalog (702.1); the kind must be one the site draws. @rule 702.1
 */
export function checkPanel(p, catalog) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return { error: "a panel must be an object" };
  const check = Object.hasOwn(PANEL_KINDS, p.panel) ? PANEL_KINDS[p.panel] : null;
  if (!check) return { error: `the site has no panel called ${JSON.stringify(String(p.panel).slice(0, 40))} (it draws: ${Object.keys(PANEL_KINDS).join(", ")})` };
  if (typeof p.entry !== "string" || !p.entry || p.entry.length > 40) return { error: `${p.panel} needs the feature entry it is, as a catalog entry id` };
  const e = (catalog ?? []).find((x) => x.id === p.entry);
  if (!e || e.kind !== "feature") return { error: `${p.entry} is not a feature of the catalog` };
  const r = check(p);
  return r.error ? r : { panel: { panel: p.panel, entry: p.entry, ...r.data } };
}

export default {
  name: "site-panels",
  sentence: "A rule can turn on a panel of the site for a signed-in player with the sitePanels hook (asked with the viewer and {moonRules}, answering a list of panels, each {panel, entry, ...data}: entry is the feature of the catalog the panel is, and the data is checked): the site draws it while the rule answers and not after, so it is not stored, and a visitor or a signed-in non-player gets none; a panel the site can't draw or whose data is wrong is logged and left out, never a throw. There are two panels. \"inventory-bar\" (no data) is the Inventory Bar: a sideways scrolling row below the board of the items the player holds, which the player can reorder by dragging (the site keeps each player's order), and from which they click a usable item to pick an action (give or use) and then a target; only targets the give and use rules allow are offered, because the site asks those rules (giveItem, giveCreature, useItem) first. \"day-info-card\" ({emoji, era, day, rules}: an emoji of up to 8 characters, the Era number or null, the day number or null, and up to 20 rule numbers shown as rule pills), drawn floating at the top left of the board. A rule that makes the day's moon a condition lists itself for the card with the moonCondition hook (ctx in, answering true when its moon condition holds today, false when it uses the moon but not today, undefined when it does not use the moon at all), and the sitePanels hook is given {moonRules: [{rule, active}]} of those rules, so a rule can show \"the rules active because of the moon\" (702.1).",
  storage: null,
  hooks: { sitePanels: { mode: "sequence", wired: true }, moonCondition: { mode: "sequence", wired: true } },
  effects: {},
  /** @rule 702.1 */
  methods: ({ implementers, call }) => {
    /** @rule 702.1 */
    const why = (e) => String(e?.cause?.message ?? e?.message ?? e).slice(0, 300);
    /**
     * Every rule that makes the moon a condition, {rules: [{rule, active}], problems}, in rule order. A rule whose hook throws or answers something other than a boolean or undefined is reported
     * in `problems` (with its rule number) and left out. @rule 702.1
     */
    const moonRules = (ctx) => {
      const rules = [], problems = [];
      for (const m of implementers("moonCondition")) {
        try {
          const r = call(m, "moonCondition", [ctx]);
          if (r === undefined || r === null) continue;
          if (typeof r !== "boolean") { problems.push({ rule: m.rule, message: "moonCondition must answer true, false or undefined" }); continue; }
          rules.push({ rule: m.rule, active: r });
        } catch (e) { problems.push({ rule: m.rule, message: why(e) }); }
      }
      return { rules, problems };
    };
    return {
      moonRules,
      /**
       * The panels `viewer` (a ref) sees now, {panels: [{panel, entry, rule, ...data}], problems: [{rule, message}]}: every rule's answers in rule order, each checked (checkPanel); one panel of a
       * kind, the lowest rule number's. A rule that throws, answers something that is not a list, or gives a panel the site can't draw is a problem, never a throw. @rule 702.1
       */
      sitePanels(ctx, viewer) {
        const panels = [], problems = [], moon = moonRules(ctx);
        problems.push(...moon.problems);
        const info = Object.freeze({ moonRules: Object.freeze(moon.rules.map((r) => Object.freeze({ ...r }))) });
        for (const m of implementers("sitePanels")) {
          let r;
          try { r = call(m, "sitePanels", [ctx, viewer, info]); } catch (e) { problems.push({ rule: m.rule, message: why(e) }); continue; }
          if (r === undefined || r === null) continue;
          if (!Array.isArray(r)) { problems.push({ rule: m.rule, message: "sitePanels must answer a list of panels or undefined" }); continue; }
          for (const p of r) {
            let c;
            try { c = checkPanel(p, ctx.catalog); } catch (e) { c = { error: `a panel could not be read: ${why(e)}` }; }   // a panel with a throwing getter costs only itself
            if (c.error) { problems.push({ rule: m.rule, message: c.error }); continue; }
            if (panels.some((x) => x.panel === c.panel.panel)) continue;
            panels.push({ ...c.panel, rule: m.rule });
          }
        }
        return { panels, problems };
      },
    };
  },
};
