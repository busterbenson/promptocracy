// The DIY Spellbook's engine powers (rule 704.1; capabilities first-finder, item-names, item-spells, item-pass; the night's points effect): the pure parts, no server. The night's board takes the new
// effects (points, moveItem, castSpell) and refuses what can't be (never drops it); ctx carries the first finders, the names and the spells (never a spell's words); the two new hooks answer as giveItem does.
// The server side is tests/spellbook-server.mjs. Run: node tests/spellbook.mjs
import { createBoard, applyBoard } from "../src/engine/board-night.js";
import { assembleRules, validateEffect } from "../src/engine/hooks.js";
import { makeCtx } from "../src/engine/testing.js";
import { effects, SPELL_EFFECTS } from "../src/engine/api.js";
import { cleanName, NAME_MAX } from "../src/engine/capabilities/item-names.js";
import { cleanSpellField } from "../src/engine/capabilities/item-spells.js";
import { CAPABILITIES } from "../src/engine/capabilities/index.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const throws = (f) => { try { f(); return null; } catch (e) { return String(e.message); } };

const book = { id: "I9", kind: "item", name: "DIY Spellbook", madeBy: "W15", attrs: {} };
const flower = { id: "I1", kind: "item", name: "Flower", attrs: {} };
const blob = { id: "C1", kind: "creature", name: "Blob", attrs: {} };
const catalog = [flower, book, blob];
const grid = { has: () => true };
const pl = (ref, o = {}) => ({ ref, x: 0, y: 0, z: 0, state: "living", hearts: 3, deadDay: null, score: 0, items: {}, ...o });
const run = (eff, o = {}) => applyBoard({ n: 4, effects: eff, players: o.players ?? [pl("a"), pl("b")], creatures: [], catalog, tiles: grid, nextId: 1, spells: o.spells ?? [] });

console.log("the capabilities are registered, one file each");
check("first-finder, item-names, item-spells and item-pass are in the registry", ["first-finder", "item-names", "item-spells", "item-pass"].every((n) => CAPABILITIES.some((c) => c.name === n)));
check("each has a plain sentence and its storage", CAPABILITIES.filter((c) => ["first-finder", "item-names", "item-spells", "item-pass"].includes(c.name)).every((c) => c.sentence.length > 80 && c.storage && c.storage.migration));

console.log("effects are validated like every effect");
check("moveItem needs an entry and two different players", validateEffect(effects.moveItem("I9", "a", "b")) === null && validateEffect(effects.moveItem("I9", "a", "a")) !== null && validateEffect({ type: "moveItem", entry: "I9", from: "a" }) !== null);
check("castSpell needs a spell id and a player or null", validateEffect(effects.castSpell(3, "b")) === null && validateEffect(effects.castSpell(3, null)) === null && validateEffect(effects.castSpell(3)) === null && validateEffect({ type: "castSpell", spell: "3", target: "b" }) !== null && validateEffect({ type: "castSpell", spell: 0, target: null }) !== null);
check("the menu is the seven effects of the decision: four good, three unpleasant, ids unique", SPELL_EFFECTS.length === 7 && SPELL_EFFECTS.filter((e) => e.kind === "good").length === 4 && new Set(SPELL_EFFECTS.map((e) => e.id)).size === 7);

console.log("night: points (never below 0)");
const p1 = run([effects.points("a", 1, "a spell")], { players: [pl("a", { score: 4 }), pl("b")] });
check("+1 changes the score and writes an op the host logs", J(p1.ops) === J([{ op: "points", player: "a", delta: 1, reason: "a spell", rule: null }]) && p1.players.find((p) => p.ref === "a").score === 5, J(p1.ops));
const p2 = run([effects.points("a", -1, "a spell")], { players: [pl("a", { score: 0 }), pl("b", { score: 3 })] });
check("-1 at 0 changes nothing and writes no op; -1 at 3 is 2", p2.ops.length === 0 && run([effects.points("b", -1, "x")], { players: [pl("a"), pl("b", { score: 3 })] }).players[1].score === 2);
check("-5 from 2 is -2 (the op says what really changed), never below 0", J(run([effects.points("a", -5, "x")], { players: [pl("a", { score: 2 }), pl("b")] }).ops.map((o) => o.delta)) === J([-2]));
check("points for no such player is refused", /no player/.test(throws(() => run([effects.points("zz", 1, "x")])) || ""));

console.log("night: moveItem");
const m = run([effects.moveItem("I9", "a", "b")], { players: [pl("a", { items: { I9: 1 } }), pl("b")] });
check("the item leaves the holder and reaches the other; one op", J(m.ops) === J([{ op: "item_moved", entry: "I9", from: "a", to: "b", rule: null }]) && m.players[0].items.I9 === undefined && m.players[1].items.I9 === 1, J(m.players));
const two = run([effects.moveItem("I9", "a", "b"), effects.moveItem("I9", "b", "a")], { players: [pl("a", { items: { I9: 1 } }), pl("b")] });
check("it can go on in the same night (a then back): the second sees the first", two.players[0].items.I9 === 1 && two.ops.length === 2);
check("refused, never dropped: a holder with none, the same player, an unknown player, a creature entry", [
  [effects.moveItem("I9", "a", "b"), [pl("a"), pl("b")]], [{ type: "moveItem", entry: "I9", from: "a", to: "a" }, [pl("a", { items: { I9: 1 } }), pl("b")]],
  [effects.moveItem("I9", "a", "zz"), [pl("a", { items: { I9: 1 } })]], [effects.moveItem("C1", "a", "b"), [pl("a", { items: { C1: 1 } }), pl("b")]],
].every(([e, players]) => throws(() => run([e], { players })) !== null));
const dead = run([effects.moveItem("I9", "a", "b")], { players: [pl("a", { items: { I9: 1 }, state: "dead", deadDay: 3 }), pl("b")] });
check("a dead holder's book can be passed (a rule can free a book stuck with the dead): the item reaches the living player", dead.players[1].items.I9 === 1 && dead.players[0].items.I9 === undefined && dead.ops.length === 1, J(dead.players));
const cnt = run([effects.moveItem("I1", "a", "b")], { players: [pl("a", { items: { I1: 3 } }), pl("b", { items: { I1: 1 } })] });
check("one of several moves one: 3 and 1 become 2 and 2", cnt.players[0].items.I1 === 2 && cnt.players[1].items.I1 === 2);

console.log("night: castSpell and ctx.spells");
const sp = [{ id: 7, entry: "I9", caster: "a", effect: "heal", target: null, castNight: null }];
const cast = run([effects.castSpell(7, "b")], { spells: sp });
check("a written spell is cast on another player: one op with its effect", J(cast.ops) === J([{ op: "spell_cast", spell: 7, entry: "I9", caster: "a", target: "b", effect: "heal", rule: null }]), J(cast.ops));
check("on no one (null) is allowed", run([effects.castSpell(7, null)], { spells: sp }).ops[0].target === null);
check("refused: an unknown spell, one already cast, the writer, an unknown player", [
  () => run([effects.castSpell(8, "b")], { spells: sp }), () => run([effects.castSpell(7, "b")], { spells: [{ ...sp[0], castNight: 3, target: "b" }] }),
  () => run([effects.castSpell(7, "a")], { spells: sp }), () => run([effects.castSpell(7, "zz")], { spells: sp }),
].every((f) => throws(f) !== null));
const board = createBoard({ n: 4, players: [pl("a"), pl("b")], creatures: [], catalog, tiles: grid, nextId: 1, spells: sp });
board.apply([effects.castSpell(7, "b")]);
const snap = board.snapshot();
check("the next night rule sees it cast: no longer waiting, and not yet active (it is active the day the night opens)", snap.spells[0].castNight === 4 && snap.spells[0].target === "b"
  && makeCtx({ day: 4, players: snap.players, spells: snap.spells }).spells.written.length === 0 && makeCtx({ day: 4, players: snap.players, spells: snap.spells }).spells.active.length === 0);
const day5 = makeCtx({ day: 5, players: snap.players, spells: snap.spells });
check("on day 5 (and its night, day 5) it is active; on day 6 it is over", day5.spells.active.length === 1 && day5.spells.active[0].target === "b" && makeCtx({ day: 6, players: snap.players, spells: snap.spells }).spells.active.length === 0);
const open = makeCtx({ day: 4, spells: [{ ...sp[0], name: "Secret", text: "a spell" }] });
check("a waiting spell is in ctx.spells.written with no name or text; a spell that landed on no one is never active", J(Object.keys(open.spells.written[0]).sort()) === J(["caster", "effect", "entry", "id"]) && makeCtx({ day: 5, spells: [{ ...sp[0], castNight: 4, target: null }] }).spells.active.length === 0);

console.log("ctx: first finders and names");
const ctx = makeCtx({ day: 3, firstFinders: { I9: "a" }, itemNames: { I9: { name: "Gus's Grimoire", by: "a", day: 3 } } });
check("ctx.firstFinders and ctx.itemNames carry what the host read, frozen", ctx.firstFinders.I9 === "a" && ctx.itemNames.I9.name === "Gus's Grimoire" && ctx.itemNames.I9.by === "a" && Object.isFrozen(ctx.firstFinders) && makeCtx({}).firstFinders && J(makeCtx({}).itemNames) === "{}");

console.log("the hooks answer as giveItem does");
const base = [{ rule: 105, spawnTile: (c, cand) => cand[0] ?? null }, { rule: 107, applyOrder: (c, p) => p }];
const rules = (mods) => assembleRules([...base, ...mods]);
const mod = (hook, answer, rule = 520) => ({ rule, [hook]: (_c, _w, entry) => (entry === "I9" ? answer : undefined) });
for (const [hook, call] of [["nameItem", "nameItem"], ["writeSpell", "writeSpell"]]) {
  const none = rules([]), yes = rules([mod(hook, null)]), no = rules([mod(hook, { error: "Not you.", status: 403 })]), both = rules([mod(hook, null, 520), mod(hook, { error: "No.", status: 409 }, 530)]);
  check(`${hook}: no module is a refusal; null allows (the rule that allowed it); a refusal wins; undefined says nothing`,
    none[call]({}, { ref: "a" }, "I9").error !== undefined && yes[call]({}, { ref: "a" }, "I9").ok === true && yes[call]({}, { ref: "a" }, "I9").rule === 520
    && no[call]({}, { ref: "a" }, "I9").error === "Not you." && both[call]({}, { ref: "a" }, "I9").error === "No." && yes[call]({}, { ref: "a" }, "I1").error !== undefined);
  check(`${hook}: a bad answer is the rule's error`, !!throws(() => rules([mod(hook, "yes")])[call]({}, { ref: "a" }, "I9")));
}

console.log("the words the site keeps");
check("names: trimmed, spaces folded, 1 to 40, no control characters", cleanName("  Gus's   Grimoire ") === "Gus's Grimoire" && cleanName("") === null && cleanName("   ") === null && cleanName("x".repeat(NAME_MAX)) !== null && cleanName("x".repeat(NAME_MAX + 1)) === null && cleanName("a\u0007b") === null && cleanName(5) === null);
check("a spell's words keep a newline, never a control character; 280 at most", cleanSpellField("a\nb", 280, true) === "a\nb" && cleanSpellField("a\u0000b", 280, true) === null && cleanSpellField("x".repeat(281), 280, true) === null && cleanSpellField("x".repeat(280), 280, true) !== null && cleanSpellField("a\nb", 40) === "a b");

check("a name or a spell's words with a bidi override or a zero-width character is refused (it could pass for a player's tag)", cleanName("Gus\u202eevil") === null && cleanName("a\u200bb") === null && cleanSpellField("x\u2066y", 280, true) === null && cleanSpellField("ok \u00e9 text", 280, true) !== null);

// A game whose rules read the first finder but have no naming or spells (loadSpellbook wanted = false) still gets the first finders; only the names and spells cost nothing.
const { loadSpellbook } = await import("../src/lib/spellbook.ts");
const seen = [];
const stubDB = { prepare: (q) => ({ bind: () => ({ all: async () => { seen.push(q); return { results: /item_moves/.test(q) ? [{ entry_id: "I9", player_id: "a" }] : [{ entry_id: "I9", name: "x", named_by: "a", day: 1 }] }; } }) }) };
const lone = await loadSpellbook({ DB: stubDB }, "g", 3, false);
check("first finders are loaded for a game with neither nameItem nor writeSpell; its names and spells are not read", J(lone.firstFinders) === J({ I9: "a" }) && J(lone.itemNames) === "{}" && lone.spells.length === 0 && seen.length === 1 && /item_moves/.test(seen[0]), J([lone, seen.length]));
const full = await loadSpellbook({ DB: stubDB }, "g", 3, true);
check("with naming or spells all three are read", seen.length === 4 && full.itemNames.I9.name === "x", J(full));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
