// Rule 713, Spellbook (a TEST FIXTURE for the capabilities first-finder, item-names, item-spells and item-pass; it is not a rule of any real game): the book goes at night to a random living player
// when nobody holds it (its first finder); that player may name it, once; a living holder writes a spell; at night the written spell is cast: the book passes to a random living player other than the
// writer and the first finder, who gets the spell's effect (points and heal at once; "no give" for the day, read from ctx.spells.active by this rule's giveItem).
import { defineRule, effects, entryMadeBy, refuse } from "promptocracy/engine";

/** The Spellbook (W15). @rule 713.1 */
const bookOf = (ctx: any) => entryMadeBy(ctx.catalog, "W15", "item");

export default defineRule({
  rule: 713,
  /** Only the first finder names the book. @rule 713.1 */
  nameItem(ctx: any, namer: any, entry: string) {
    const book = bookOf(ctx);
    if (!book || entry !== book.id) return undefined;
    return ctx.firstFinders[book.id] === namer.ref ? null : refuse("Only its first finder names it (713.1).", 403);
  },
  /** A living holder writes. @rule 713.2 */
  writeSpell(ctx: any, writer: any, entry: string) {
    const book = bookOf(ctx);
    if (!book || entry !== book.id) return undefined;
    const me = ctx.players.find((p: any) => p.ref === writer.ref);
    return me && me.state === "living" && (me.items[book.id] ?? 0) >= 1 ? null : refuse("Only a living holder of the book writes a spell (713.2).", 403);
  },
  /** A player under a no-give spell can't give a Flower; the Flower may otherwise be given. @rule 713.2 */
  giveItem(ctx: any, giver: any, _target: string, entry: string) {
    const flower = entryMadeBy(ctx.catalog, "W4", "item");
    if (!flower || entry !== flower.id) return undefined;
    return ctx.spells.active.some((s: any) => s.target === giver.ref && s.effect === "no_give") ? refuse("A spell stops you giving today (713.2).", 409) : null;
  },
  /** The book goes to a random living player when nobody holds it; then each written spell is cast. @rule 713.1, 713.2 */
  night(ctx: any) {
    const book = bookOf(ctx);
    if (!book) return [];
    const living = ctx.players.filter((p: any) => p.state === "living");
    const held = ctx.players.some((p: any) => (p.items[book.id] ?? 0) > 0);
    const out: any[] = [];
    if (!held && living.length) out.push(effects.grant(living[Math.floor(ctx.rng() * living.length)].ref, book.id, 1, { once: "spellbook" }));
    for (const s of ctx.spells.written.filter((x: any) => x.entry === book.id)) {
      const writer = ctx.players.find((p: any) => p.ref === s.caster);
      if (!writer || (writer.items[book.id] ?? 0) < 1) continue;
      const others = living.filter((p: any) => p.ref !== s.caster && p.ref !== ctx.firstFinders[book.id]);
      if (!others.length) { out.push(effects.castSpell(s.id, null)); continue; }
      const to = others[Math.floor(ctx.rng() * others.length)].ref;
      out.push(effects.moveItem(book.id, s.caster, to), effects.castSpell(s.id, to));
      if (s.effect === "points_up") out.push(effects.points(to, 1, "a spell"));
      if (s.effect === "points_down") out.push(effects.points(to, -1, "a spell"));
      if (s.effect === "heal") out.push(effects.heal(to, 1));
    }
    return out;
  },
});
