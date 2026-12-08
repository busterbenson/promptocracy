// The night's board, as a pure function (rules 601-603): the effects the game's `night` hook returned, applied in order to an in-memory copy of the
// players and the creatures. Plain JavaScript with no D1 in it, so the Worker (src/engine/host.ts, which turns the result into one batch) and the tests
// (plain node) share ONE implementation. An effect the board can't take (an uncharted or occupied tile, an unknown creature, a rise for someone who
// isn't dead) THROWS: refused, never dropped, so a rule can't pass its tests with an effect that silently does nothing. Two exceptions, a rule's
// move and a step onto a tile already taken that night: those are skipped and logged as ops (move_refused, step_refused). The night's rules run one at a
// time and each plans from the board the earlier ones left (602.6), so they should not collide; the skip stays as the backstop, so a collision
// that does slip through must not hold the whole night open.
import { attr } from "./api.js";
import { makeContext, makeTiles } from "./hooks.js";
import { placeOp, removeOp } from "./capabilities/structures.js";
import { healGain } from "./capabilities/heal.js";
import { passOp } from "./capabilities/item-pass.js";
import { retileOp } from "./capabilities/retile.js";
import { copyAcquired, gainedOn, takeOp } from "./capabilities/item-use.js";
import { castOp } from "./capabilities/item-spells.js";

/** @rule 602.2 */
const here = (x, y, z) => (o) => o.x === x && o.y === y && o.z === z;

/**
 * A rule moves a player's piece (not the player's own move). The guards of a player's own move (504.2): the tile is charted and nothing stands on it; the player is living or a Ghost (a dead player's piece lies where it fell, 603.1; W14, Buster 2026-12-02: a Ghost is a player and moves).
 * Unlike the other board effects, a refused move is skipped and logged, not thrown: the tile a random rule picked may have been taken earlier in the same night, and
 * that must not hold the whole night open. The skip is an op, so History records it and a rule's tests can see it. Does not chart (504.1 is "when you move").
 * @rule 504.2
 */
function moveOp(P, e, tiles, occupied) {
  const p = P.get(e.player);
  const { x, y, z } = e.to;
  const why = !p ? `no player ${e.player}` : p.state !== "living" && p.state !== "ghost" ? `${e.player} is not living or a Ghost` : !tiles.has(x, y, z) ? `${x},${y},${z} is not charted`
    : occupied(x, y, z) ? `${x},${y},${z} is occupied` : null;
  if (why) return { op: "move_refused", player: e.player, x, y, z, why };
  const op = { op: "move", player: p.ref, from: { x: p.x, y: p.y, z: p.z }, x, y, z, reason: e.reason ?? null };
  p.x = x; p.y = y; p.z = z;
  return op;
}

/**
 * The night's board as one state that effects are applied to in turn: `createBoard(init)`, then `board.apply(effects)` any number of times, then `board.result()`.
 * `board.snapshot()` is the board as it stands now, in the shape `makeContext` takes, so the rule that comes next in the night can be given a ctx that shows what
 * the rules before it did (602.6). Applying a list in several `apply` calls gives exactly what applying the joined list in one does: the same state is carried
 * through, a creature's refused step included. `init` is what `applyBoard` takes, less `effects`: `players`: [{ref, x, y, z, hearts, state, deadDay}], `creatures`: the live
 * ones [{id, entry, x, y, z, hearts, resting, restsNight}], `catalog`: [{id, kind, attrs}], `tiles`: has(x, y, z), `nextId`: the id the first appearing creature gets,
 * `structures`: the structures already on the board [{entry, x, y, z, w, h}] (optional), `granted`: the once-grants already given ["<once id>|<player ref>"] (optional), `maxHearts`: the most hearts a player can have, the game's hearts.start (optional, 3),
 * `stepGuard(creature, to, snapshot)`: asked for every creature step before it lands (rule 526.1; capability `step-guard`): null to let it, or {rule, error} to refuse it (the step is skipped and logged, the creature stays where it was). `creature` is the board's creature,
 * `snapshot` is the board as it stands now (the ctx options), so the host can ask the rules with the board the earlier rules left. A guard that throws is not a refusal: the error propagates and the night skips the rule that planned the step (107.6) (optional).
 * @rule 602.4, 603.1, 603.3
 */
export function createBoard({ n, players, creatures, catalog, tiles, nextId, structures = [], granted = [], maxHearts = 3, spells = [], stepGuard = null }) {
  const P = new Map(players.map((p) => [p.ref, { ...p, items: { ...(p.items ?? {}) }, acquired: copyAcquired(p.acquired) }]));
  const once = new Set(granted);   // "<once id>|<player ref>": the once-grants already given, in earlier nights and tonight (rule 704.1)
  const C = creatures.map((c) => ({ ...c }));
  const SP = spells.map((x) => ({ ...x }));   // the spells written and not yet cast, and the ones cast last night: [{id, entry, caster, effect, target, castNight}]
  // Every structure has an id: a row's own, or a negative one while it has no row (placed tonight; the ones a test passes without an id), so a rule can name it (a remove effect).
  let tmpId = 0;
  const S = structures.map((x) => ({ ...x, id: x.id ?? --tmpId }));
  const ops = [], died = [], rose = [];
  const blocked = new Set(); // creatures with a refused step tonight
  const T = new Map();   // the tiles a rule gave another entry tonight (capability retile): "x,y,z" -> entry id
  let id = nextId;
  /** @rule 602.2 */
  const occupied = (x, y, z) => [...P.values()].some(here(x, y, z)) || C.some((c) => !c.gone && here(x, y, z)(c));
  /** @rule 603.2 */
  const live = (cid) => C.find((c) => c.id === cid && !c.gone);
  // Everything `apply` changes, so a list the board refuses partway can be undone: `apply` is all or nothing, and a night rule that is skipped (src/engine/hooks.js) leaves
  // no half of its effects on the board.
  /** @rule 602.6 */
  const save = () => ({ P: [...P.entries()].map(([k, p]) => [k, { ...p, items: { ...p.items }, acquired: copyAcquired(p.acquired) }]), C: C.map((c) => ({ ...c })), SP: SP.map((x) => ({ ...x })), S: S.map((x) => ({ ...x })), T: [...T],
    ops: [...ops], died: [...died], rose: [...rose], blocked: [...blocked], once: [...once], id, tmpId });
  /** @rule 602.6 */
  const restore = (k) => {
    P.clear(); for (const [ref, p] of k.P) P.set(ref, p);
    C.splice(0, C.length, ...k.C); SP.splice(0, SP.length, ...k.SP); S.splice(0, S.length, ...k.S);
    T.clear(); for (const [key, v] of k.T) T.set(key, v);
    ops.splice(0, ops.length, ...k.ops); died.splice(0, died.length, ...k.died); rose.splice(0, rose.length, ...k.rose);
    blocked.clear(); for (const b of k.blocked) blocked.add(b);
    once.clear(); for (const o of k.once) once.add(o);
    id = k.id; tmpId = k.tmpId;
  };
  /** @rule 602.4, 603.1, 603.3 */
  function apply(effects) {
    const before = save();
    try { applyEach(effects); } catch (e) { restore(before); throw e; }
  }
  /** @rule 602.4, 603.1, 603.3 */
  function applyEach(effects) {
    for (const e of effects) {
      switch (e.type) {
        case "appear": {
          const entry = catalog.find((x) => x.id === e.entry);
          if (!entry) throw new Error(`appear: no catalog entry ${e.entry}`);
          const { x, y, z } = e.tile;
          if (!tiles.has(x, y, z)) throw new Error(`appear: ${x},${y},${z} is not charted`);
          if (occupied(x, y, z)) throw new Error(`appear: ${x},${y},${z} is occupied`);
          const h = attr(entry, "hearts");
          const c = { id: id++, entry: entry.id, x, y, z, hearts: Number.isInteger(h) ? h : null, resting: false, restsNight: null };
          C.push(c);
          ops.push({ op: "appear", id: c.id, entry: c.entry, x, y, z, hearts: c.hearts });
          break;
        }
        case "grant": {
          // A rule gives a player items (rule 704.1): the player is one of the game's, the entry an item of the catalog. The holdings go onto the in-memory player, so the NEXT
          // night rule sees them (602.6). A once-grant already given (an earlier night, the join, or an earlier rule tonight) is skipped, with no op and no History line.
          const p = P.get(e.player);
          if (!p) throw new Error(`grant: no player ${e.player}`);
          const entry = catalog.find((x) => x.id === e.entry);
          if (!entry || entry.kind !== "item") throw new Error(`grant: ${e.entry} is not an item entry of the catalog`);
          if (e.once !== undefined) { const k = `${e.once}|${p.ref}`; if (once.has(k)) break; once.add(k); }
          p.items[entry.id] = (p.items[entry.id] ?? 0) + e.count;
          gainedOn(p, entry.id, e.count, n);
          ops.push({ op: "grant", player: p.ref, entry: entry.id, count: e.count, once: e.once ?? null, rule: e.rule ?? null });
          break;
        }
        case "heal": {
          // A rule gives a living player hearts back (rules 601.1, 601.4): never above maxHearts, never for a player who is not living (a revive is 603.4's). A heal that changes nothing
          // makes no op and no History line. The player's hearts change on the in-memory player, so the NEXT night rule sees them (602.6).
          const p = P.get(e.player);
          if (!p) throw new Error(`heal: no player ${e.player}`);
          const gain = healGain(p.hearts, e.hearts, maxHearts, p.state);
          if (gain > 0) { ops.push({ op: "heal", player: p.ref, hearts: gain, from: p.hearts, left: p.hearts + gain }); p.hearts += gain; }
          break;
        }
        case "showCard": {
          // A rule shows one player a card (rule 701.1): the player is one of the game's, the entry one of the catalog's. No board change: only a private op, never a History line.
          if (!P.get(e.player)) throw new Error("showCard: no such player");
          if (!catalog.find((x) => x.id === e.entry)) throw new Error("showCard: not an entry of the catalog");
          ops.push({ op: "card", player: e.player, entry: e.entry, text: e.text, rule: e.rule ?? null });
          break;
        }
        case "newsletter": {
          // A rule has Gremlin write the next day's newsletter (rule 106.1): the masthead is a catalog entry, and it is one issue a night. No board change and no History line: the site writes the issue after the day opens.
          if (!catalog.find((x) => x.id === e.entry)) throw new Error("newsletter: not an entry of the catalog");
          if (ops.some((o) => o.op === "newsletter")) throw new Error("newsletter: one issue a night");
          ops.push({ op: "newsletter", entry: e.entry, rule: e.rule ?? null });
          break;
        }
        case "points": {
          // A rule gives a player points at night (rule 401), never taking a score below 0: a change of 0 makes no op and no History line. The score changes on the in-memory player, so the NEXT night rule sees it.
          const p = P.get(e.player);
          if (!p) throw new Error(`points: no player ${e.player}`);
          const before = p.score ?? 0, after = Math.max(0, before + e.delta);
          if (after !== before) { ops.push({ op: "points", player: p.ref, delta: after - before, reason: e.reason, rule: e.rule ?? null }); p.score = after; }
          break;
        }
        case "moveItem": {
          // A rule passes an item from one player to another (rule 704.1): both are players of the game, the first holds it. The holdings change on the in-memory players, so the NEXT night rule sees them.
          ops.push(passOp(e, P, catalog, n));
          break;
        }
        case "take": {
          // A rule takes items away from a player (rule 704.1): the oldest units first, never below what they hold. A take that changes nothing makes no op and no History line. The holdings
          // (and the days they were acquired) change on the in-memory player, so the NEXT night rule sees them.
          const o = takeOp(e, P, catalog);
          if (o) ops.push(o);
          break;
        }
        case "castSpell": {
          // A rule casts a written spell (rule 704.1): it lands on a player other than its writer, or on no one.
          ops.push(castOp(e, SP, P, n));
          break;
        }
        case "place": {
          const o = placeOp(e, catalog, tiles, occupied, S);
          S.push({ id: --tmpId, entry: o.entry, x: o.x, y: o.y, z: o.z, w: o.w, h: o.h, variant: o.variant ?? null });
          ops.push({ ...o, tmp: tmpId });
          break;
        }
        case "remove": {
          // A structure leaves the board (rule 701.5); a later rule's ctx no longer shows it. One placed earlier tonight has no row and gets none: its place op is marked
          // `gone` and its remove op is `fresh`, so the host writes no row for either, and History still tells both (night 8's Mole Holes were placed and taken away in
          // one night and left no trace, 2026-12-02).
          const o = removeOp(e, S);
          // The place op is REPLACED, never changed in place: a snapshot (`save`) shares the op objects, so a rule that removes and then fails must leave it as it was.
          const at = o.fresh ? ops.findIndex((x) => x.op === "place" && x.tmp === o.structure) : -1;
          if (at >= 0) ops[at] = { ...ops[at], gone: true };
          ops.push(o);
          break;
        }
        case "retile": {
          // A rule gives a charted tile another catalog entry (capability retile): the board remembers it, so the NEXT night rule's ctx.tiles shows it (602.6), and the host writes tiles.entry_id.
          const key = `${e.tile.x},${e.tile.y},${e.tile.z ?? 0}`;
          const o = retileOp({ ...e, tile: { x: e.tile.x, y: e.tile.y, z: e.tile.z ?? 0 } }, catalog, tiles, T.has(key) ? T.get(key) : (tiles.get(e.tile.x, e.tile.y, e.tile.z ?? 0)?.entry ?? null));
          if (o) { T.set(key, o.entry); ops.push(o); }
          break;
        }
        case "step": {
          const c = live(e.creature);
          if (!c) throw new Error(`step: no creature ${e.creature} on the board`);
          const { x, y, z } = e.to;
          if (!tiles.has(x, y, z)) throw new Error(`step: ${x},${y},${z} is not charted`);
          // Each rule's night sees the same board, so two rules (602's Blob, 606's Pancake) can pick one tile in a night. The later step is skipped and
          // logged, as a refused move is: the creature stays where it is (602.4), and one collision does not hold the whole night open.
          // Its later steps tonight were planned from the tile it didn't reach, so they are skipped too: it stays where it is, never jumps a tile.
          if (blocked.has(c.id)) { ops.push({ op: "step_refused", id: c.id, entry: c.entry, x, y, z, why: "an earlier step was refused" }); break; }
          // A rule may refuse the step (602.4, capability `step-guard`): skipped and logged, naming the rule, like an occupied tile. A guard that THROWS (a handler's bug) is not a refusal: it
          // propagates, and the night's own isolation (rule 107.6, `skip`) skips the rule whose step it was, says so in History and tells the moderator, as for any rule that fails.
          if (stepGuard) {
            const no = stepGuard(c, { x, y, z }, self.snapshot());
            if (no) { blocked.add(c.id); ops.push({ op: "step_refused", id: c.id, entry: c.entry, x, y, z, why: no.error, rule: no.rule ?? null, refused: true }); break; }
          }
          if (occupied(x, y, z)) { blocked.add(c.id); ops.push({ op: "step_refused", id: c.id, entry: c.entry, x, y, z, why: `${x},${y},${z} is occupied` }); break; }
          c.x = x; c.y = y; c.z = z;
          ops.push({ op: "step", id: c.id, x, y, z });
          break;
        }
        case "move": {
          ops.push(moveOp(P, e, tiles, occupied));
          break;
        }
        case "rest": {
          const c = live(e.creature);
          if (!c) throw new Error(`rest: no creature ${e.creature} on the board`);
          c.restsNight = n + 1;
          ops.push({ op: "rest", id: c.id, night: n + 1 });
          break;
        }
        case "bite": {
          const t = e.target;
          if (t.player !== undefined) {
            const p = P.get(t.player);
            if (!p) throw new Error(`bite: no player ${t.player}`);
            if (p.state !== "living") break; // the dead take no more bites (601.3)
            const left = Math.max(0, p.hearts - e.hearts);
            ops.push({ op: "bite", player: p.ref, hearts: p.hearts - left, left });
            p.hearts = left;
            if (left === 0) { p.state = "dead"; p.deadDay = n; died.push(p.ref); ops.push({ op: "die", player: p.ref }); }
          } else {
            const c = live(t.creature);
            if (!c) break; // already gone tonight
            if (c.hearts === null) break; // a creature with no hearts can't lose any (601.2)
            const left = Math.max(0, c.hearts - e.hearts);
            ops.push({ op: "bite", creature: c.id, hearts: c.hearts - left, left });
            c.hearts = left;
            if (left === 0) { c.gone = true; ops.push({ op: "gone", id: c.id }); }
          }
          break;
        }
        case "log": {
          // A night rule's own History line (Rickshaw 516.2, "told in the night's log"): written as the rule wrote it, in the night's order. Changes nothing on the board.
          ops.push({ op: "log", text: e.template, rule: e.rule ?? null });
          break;
        }
        case "rise": {
          const p = P.get(e.player);
          if (!p || p.state !== "dead") throw new Error(`rise: ${e.player} is not a dead player`);
          p.state = "ghost"; rose.push(p.ref);
          ops.push({ op: "rise", player: p.ref });
          break;
        }
        default:
          throw new Error(`the board can't apply a ${e.type} effect`);
      }
    }
  }
  /** @rule 602.4, 603.1, 603.3 */
  const result = () => ({ players: [...P.values()], creatures: C.filter((c) => !c.gone), structures: S, ops, died, rose });
  const self = {
    apply,
    result,
    /**
     * The board as it stands, as `makeContext` options (players, creatures, structures, nextCreatureId): everything else a ctx has (day, settings, catalog, tiles ...) the
     * caller adds. A creature keeps the `resting` it started the night with (a creature that rests tonight rests the NEXT night, 602.5), and one that appeared tonight is not
     * resting. A structure placed tonight has no row yet, so it gets the next negative id (the ids the placement capability gives, src/engine/capabilities/placement.js).
     * @rule 602.6
     */
    snapshot() {
      return {
        players: [...P.values()].map((p) => ({ ...p, items: { ...p.items }, acquired: copyAcquired(p.acquired) })),
        creatures: C.filter((c) => !c.gone).map((c) => ({ id: c.id, entry: c.entry, x: c.x, y: c.y, z: c.z, hearts: c.hearts, resting: !!c.resting, items: { ...(c.items ?? {}) } })),
        structures: S.map((o) => ({ ...o })),
        nextCreatureId: id,
        spells: SP.map((x) => ({ ...x })),
        // A tile a rule gave another entry tonight (capability retile) shows it to the next rule; hills and every other tile stay as charted.
        ...(T.size ? { tiles: makeTiles(tiles.list().map((t) => T.has(`${t.x},${t.y},${t.z}`) ? { ...t, entry: T.get(`${t.x},${t.y},${t.z}`) } : t)) } : {}),
      };
    },
  };
  return self;
}

/**
 * Applies `effects` for night `n` in one go: `createBoard` and a single `apply`. Same arguments as `createBoard`, plus `effects`. Returns {players, creatures, structures, ops, died, rose}
 * where ops are the records the host writes (in order).
 * @rule 602.4, 603.1, 603.3
 */
export function applyBoard({ effects, ...init }) {
  const board = createBoard(init);
  board.apply(effects);
  return board.result();
}

/**
 * The night's rules run one at a time, lowest rule number first (rule 602.6), on `board`. `ctx` is what the first rule sees; after each rule its effects go onto the board and
 * the next is given `makeContext({...base, ...board.snapshot()})`: the board as that rule's predecessors left it (their steps, appearances with their ids, moves, bites, deaths,
 * risings and structures placed). `base` is every ctx option that is not the board (day, now, settings, catalog, tiles, rng ...), so the rng, the settings and the catalog
 * are the ones every rule has always shared. Returns the rules' effects joined in order, validated as `rules.night` does; the board has all of them applied, which is the same
 * as applying that list once. `skip({rule, stage, message})`, when given, isolates each rule: one whose code throws, whose effects the night refuses or whose effects the
 * board refuses is skipped for the night (none of its effects are on the board, `apply` is all or nothing) and the next rule plans from the board as it stood before it.
 * @rule 602.6
 */
export function runNight(rules, board, { ctx, base, info, skip }) {
  return rules.night(ctx, info, (effects) => { board.apply(effects); return makeContext({ ...base, ...board.snapshot() }); }, skip);
}
