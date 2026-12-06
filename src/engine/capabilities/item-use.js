// Capability: a player uses up an item they hold, and a rule takes an item away (rule 704.1; W21, Rickshaw 622.1). No storage and no migration: a use is a History line (kind item_used) and a count down in
// player_items, a take is the same at night, and the day each held unit was acquired is derived from the records that already exist (item_moves for gives and passes, the "got" History lines for grants).
// Adds: the useItem hook and the use_item action kind (hooks.js), the `take` effect (night only), and ctx.players[i].acquired. The platform decides nothing about WHICH item can be used, WHEN, or what comes back:
// a rule does, from the board and the action (its afterAction grants what the player gets back). DEFAULT DENY: a game with no module for useItem refuses every use, and so does a game whose modules all answer undefined.

/** What useItem answers when no rule is about the item (rule 704.1): the day's answer leaves such an item out, so it gets no button. */
export const NO_RULE_USES = "No rule lets you use that.";

/**
 * The days a player's held units of each item were acquired, one number per unit, oldest first, as `{entryId: [day, ...]}` (a copy). A unit a rule's grant, a give or a pass brought has the
 * day it came on; one from before the first day is 0. @rule 704.1
 */
export const copyAcquired = (a) => Object.fromEntries(Object.entries(a ?? {}).map(([k, v]) => [k, [...v]]));

/**
 * The op the night's board writes for a take effect, applied to the in-memory players `P` (a Map by ref): the player is one of the game's, the entry an item of the catalog. Removes up to
 * `count` units, the OLDEST first (so ctx.players[i].acquired keeps matching ctx.players[i].items), never below what the player holds. A take that changes nothing is `null`: no op, no History line.
 * Refused (thrown), never dropped, for a player or an entry the game does not have. @rule 704.1
 */
export function takeOp(e, P, catalog) {
  const p = P.get(e.player);
  if (!p) throw new Error(`take: no player ${e.player}`);
  const entry = catalog.find((x) => x.id === e.entry);
  if (!entry || entry.kind !== "item") throw new Error(`take: ${e.entry} is not an item entry of the catalog`);
  const count = Math.min(e.count, p.items[entry.id] ?? 0);
  if (count < 1) return null;
  p.items[entry.id] -= count;
  if (p.items[entry.id] === 0) delete p.items[entry.id];
  const days = p.acquired?.[entry.id];
  if (days) { days.splice(0, count); if (!days.length) delete p.acquired[entry.id]; }
  return { op: "take", player: p.ref, entry: entry.id, count, rule: e.rule ?? null };
}

/** Records on an in-memory player that `count` units of `entry` came on `day` (the night's grant, pass): oldest-first lists stay in step with the holdings. @rule 704.1 */
export function gainedOn(p, entry, count, day) {
  p.acquired ??= {};
  (p.acquired[entry] ??= []).push(...Array(count).fill(day));
}

/** Records on an in-memory player that its oldest unit of `entry` left (a pass): the holdings list is already changed by the caller. @rule 704.1 */
export function lostOldest(p, entry) {
  const days = p.acquired?.[entry];
  if (days) { days.shift(); if (!days.length) delete p.acquired[entry]; }
}

export default {
  name: "item-use",
  sentence: "A player can use up one item they hold when a rule lets them (the useItem hook, asked with the user and the item's catalog id: null to allow, a refusal, undefined for an item the rule says nothing about; a use needs one rule that answers null and none that refuses, so a game with no such rule refuses every use, and the site adds only \"You have no <item>.\"); a use costs no move and is a public History line (\"<name> used a <item>.\"), then a rule's afterAction gets {kind: \"use_item\", entry} and can give something back with effects.grant. At night a rule can take an item away from a player with effects.take(player, entry, count) (1 to 20; the oldest units go first; a take of what the player does not hold changes nothing and writes nothing). Every player in ctx.players has acquired: {entryId: [day, ...]}, the day each unit they hold was acquired (a give, a pass or a grant brings it that day), oldest first, one number per unit, matching ctx.players[i].items, so a rule can say \"from the day after they got it\" or \"by the 5th day after it was given\" (704.1).",
  storage: null,
  hooks: { useItem: { mode: "veto", wired: true } },
  effects: {
    take: {
      night: true,
      /** @rule 704.1 */
      validate: (e) => (typeof e.player === "string" && e.player.length > 0 && e.player.length <= 100 && typeof e.entry === "string" && e.entry.length > 0 && e.entry.length <= 40 && Number.isSafeInteger(e.count) && e.count >= 1 && e.count <= 20
        ? null : "take needs a player, an item entry and a whole count from 1 to 20"),
      /** @rule 704.1 */
      make: (player, entry, count = 1) => ({ type: "take", player, entry, count }),
    },
  },
  /** @rule 704.1 */
  player: (p) => ({ acquired: copyAcquired(p.acquired) }),
  /** @rule 704.1 */
  methods: ({ implementers, call, RuleError, REFUSAL_STATUSES }) => ({
    /**
     * {ok: true, rule} (the first rule that allowed it) or {error, status, rule}: whether `user` may use up one `entry` (a catalog item id). Opt-in and default deny: no module for the hook is a refusal;
     * the first refusal in rule order wins; at least one rule must answer null (undefined = says nothing about this item). The engine then checks that the user holds one: when the rules are
     * satisfied, a user who holds none is told so. @rule 704.1
     */
    useItem(ctx, user, entry) {
      const mods = implementers("useItem");
      if (!mods.length) return { error: "The game's rules have no using of items.", status: 409, rule: 0 };
      let allowedBy = null;
      for (const m of mods) {
        const r = call(m, "useItem", [ctx, user, entry]);
        if (r === undefined) continue;
        if (r === null) { if (allowedBy === null) allowedBy = m.rule; continue; }
        if (typeof r?.error !== "string" || !r.error || (r.status !== undefined && !REFUSAL_STATUSES.includes(r.status))) {
          throw new RuleError(m.rule, "useItem", new Error("must return undefined, null or {error, status?}"));
        }
        return { error: r.error, status: r.status ?? 400, rule: m.rule };
      }
      if (allowedBy === null) return { error: NO_RULE_USES, status: 409, rule: 0 };
      const me = ctx.players.find((p) => p.ref === user.ref);
      if ((me?.items?.[entry] ?? 0) < 1) return { error: `You have no ${ctx.catalog.find((e) => e.id === entry)?.name ?? "such item"}.`, status: 409, rule: allowedBy };
      return { ok: true, rule: allowedBy };
    },
  }),
};
