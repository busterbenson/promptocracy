// The DIY Spellbook's powers, the site's side (rule 704.1; capabilities `first-finder`, `item-names`, `item-spells`, `item-pass`; migration 0035): what the rules are given (who first found an item,
// what holders named it, the spells written and cast), and the label an item wears once it is named. Reads only; the writes are the routes' (api-name-item.ts, api-write-spell.ts) and the night's
// (src/engine/host.ts nightBoardStatements). Nothing here decides anything about a game: a rule does (the nameItem and writeSpell hooks, the night's castSpell and moveItem effects).
import type { Env } from "./util";
import { SPELL_EFFECTS } from "../engine/capabilities/item-spells.js";

export type SpellRow = { id: number; entry: string; caster: string; effect: string; target: string | null; castNight: number | null };
export type Spellbook = { firstFinders: Record<string, string>; itemNames: Record<string, { name: string; by: string; day: number | null }>; spells: SpellRow[] };

/**
 * What a ctx carries for the Spellbook: the first grant of each item (its first finder, read from item_moves), each item kind's holder-given name, and the spells that are waiting or were cast
 * last night (`day` is the game's day: a spell cast on night n is read through day n+1 and the night that ends it). `wanted` is false for a game whose rules answer neither nameItem nor writeSpell: the names and spells are then not read, but the first finders always are (any rule may use them). @rule 704.1
 */
export async function loadSpellbook(env: Env, gameId: string, day: number | null, wanted = true): Promise<Spellbook> {
  // The first finder is a read-only fact any rule may use (capability first-finder), so it is always read (one indexed query); the names and spells are read only for a game whose rules have naming or spells.
  const fin = env.DB.prepare("SELECT entry_id, player_id FROM item_moves WHERE game_id = ? AND id IN (SELECT MIN(id) FROM item_moves WHERE game_id = ? AND kind = 'grant' GROUP BY entry_id)").bind(gameId, gameId).all();
  const [f, nm, sp] = await Promise.all([
    fin,
    wanted ? env.DB.prepare("SELECT entry_id, name, named_by, day FROM item_names WHERE game_id = ?").bind(gameId).all() : { results: [] as any[] },
    wanted ? env.DB.prepare("SELECT id, entry_id, caster_id, effect, target_id, cast_night FROM item_spells WHERE game_id = ? AND (cast_night IS NULL OR cast_night >= ?) ORDER BY id").bind(gameId, (day ?? 0) - 1).all() : { results: [] as any[] },
  ]);
  return {
    firstFinders: Object.fromEntries((f.results as any[]).map((r) => [r.entry_id, r.player_id])),
    itemNames: Object.fromEntries((nm.results as any[]).map((r) => [r.entry_id, { name: r.name, by: r.named_by, day: r.day ?? null }])),
    spells: (sp.results as any[]).map((r) => ({ id: r.id, entry: r.entry_id, caster: r.caster_id, effect: r.effect, target: r.target_id ?? null, castNight: r.cast_night ?? null })),
  };
}

/** The label an item wears: its own name, and the name a holder gave it before it, "Grimoire of Gus (DIY Spellbook)". The name is plain text: whoever shows it escapes it. @rule 704.1 */
export const itemLabel = (entryName: string, given?: string | null) => (given ? `${given} (${entryName})` : entryName);

/** The words the menu has for a spell's effect, or null for an id that is not on it. @rule 704.1 */
export const effectLabel = (id: string): string | null => SPELL_EFFECTS.find((e) => e.id === id)?.label ?? null;

/** Every item kind's holder-given name: {entry id: name}. @rule 704.1 */
export async function loadItemNames(env: Env, gameId: string, wanted = true): Promise<Record<string, string>> {
  if (!wanted) return {};
  const rows = (await env.DB.prepare("SELECT entry_id, name FROM item_names WHERE game_id = ?").bind(gameId).all()).results as any[];
  return Object.fromEntries(rows.map((r) => [r.entry_id, r.name]));
}
