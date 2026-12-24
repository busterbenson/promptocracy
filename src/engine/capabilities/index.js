// The capability registry. A CAPABILITY is a power the engine gives rules (a hook, an effect, a ctx field, some storage) kept in ONE file here, with a descriptor:
//   name       short id
//   sentence   one plain-English line: what rules can now do. It is read by Gremlin's rule check, the moderator's APPLY.md and BUILD.md (tests/capabilities.mjs fails when it is missing from any),
//              so a capability cannot ship without the drafters learning about it.
//   storage    {migration, table} or null: where its state lives (the host reads and writes it)
//   hooks      {name: {mode, wired, optional?}}: hooks it adds (src/engine/hooks.js merges them into HOOKS)
//   effects    {type: {validate(e), make(...), night: true | afterAction: true}}: effects it adds, validated and constructed by hooks.js
//   ctxData(o) plain ctx fields it adds; catalogEntry(e) fields on each ctx.catalog entry; creature(c) fields on each ctx.creatures entry; player(p) fields on each ctx.players entry; ctxFns(o, ctx, h) functions on ctx
//   methods(h) the callable engine methods for its hooks (assembleRules)
// Adding the next capability: docs/capabilities.md. Existing ones (tile entries, give-heart, items) are not moved here yet.
import structures from "./structures.js";
import owner from "./owner.js";
import creatureArt from "./creature-art.js";
import biteGuard from "./bite-guard.js";
import placement from "./placement.js";
import departures from "./departures.js";
import creatureItems from "./creature-items.js";
import creatureStrike from "./creature-strike.js";
import itemUse from "./item-use.js";
import playerStrike from "./player-strike.js";
import structureAction from "./structure-action.js";
import itemGrants from "./item-grants.js";
import notes from "./notes.js";
import heal from "./heal.js";
import today from "./today.js";
import firstFinder from "./first-finder.js";
import itemNames from "./item-names.js";
import itemSpells from "./item-spells.js";
import itemPass from "./item-pass.js";
import eraEnded from "./era-ended.js";
import privateCard from "./private-card.js";
import visits from "./visits.js";
import newsletter from "./newsletter.js";
import avatarMarks from "./avatar-marks.js";
import sitePanels from "./site-panels.js";
import era from "./era.js";
import tileHills from "./tile-hills.js";
import stepGuard from "./step-guard.js";
import joinDay from "./join-day.js";
import retile from "./retile.js";
import gameEnd from "./game-end.js";


export const CAPABILITIES = Object.freeze([placement, structures, creatureArt, owner, biteGuard, departures, creatureItems, creatureStrike, playerStrike, structureAction, itemUse, itemGrants, notes, heal, today, eraEnded, firstFinder, itemNames, itemSpells, itemPass, privateCard, visits, newsletter, joinDay, tileHills, stepGuard, sitePanels, era, avatarMarks, retile, gameEnd]);

/** @rule 101 */
const merge = (pick) => Object.assign({}, ...CAPABILITIES.map(pick));
/** The hooks the capabilities add, {name: {mode, wired, optional?}}. @rule 101 */
export const capabilityHooks = () => merge((c) => c.hooks ?? {});
/** The effects the capabilities add, {type: {validate, make, night}}. @rule 101 */
export const capabilityEffects = () => merge((c) => c.effects ?? {});
/** The plain-English sentences, one per capability, in registry order. @rule 101 */
export const capabilitySentences = () => CAPABILITIES.map((c) => c.sentence);
