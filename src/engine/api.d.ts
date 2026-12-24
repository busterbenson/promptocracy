// Types for "promptocracy/engine". Rule modules are erasable TypeScript: these types are for the editor and for
// review; nothing here exists at run time except what api.js exports.
/** `entry` is the tile's catalog tile entry id (701.1), or null for a blank tile. */
export type Tile = { x: number; y: number; z: number; entry?: string | null;
  /** How many hills the tile has: a whole number 0 to 20 a rule charted it with, or null where the game has no count (every tile charted before, and tiles charted without one). On ctx.tiles.get(x, y, z) and ctx.tiles.list(); on a chart effect it sets the count of a NEWLY charted tile (capability tile-hills). */
  hills?: number | null };
export type Settings = Record<string, any>;
export type Player = { ref: string; color: string; score: number; x: number; y: number; z: number; living: boolean; hearts: number; state: "living" | "dead" | "ghost"; deadDay: number | null;
  /** The catalog items they hold: entry id to how many (rule 704.1). {} when none. */
  items: Readonly<Record<string, number>>;
  /** The day each unit of each item they hold was acquired (a give, a pass or a grant brings it that day; 0 before the first day): entry id to a list of days, oldest first, one number per unit, the same length as items[entry] (rule 704.1; capability item-use). {} when none, and always {} in the turn guard's own board-less question. */
  acquired: Readonly<Record<string, readonly number[]>>;
  /** The game day that was being played when the player joined (the day ctx.day holds in their onJoin); 0 = before day 1 (setup); null where the game does not know (the turn guard's board-less question). Derived from joined_at and the days' start times (rule 512.4; capability join-day). */
  joinedDay: number | null };
export type Creature = { id: number; entry: string; x: number; y: number; z: number; hearts: number | null; resting: boolean;
  /** The catalog items it holds: entry id to how many (rule 704.1; capability creature-items). {} when it holds nothing. */
  items: Readonly<Record<string, number>> };
/** An entry of the catalog. `madeBy` is the commission that made it ("W4"), `name` its name; null when the entry has none (rule 703.4). `requester` is the ref of the player whose commission made it (null for a starter entry). */
export type CatalogEntry = { id: string; kind: string; name: string | null; madeBy: string | null; requester: string | null; attrs: Record<string, unknown>; /** The game day whose night made the entry, or null (an entry nothing made): count only visits after it (capability visits). */ day: number | null; /** How many saved drawings the entry has: a structure placed with variant n is drawn in the nth (capability structures). */ drawings: number };
/** A structure on the board (rule 701.5): `entry` is its catalog entry; x, y is the lowest corner of its footprint, which is w tiles along x and h along y on level z. */
export type Structure = { id: number; entry: string; x: number; y: number; z: number; w: number; h: number; /** Which of the entry's saved drawings this placement is drawn in (0 to 19, wrapped to the drawings it has), null for its default drawing (capability structures). */ variant: number | null };
export type Tiles = { has(x: number, y: number, z?: number): boolean; get(x: number, y: number, z?: number): Tile | undefined; list(): Tile[]; size: number };
export type Mark = "majority" | "unanimous";
export type Ctx = {
  /** The day number, or null while the game runs on turns. */
  day: number | null;
  now: string;
  settings: Settings;
  players: readonly Player[];
  /** The creatures on the board, in the order they appeared (rule 602). */
  creatures: readonly Creature[];
  /** The structures on the board (rule 701.5). Find the one on a tile with structureAt(). */
  structures: readonly Structure[];
  /** The tiles players' pieces moved off by their own move today, in order (rule 504.2). Empty again when the next day begins, and in the night. Every move is listed, living or Ghost, whatever the tile: filtering is the rule's job. */
  /** Who first found each item: {item id: player ref}, for every item a player has been given (capability first-finder; rule 704.1). */
  firstFinders: Readonly<Record<string, string>>;
  /** The names holders gave items: {item id: {name, by: player ref, day}} (capability item-names; rule 704.1). */
  itemNames: Readonly<Record<string, { name: string; by: string; day: number | null }>>;
  /** Spells (capability item-spells; rule 704.1): `written` are waiting to be cast (their words are never in ctx), `active` were cast last night and last the day the night opened and the night that ends it. */
  spells: { written: ReadonlyArray<{ id: number; entry: string; caster: string; effect: string }>; active: ReadonlyArray<{ id: number; entry: string; caster: string; target: string; effect: string; castNight: number }> };
  leftToday: ReadonlyArray<{ x: number; y: number; z: number; player: string }>;
  /** What every player did today, oldest first, read before the action being checked (capability today; rules 504.2, 704.1). Empty again when the next day begins, and in the night.
   *  gives: each give of an item, to a player or to a creature (with the creature's catalog entry). pickups: each item a rule gave a player after an action (a Flower picked up). moves: each tile a piece left by its own move. */
  today: {
    gives: ReadonlyArray<{ giver: string; entry: string; to: { player: string } | { creature: number; entry: string } }>;
    pickups: ReadonlyArray<{ player: string; entry: string }>;
    moves: ReadonlyArray<{ player: string; from: { x: number; y: number; z: number } }>;
    /** Every strike so far today, of a player or of a creature (with the creature's catalog entry), oldest first: the record a once-a-day rule reads (capability today; rule 601.2). */
    strikes: ReadonlyArray<{ striker: string; to: { player: string } | { creature: number; entry: string } }>;
  };
  /** The days (oldest first) on which this player's piece moved onto this tile by its own move, once per move: every earlier day and today's earlier moves, not the move being checked, so a rule that counts this move adds 1 (capability visits; rule 504.2). A piece a rule moved is not a visit. */
  visitsTo(player: string, tile: { x: number; y: number; z?: number }): readonly number[];
  /** The Era that ended since the last night's rules ran (capability era-ended; rule 402.3): {era, name, champion (a player ref), day}, or null. An Era is decided as its night closes, after that night's rules ran, so the next night's rules see it from their first line. Read-only; null outside the night. */
  /** The Era being played now (capability era; rule 402.1): {era, name, champion (the current Champion's player ref, or null while nobody has won an Era), startedDay}, or null before day 1. Read-only. */
  era: { era: number; name: string | null; champion: string | null; startedDay: number | null } | null;
  eraEnded: { era: number; name: string | null; champion: string | null; day: number } | null;
  /** Items the board draws on this player's avatar (rule 701.1, capability avatar-marks): a list of catalog item ids, or undefined to say nothing. Every rule's answers are joined in rule order, repeats dropped, at most 3;
   *  an answer that is not a list of item entries is logged and ignored. Nothing is stored: answer from ctx (ctx.today is empty again when the next day begins). Asked of every player, for the public board. */
  avatarMarks?(ctx: Ctx, player: Player): string[] | undefined;
  /** May this creature bite this player (rule 602.5)? Runs every rule's biteAllowed: false when one refuses. A creature or player may be given by id or ref. A biteAllowed handler must not call it. */
  mayBite(creature: Creature | number, player: Player | string): boolean;
  /** May this creature step onto this tile (rule 526.1)? Runs every rule's stepAllowed: false when one refuses. A creature may be given by id, or as an object (spread the creature with the x, y it would stand on after its earlier steps when planning more than one step). The night's board asks it for every step anyway; a stepping rule asks first to choose another tile. */
  mayStep(creature: Creature | number, to: { x: number; y: number; z?: number }): boolean;
  /** The id the next creature to appear will get: step or rest it by this id later in the same night. */
  nextCreatureId: number;
  /** The game's catalog entries (rule 701). Read an attribute with attr(). */
  catalog: readonly CatalogEntry[];
  tiles: Tiles;
  /** Marks by rule number. Empty until proposals arrive. */
  rulebook: { marks: Readonly<Record<number, Mark>> };
  /** Float in [0, 1). */
  rng: () => number;
  /** The turn model of the games that still run on turns. Goes when days arrive. */
  turn: { round: number; turn: number; moved: boolean; gave: boolean;
    /** The items the acting player has given today, [{entry, to}] (rule 704.1). */
    given: ReadonlyArray<{ entry: string; to: string }> };
  judge?: (question: string) => unknown;
};
export type Actor = { ref: string };
/** What is being posted (rule 805.1): a note, or a comment under note `note`, to `to` (a player ref, "gremlin" or "chalant"). */
export type NotePost = { kind: "note" } | { kind: "comment"; note: number; to: string };
export type Action =
  | { kind: "move"; to?: Tile }
  | { kind: "propose" }
  | { kind: "vote" }
  | { kind: "end_turn" }
  /** Give one of your hearts to a dead player's piece next to you (rule 603.4). target: the dead player's ref. */
  | { kind: "give_heart"; target?: string }
  /** Give another player an item of the catalog (rule 704.1). target: the receiver's ref; entry: the item's catalog id. */
  | { kind: "give_item"; target?: string; entry?: string }
  /** Give a creature on the board an item of the catalog (rule 704.1; capability creature-items). creature: its id; entry: the item's catalog id. afterAction is called with it once the give is allowed. */
  | { kind: "give_creature"; creature?: number; entry?: string }
  /** Strike a creature on the board (rules 601.2, 601.3; capability creature-strike). creature: its id. afterAction is called with it once the strike is allowed; a rule's hurt effect is how it costs the creature hearts. */
  | { kind: "strike"; creature?: number }
  /** Use up one of an item you hold (rule 704.1; capability item-use). entry: the item's catalog id. afterAction is called with it once the use is allowed; a rule's grant effect is how the player gets something back. */
  | { kind: "use_item"; entry?: string }
  /** Strike another player's piece (rules 601.2, 603.1; capability player-strike). target: the struck player's ref. afterAction is called with it once the strike is allowed; a rule's hurtPlayer effect is how it costs them hearts. */
  | { kind: "strike_player"; target?: string }
  /** Act on a structure on the board without moving (rule 701.5; capability structure-action). structure: its id in ctx.structures; verb: what the player chose ("roll"). afterAction is called with it once the action is allowed; a rule can return points, grant or remove. */
  | { kind: "structure_action"; structure?: number; verb?: string };
/** A refusal. status is 400 (default), 403, 409 or 500. */
export type Refusal = { error: string; status?: 400 | 403 | 409 | 500 };
export type Effect =
  | { type: "chart"; tiles: Tile[] }
  /** afterAction, onJoin or night: gives the player `count` of a catalog item (rule 704.1), recorded as held and logged in History. A rule's way to hand out an item (picking one up, a start pack, a daily gift). At night they hold it when the next day begins, and the next night rule sees it in ctx.players[i].items. `once: "<id>"` (lower case letters, digits, dashes, at most 40) gives it to each player at most once ever, however many times and from wherever the grant is returned (capability item-grants). */
  | { type: "grant"; player: string; entry: string; count: number; once?: string }
  /** onEnacted, applyAction, afterAction or night (rule 401): the player's score changes by `delta` (History: "+3: <reason>"). After an action it is written in that action's own batch. At night a score never goes below 0 (a change of 0 writes nothing). */
  | { type: "points"; player: string; delta: number; reason: string }
  /** afterAction or night (capability heal; rules 601.1, 601.4): a living player gets up to `hearts` (1 to 20) hearts back, never above hearts.start and never for a player who is not living; a heal that changes nothing writes nothing. */
  | { type: "heal"; player: string; hearts: number }
  /** night only (capability item-pass; rule 704.1): one of the item `entry` goes from the player `from`, who must hold it, to the different player `to`, without a give action. Not a give (ctx.today.gives never lists it). Logged in the item moves and in History. */
  | { type: "moveItem"; entry: string; from: string; to: string }
  /** night only (capability item-use; rule 704.1): takes up to `count` (1 to 20) of the item `entry` from the player, the OLDEST units first, never below what they hold. A take that changes nothing writes nothing; otherwise History says "<name> lost a <Item> (<id>)." Refused (the night rule is skipped) for a player not in the game or an entry that is not an item of the catalog. */
  | { type: "take"; player: string; entry: string; count: number }
  /** night only (capability item-spells; rule 704.1): casts the written spell `spell` (an id from ctx.spells.written) on the player `target` (never its writer), or on no one (null). It is then in ctx.spells.active from the next day. History shows its name, text and effect. */
  | { type: "castSpell"; spell: number; target: string | null }
  /** afterAction or night (capability private-card; rule 701.1): shows ONE player a card, the catalog entry `entry` with `text` (1 to 600 characters, such as a limerick). Only that player sees it, in their own notifications; no History or log line is written, so nothing about it (words, tile, recipient) is public. */
  | { type: "showCard"; player: string; entry: string; text: string }
  /** night only, once a night (capability newsletter; rule 106.1; Rickshaw uses it for 208.1): Gremlin writes the newsletter for the day this night opens, masthead = the catalog entry `entry`'s name. Written by the site after the day opens, from public History only, with the last 5 issues; shown at the top of the Summary tab. No ctx field: a rule never reads an issue. */
  | { type: "newsletter"; entry: string }
  /** nightEnd only (capability game-end; rule 404): the game ends as the night closes with this ending, won by `player` or by nobody (null). */
  | { type: "endGame"; name: string; player: string | null; reason: string }
  | { type: "log"; template: string; args: Record<string, unknown> }
  | { type: "champion"; player: string; reason: string }
  /** afterAction after a give_creature only, and only for the creature that was given the item (capability creature-items): the creature's count of the item `entry` goes down by 1 (rule 704.1). It must hold one, counting a give in the same action; otherwise the effect is refused. */
  | { type: "eat"; creature: number; entry: string }
  /** afterAction after ANY action (a give, a strike, a move, a use ...), for any creature on the board, not only the one the action names (capability creature-items; Buster, 2026-12-08: a move that completes a flank kills a 1-heart creature): the creature loses `hearts` hearts (1 to 99), never below 0; at 0 it dies and leaves the board (rules 601.3, 603.2). A creature with no hearts (601.2) loses none. A creature that is not on the board is refused; if the creature lost hearts or left the board since the rules read it, the action is rolled back (a 409), so a hurt never lands on a changed board. */
  | { type: "hurt"; creature: number; hearts: number }
  /** afterAction after a strike_player only (capability player-strike; rules 601.2, 603.1): the struck player (and no other) loses `hearts` (1 to 20), never below 0; at 0 they are dead (603.1). A player who is not living loses nothing. History says "<name> lost 1 heart and has 2 left." (and "<name> died."). */
  | { type: "hurtPlayer"; player: string; hearts: number }
  | { type: "appear"; entry: string; tile: Tile }
  /** night only: a structure entry onto the board, `tile` its lowest x and y. Every tile of its footprint must be charted, with no piece or creature on it and no other structure. Refused (the night fails) otherwise. */
  | { type: "place"; entry: string; tile: Tile; under?: true; variant?: number }
  /** afterAction or night: a structure leaves the board for good (rule 701.5; capability structures). `target.structure` is an id of ctx.structures. Later night rules no longer see it. */
  | { type: "remove"; target: { structure: number } }
  /** night only: moves a creature one tile. Skipped, and logged in History, when another piece or creature already stands there (another rule may have taken it the same night); the creature stays put. */
  | { type: "step"; creature: number; to: Tile }
  /** night only: moves a living player's piece, or a Ghost's, to a charted tile with no piece or creature on it. Skipped, and logged in History, when the tile is uncharted or occupied or the player is dead (or unknown). Does not chart. */
  | { type: "move"; player: string; to: Tile; reason?: string }
  /** night only: a tile that is already charted gets another catalog tile entry (capability retile). `tile` must be charted and `entry` a tile entry of the catalog, or the night refuses it; the same entry as now changes nothing. Later night rules see the new entry in ctx.tiles the same night; the tile's hills stay. */
  | { type: "retile"; tile: Tile; entry: string }
  | { type: "bite"; target: { player: string } | { creature: number }; hearts: number }
  | { type: "rest"; creature: number }
  | { type: "rise"; player: string }
  | { type: "game_over"; ending: "paradox" | "last_standing" | "everyone_dead"; player: string | null; reason: string };

/** An action type's parameter (rule 103.5): a player of the game (other: true leaves out the proposer) or a whole number from min to max. */
export type ActionParam = { key: string; label: string; kind: "player"; other?: boolean } | { key: string; label: string; kind: "int"; min: number; max: number };
/** What actionType() answers: the type id a proposal carries, its name, the rules it touches (the votes it needs include theirs) and its parameters. */
export type ActionType = { type: string; name: string; touches: number[]; params: ActionParam[] };
/** A passed action as applyAction sees it: params hold a player's ref for a "player" param. */
export type ActionProposal = { type: string; params: Record<string, string | number>; number: number; player: string };

export type Hooks = {
  /** Called before a turn action, after the engine's own gates. Rule order; the first refusal wins. An action
   *  with no `to` is a question ("may this player move at all?"): answer null unless the player can never move. */
  actionAllowed?(ctx: Ctx, actor: Actor, action: Action): Refusal | null;
  /** In the same batch as the action. Effects of all modules are joined in rule order. */
  afterAction?(ctx: Ctx, actor: Actor, action: Action): Effect[];
  /** At join. Exactly one module. A tile from `candidates` (the charted ground tiles), or null for no room. */
  spawnTile?(ctx: Ctx, candidates: readonly Tile[]): Tile | null;
  // Defined now so their types are settled; the engine calls them in later changes.
  voteMark?(ctx: Ctx, proposal: unknown): Mark;
  electorate?(ctx: Ctx): string[];
  tally?(ctx: Ctx, proposal: unknown, votes: unknown, electorate: string[]): unknown;
  applyOrder?(ctx: Ctx, passed: unknown[]): unknown[];
  onEnacted?(ctx: Ctx, proposal: unknown): Effect[];
  /** When a player joins (capability item-grants, rule 704.1): `player` is {ref}, already on ctx.players. Returns grant effects only (a start pack). A failure is logged and never undoes the join. Players already in the game are not asked: a night rule that gives the same `once` grant reaches them. */
  onJoin?(ctx: Ctx, player: { ref: string }): Effect[];
  dayEnd?(ctx: Ctx, results: unknown): Effect[];
  /** Whether the Champion may use a power (rule 402): "change" drafts their one change (402.4), "name" names the Era (402.3).
   *  null, or a refusal. A game with no module for this hook gives the Champion neither. */
  championChange?(ctx: Ctx, champion: Actor, power: "change" | "name"): Refusal | null;
  /** Whether `giver` may give the dead player `target` (a ref) one of their hearts (rule 603.4). null, or a refusal. A game with no module
   *  for this hook has no giving of hearts. Every module's actionAllowed is asked first, with { kind: "give_heart", target }. */
  giveHeart?(ctx: Ctx, giver: Actor, target: string): Refusal | null;
  /** Whether `giver` may give `target` (a ref) the catalog item `entry` (rule 704.1). `refuse(...)` refuses; `null` allows; `undefined` says nothing (the rule is
   *  not about that item). A give needs at least one rule that answers null and none that refuses; the site then records the item as held by the receiver and the
   *  giver keeps theirs (read it back as ctx.players[i].items[entry]; ctx.turn.given lists the giver's gives today). A game with no module for this hook has no giving of
   *  items. Every module's actionAllowed is asked first, with { kind: "give_item", target, entry }. */
  giveItem?(ctx: Ctx, giver: Actor, target: string, entry: string): Refusal | null | undefined;
  /** Whether `giver` may give the creature `creature` (its id) the catalog item `entry` (rule 704.1; capability creature-items). Answered as giveItem is: `refuse(...)` refuses, `null` allows, `undefined`
   *  says nothing (the rule is not about that item); a give needs one rule that answers null and none that refuses. The site then records the item as held by the creature (ctx.creatures[i].items[entry]) and
   *  the giver loses one, and afterAction is called with { kind: "give_creature", creature, entry }. The engine checks that the creature is on the board and that the giver holds one; adjacency, temper
   *  and whether the giver is living are the rule's to ask (there is no once-a-day for gives to creatures: ctx.turn.given lists only gives to players). A game with no module for this hook has no giving to creatures. Every module's actionAllowed is asked first. */
  giveCreature?(ctx: Ctx, giver: Actor, creature: number, entry: string): Refusal | null | undefined;
  /** Whether `striker` may strike the creature `creature` (its id) (rules 601.2, 601.3; capability creature-strike). `refuse(...)` refuses, `null` allows, `undefined` says nothing (the rule is not about this creature);
   *  a strike needs one rule that answers null and none that refuses, so a game with no such rule refuses every strike (default deny). A strike costs no move and is a public History line; afterAction is then called
   *  with { kind: "strike", creature } and can return hurt(creature, n) for the struck creature (hurt is allowed after any action, for any creature on the board). The engine checks that the creature is on the board; whether the striker is living, next to it, hostile, or on its
   *  last heart is the rules' to ask. Every module's actionAllowed is asked first, with { kind: "strike", creature }. */
  strikeCreature?(ctx: Ctx, striker: Actor, creature: number): Refusal | null | undefined;
  /** Whether `user` may use up one of the catalog item `entry` (rule 704.1; capability item-use). Answered as giveItem is: `refuse(...)` refuses, `null` allows, `undefined` says nothing (the rule is not about that item);
   *  a use needs one rule that answers null and none that refuses, so a game with no such rule refuses every use (default deny); the engine adds only "You have no <item>." A use costs no move and is a public History line; afterAction
   *  is then called with { kind: "use_item", entry } and can return grant(...) for what the player gets back (a random count from ctx.rng, for instance). Read when each unit was acquired from ctx.players[i].acquired. */
  useItem?(ctx: Ctx, user: Actor, entry: string): Refusal | null | undefined;
  /** Whether `striker` may strike the player `target` (a ref) (rules 601.2, 603.1; capability player-strike). `refuse(...)` refuses, `null` allows, `undefined` says nothing (the rule is not about this player);
   *  a strike needs one rule that answers null and none that refuses, so a game with no such rule refuses every strike of a player (default deny). A strike costs no move and is a public History line; afterAction is
   *  then called with { kind: "strike_player", target } and can return hurtPlayer(target, n) for the struck player only. The engine checks that the target is another player of the game; whether either is living,
   *  how far apart they stand, whether the target is on their last heart, and whether the striker has struck today (read ctx.today.strikes) are the rules' to ask. Every module's actionAllowed is asked first,
   *  with { kind: "strike_player", target }. */
  strikePlayer?(ctx: Ctx, striker: Actor, target: string): Refusal | null | undefined;
  /** Whether `actor` may do `verb` (plain lower-case words, such as "roll") to `structure`, a structure of ctx.structures (rule 701.5; capability structure-action). `refuse(...)` refuses, `null` allows, `undefined` says nothing
   *  (the rule is not about this structure or verb); an action needs one rule that answers null and none that refuses, so a game with no such rule refuses every action on a structure (default deny). An action costs no
   *  move and is a public History line; afterAction is then called with { kind: "structure_action", structure, verb } (structure is the id) and can return points, grant or remove. The engine checks only that the
   *  structure is on the board and the verb is plain words; whether the actor is living, stands next to it, and how often they may are the rule's to ask (the tiles of a structure are structureAt / covers; read ctx.players). */
  structureAction?(ctx: Ctx, actor: Actor, structure: Structure, verb: string): Refusal | null | undefined;
  /** The verbs `structure` offers the viewer, for the page's buttons (rule 701.5; capability structure-action): a list of verbs, or undefined for none. Every rule's list is joined in rule order. Offering is not allowing: structureAction decides each verb (a disallowed one is shown disabled with its reason). */
  structureVerbs?(ctx: Ctx, structure: Structure): string[] | undefined;
  /** Whether `poster` may leave a note or a comment on the site (rule 805.1; capability notes). Answered as giveItem is: `refuse(...)` refuses, `null` allows, `undefined` says nothing; a post needs one rule that
   *  answers null and none that refuses. The text is never passed and a rule can't read posts. A game with no module for this hook has no Notes page. A post is not a turn action: actionAllowed is not asked. */
  postNote?(ctx: Ctx, poster: Actor, post: NotePost): Refusal | null | undefined;
  /** Whether `namer` may name the item `entry` (rule 704.1; capability item-names). Answered as giveItem is: `refuse(...)` refuses, `null` allows, `undefined` says nothing. The name is never passed. A holder can name an item kind once, the site checks the name and shows it with the item. A game with no module for this hook has no naming of items. */
  nameItem?(ctx: Ctx, namer: Actor, entry: string): Refusal | null | undefined;
  /** Whether `writer` may write a spell on the item `entry` (rule 704.1; capability item-spells). Answered as giveItem is. The words are never passed. The site allows one waiting spell per holder and item, and checks the name, text and effect. A game with no module for this hook has no spells. */
  writeSpell?(ctx: Ctx, writer: Actor, entry: string): Refusal | null | undefined;
  /** An action type (rule 103.5). A module has both or neither; its type id is unique in the game. */
  actionType?(): ActionType;
  /** Does the action when a passed action proposal of this module's type is applied. Only points effects. Answer refuse(...) when the
   *  details are no longer allowed (a rule changed tonight): the proposal is not applied, with that reason. */
  applyAction?(ctx: Ctx, action: ActionProposal): Effect[] | Refusal;
  /** Every night, after the night's proposals and actions are applied (rule 602, 603). `applied` = the P-numbers applied tonight (empty on a quiet night).
   *  appear, step, move (a player's piece), bite, rest and rise effects, applied in order. */
  night?(ctx: Ctx, info: { applied: number[] }): Effect[];
  /** Where a creature or structure that was just built goes (rule 701.5): a tile (a structure's lowest x and y), null (it is not placed) or undefined (no say). The lowest rule number that answers wins;
   *  when none does the engine places it at random on an unoccupied charted tile. Asked once, the night it is built. */
  placement?(ctx: Ctx, entry: CatalogEntry): Tile | null | undefined;
  /** The panels of the site this signed-in player sees now (capability site-panels; rule 702.1): a list of {panel: "inventory-bar", entry: <a feature entry id>} (the Inventory Bar: a sideways row below the board of the items the player holds, which they can reorder and use or give from; the site asks the give and use rules before offering a target) or {panel: "day-info-card", entry: <a feature entry id of the catalog>, emoji: string (1 to 8 characters), era: number | null,
   *  day: number | null, rules?: number[] (up to 20 rule numbers, shown as rule pills)}, or undefined to say nothing. `info.moonRules` lists the rules that make the day's moon a condition ({rule, active}, from their moonCondition
   *  hooks). Answered fresh on every request, never stored. A panel the site can't draw, an entry that is not a feature, or bad data is logged and left out; a handler that throws leaves its panels out and breaks nothing.
   *  One panel of a kind is shown: the lowest rule number's. */
  sitePanels?(ctx: Ctx, viewer: Actor, info: { moonRules: ReadonlyArray<{ rule: number; active: boolean }> }): ReadonlyArray<{ panel: "inventory-bar"; entry: string } | { panel: "day-info-card"; entry: string; emoji: string; era: number | null; day: number | null; rules?: number[] }> | undefined;
  /** Whether this rule makes the day's moon a condition and that condition holds today (capability site-panels; rule 702.1): true holds, false uses the moon but not today, undefined does not use the moon at all. Lets a rule
   *  that shows "the rules active because of the moon" find them (sitePanels is given the list as info.moonRules). */
  moonCondition?(ctx: Ctx): boolean | undefined;
  /** The id of the catalog entry whose drawing the board shows for this creature, or undefined for its own entry's (rule 701.1). The lowest rule number that answers wins. */
  creatureDrawing?(ctx: Ctx, creature: Creature): string | undefined;
  /** May this creature bite this player (rule 602.5)? null, or a refusal naming the rule. Asked through ctx.mayBite. */
  biteAllowed?(ctx: Ctx, creature: Creature, player: Player): Refusal | null;
  /** May this creature step onto this tile at night (rule 526.1)? null, or a refusal naming the rule. Asked by the night's board for every creature step (a refused step is skipped and logged, the creature stays where it was) and through ctx.mayStep. A stepAllowed handler must not call it. */
  stepAllowed?(ctx: Ctx, creature: Creature, to: { x: number; y: number; z: number }): Refusal | null;
  /** Once after the night's board, only when someone died; ctx is the board after the bites (rule 404). A game_over effect or null. At most one module. */
  ending?(ctx: Ctx, info: { died: string[] }): Effect | null;
  /** Once each night as it closes, after the night decides the Era and after everything else the night does; never once the game is over (rule 404; capability game-end). `won`: the Era tonight decided, or null;
   *  `champion`: the Champion recorded when the night began, before tonight's decision (null while nobody has won an Era); `eras`: every ended Era, oldest first, tonight's included.
   *  Returns nothing or a list of at most one endGame effect; the lowest rule number that returns one ends the game. */
  nightEnd?(ctx: Ctx, info: {
    won: { era: number; name: string | null; winner: string; reason: string } | null;
    champion: string | null;
    eras: ReadonlyArray<{ era: number; name: string | null; champion: string; day: number }>;
  }): Effect[] | null | undefined;
};
export type RuleModule = { rule: number } & Hooks;

export function defineRule<T extends RuleModule>(mod: T): Readonly<T>;
export function refuse(error: string, status?: 400 | 403 | 409 | 500): Refusal;
export const effects: {
  /** Several rules may chart the same NEW tile in one action: the later rule (higher rule number) decides it: a chart with an entry replaces the earlier pick whole (entry and hills), one with only hills replaces the hills and keeps the entry, a bare chart decides nothing. A tile charted before the action is never charted again. */
  chart(tiles: Array<{ x: number; y: number; z?: number; entry?: string; hills?: number }>): Effect;
  points(player: string, delta: number, reason: string): Effect;
  log(template: string, args?: Record<string, unknown>): Effect;
  /** dayEnd only: this player wins the Era (rule 402): the Era ends, points reset, they are the Champion. */
  champion(player: string, reason: string): Effect;
  appear(entry: string, tile: { x: number; y: number; z?: number }): Effect;
  /** night only: put a structure entry on the board; `tile` is the lowest x and y of its footprint (rule 701.5). */
  place(entry: string, tile: { x: number; y: number; z?: number }, opts?: { under?: true; variant?: number }): Effect;
  /** afterAction or night: take a structure off the board (rule 701.5). `target` is {structure: id}, an id from ctx.structures. Refused when it is not on the board. */
  remove(target: { structure: number }): Effect;
  /** afterAction, onJoin or night: give `player` `count` (default 1) of the item entry (rule 704.1). `opts.once` names a grant that reaches each player at most once ever (capability item-grants). */
  grant(player: string, entry: string, count?: number, opts?: { once?: string }): Effect;
  /** night only: pass one `entry` item from the player `from` (who holds it) to the different player `to`, without a give action (rule 704.1; capability item-pass). */
  moveItem(entry: string, from: string, to: string): Effect;
  /** night only: take up to `count` (1 to 20, default 1) of the item `entry` from the player, the oldest units first, never below what they hold (rule 704.1; capability item-use). Taking what they do not hold changes nothing and writes nothing. */
  take(player: string, entry: string, count?: number): Effect;
  /** night only: cast the written spell `spell` (an id from ctx.spells.written) on `target`, never its writer, or on no one (null) (rule 704.1; capability item-spells). */
  castSpell(spell: number, target?: string | null): Effect;
  /** afterAction or night: show the player a card, the catalog entry `entry` with the words `text`, privately (rule 701.1; capability private-card). */
  showCard(player: string, entry: string, text: string): Effect;
  /** night only, at most once a night: have Gremlin write the next day's newsletter under the catalog entry `entry`'s name (rule 106.1; capability newsletter). */
  newsletter(entry: string): Effect;
  /** afterAction after a give_creature only, for the creature given the item: the creature eats one of the item `entry` it holds (rule 704.1; capability creature-items). Refused when it holds none, counting a give in the same action. */
  eat(creature: number, entry: string): Effect;
  /** afterAction after ANY action, for any creature on the board: the creature loses `hearts` hearts (1 to 99), never below 0; at 0 it dies and leaves the board (rules 601.3, 603.2). A creature with no hearts loses none (601.2). */
  hurt(creature: number, hearts: number): Effect;
  hurtPlayer(player: string, hearts?: number): Effect;
  step(creature: number, to: { x: number; y: number; z?: number }): Effect;
  /** night only: move this living player's (or Ghost's) piece to a charted, unoccupied tile (rule 504.2's guards). A refused move is skipped and logged; it does not chart. */
  move(player: string, to: { x: number; y: number; z?: number }, reason?: string): Effect;
  bite(target: { player: string } | { creature: number }, hearts: number): Effect;
  rest(creature: number): Effect;
  rise(player: string): Effect;
  gameOver(ending: "paradox" | "last_standing" | "everyone_dead", player: string | null, reason: string): Effect;
  /** nightEnd only: the game ends tonight with the ending named `name` (1 to 40 characters, not a built-in ending), won by `player` (a player ref) or by nobody (null), because of `reason`
   *  (rule 404; capability game-end). The game is marked over with that ending, the night's day and the winner, and play stops (404.1). */
  endGame(name: string, player: string | null, reason: string): Effect;
};
/** The fixed menu a written spell's effect is picked from (rule 704.1; capability item-spells). */
export const SPELL_EFFECTS: ReadonlyArray<{ readonly id: "points_up" | "heal" | "extra_step" | "bite_safe" | "points_down" | "fewer_step" | "no_give"; readonly label: string; readonly kind: "good" | "unpleasant" }>;
export const HOOKS: Readonly<Record<string, { mode: "veto" | "sequence" | "decide"; wired: boolean }>>;
export const ACTION_KINDS: readonly string[];
export function chartOffsets(radius: number): number[][];
export function chartedAround(x: number, y: number, radius: number): number[][];
export function withinSteps(x: number, y: number, tx: number, ty: number, distance: number, diagonal?: boolean): boolean;
export function tileLabel(x: number, y: number, z?: number): string;
export function validCoord(x: number, y: number, z?: number): boolean;
export const DIAGONAL_MOVES: boolean;
export const SHARED_TILES: boolean;
export const ENGINE_VERSION: number;
/**
 * The entry a rule means when it names one by the commission that made it, "the Flower (W4)" (rule 703.4): the entry of `kind` that `ticket` made, or undefined while it is
 * not built (the rule then has nothing to act on). `name` is only used when that commission made more than one entry of the kind.
 */
export function entryMadeBy(catalog: readonly CatalogEntry[] | null | undefined, ticket: string, kind: string, name?: string): CatalogEntry | undefined;
export function attr(entry: { attrs?: Record<string, unknown> } | null | undefined, key: string): unknown;
/** The structure whose footprint holds the tile (x, y, z), or undefined (rule 701.5). */
export function structureAt(ctx: { structures: readonly Structure[] }, x: number, y: number, z?: number): Structure | undefined;
