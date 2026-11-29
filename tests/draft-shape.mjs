// A rule's draft is never cut silently and never locked in mid-sentence (rules 103.1, 801.2): W8's draft stopped at "shown as a badge on"
// because the draft was cut to 200 characters, and the players voted on the stump. Pure functions, no Worker.
// Run: npm test.
import { draftComplete, incompleteReason, newTextProblem } from "../src/lib/draft-shape.js";
import { readMakeItem } from "../src/lib/gremlin.js";
import { confirmProblem, readMakes, LIMITS } from "../src/lib/tickets.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

const W8 = "A creature that carries a lantern lights the tile it stands on for everyone, and the number of lanterns a player has lit this day is shown as a badge on";
const LONG = `${"A creature that carries a lantern lights the tile it stands on for everyone, and every player sees the glow. ".repeat(3)}The count of lit tiles is shown as a badge on the player's card.`;

console.log("draftComplete");
check("W8's stump is not complete", draftComplete(W8) === false);
check("a whole sentence is", draftComplete("A lantern lights its tile.") === true);
check("a question or an exclamation counts", draftComplete("Who holds the lantern?") === true && draftComplete("Light it!") === true);
check("a trailing citation after the full stop is fine", draftComplete("A lantern lights its tile. (rule 402.1)") === true && draftComplete("A lantern lights its tile (402.1).") === true);
check("a trailing note in parentheses after the full stop is fine", draftComplete("A hostile creature eats it. (the Flower)") === true);
check("a trailing [setting: key] tag is fine", draftComplete("A player moves 2 tiles a day. [setting: moves_per_day]") === true);
check("a closing quote after the full stop is fine", draftComplete('The badge reads "lit."') === true);
check("an unclosed parenthesis or quote is incomplete", draftComplete("A lantern lights its tile (for everyone.") === false && draftComplete('The badge reads "lit.') === false);
check("empty text is incomplete", draftComplete("") === false && draftComplete("   ") === false);
check("a long draft that is whole passes (no length cut anywhere)", LONG.length > 300 && draftComplete(LONG) === true);
check("the reason names the end of the draft", /stops mid-sentence/.test(incompleteReason(W8)) && /shown as a badge on/.test(incompleteReason(W8)) && incompleteReason("A whole one.") === null);

console.log("readMakeItem: the cut");
const r1 = readMakeItem({ kind: "rule", num: "", draft: LONG }, 0);
check("a normal long draft (over 200 characters) is kept whole", r1.item?.draft === LONG, JSON.stringify(r1).slice(0, 120));
const huge = "A lantern lights its tile. ".repeat(40);
const r2 = readMakeItem({ kind: "rule", num: "", draft: huge }, 0);
check("a draft over the limit is refused with a reason Gremlin can act on, never cut", !r2.item && new RegExp(`at most ${LIMITS.ruleDraft}`).test(r2.reason) && /shorten/i.test(r2.reason), r2.reason);
check("a draft exactly at the limit passes", !!readMakeItem({ kind: "rule", num: "", draft: "x".repeat(LIMITS.ruleDraft) }, 0).item);

console.log("hand edit: the same limit");
const e = readMakes([{ kind: "rule", draft: LONG }], {});
check("a hand edit keeps a long draft", !("error" in e), J(e));
check("a hand edit over the limit is refused, not cut", /at most 600/.test(readMakes([{ kind: "rule", draft: huge }], {}).error || ""));
function J(x) { return JSON.stringify(x); }

console.log("lock-in, ticket conversation");
const t = (draft) => ({ title: "Lantern", brief: "A lantern.", drafted: 1, makes: [{ kind: "entry", name: "Lantern", catalogKind: "item" }, { kind: "rule", num: null, draft }] });
const p1 = confirmProblem(t(W8), { built: [], pending: [] });
check("a commission whose rule draft stops mid-sentence is refused", /stops mid-sentence/.test(p1?.error || ""), J(p1));
check("a refused draft says which one and how to fix it", /Ask Gremlin to finish it/.test(p1?.error || ""));
check("a whole long draft locks in", confirmProblem(t(LONG), { built: [], pending: [] }) === null);

console.log("lock-in, general conversation");
const row = (after, before = "") => ({ kind: "add", draft_head: "Add rule 205", before_text: before, after_text: after, rule_check: null });
check("a general draft whose new text stops mid-sentence is refused", /stops mid-sentence/.test(newTextProblem(row(`205.1 ${W8}`)) || ""));
check("a general draft with whole text is not refused", newTextProblem(row("205.1 A lantern lights its tile.")) === null);
check("text this change did not touch is never judged (an old clause with no full stop)", newTextProblem({ kind: "amend", before_text: "402.1 Points\n\n402.2 Old clause without a stop", after_text: "402.1 Points\n\n402.2 Old clause without a stop", rule_check: null }) === null);
check("a whole-rule amendment is judged paragraph by paragraph: an early clause cut short fails even when the last clause is whole and unchanged", /stops mid-sentence/.test(newTextProblem({ kind: "amend", before_text: "601.1 Each player starts with 5 points.\n\n601.2 Old clause.", after_text: "601.1 Each player starts with\n\n601.2 Old clause." }) || "") && newTextProblem({ kind: "amend", before_text: "601.1 A.\n\n601.2 B.", after_text: "601.1 Each player starts with 5 points.\n\n601.2 B." }) === null);
check("an action's lines are not a sentence", newTextProblem({ kind: "action", before_text: "", after_text: "To: Bo\nPoints: 5" }) === null);
check("a repeal or a mark change has no sentence to judge", newTextProblem({ kind: "repeal", before_text: "x", after_text: "[Repealed]", rule_check: null }) === null && newTextProblem({ kind: "mark", before_text: "[majority]", after_text: "[unanimous]", rule_check: null }) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
