// Is a rule's draft a whole thing? A draft that stops mid-sentence is never locked in (rule 103.1: the change is exact; rule 801.2: the
// commission's rule is voted as drafted). W8's draft was cut to 200 characters and its players voted on "...shown as a badge on".
// Pure functions, no I/O.

// Trailing noise that is not the sentence: a [setting: key] tag, and a parenthetical after the full stop, like "(rule 402.1)" or "(the Flower)".
const TAGS = /(?:\s*\[setting:[^\]]*\])+\s*$/i;
const CITE = /\s*\([^()]*\)\s*$/;

/** The last 40 characters of a draft, for a reason that names where it stops. */
const tailOf = (text) => { const t = String(text).replace(/\s+/g, " ").trim(); return t.length > 40 ? `...${t.slice(-40)}` : t; };

/**
 * Whether `text` is a whole sentence: it ends in terminal punctuation (after any trailing [setting:] tag or citation, and any closing quote
 * or bracket), and has no unclosed parenthesis or double quote. @rule 103.1, 801.2
 */
export function draftComplete(text) {
  let t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return false;
  const opens = (t.match(/\(/g) || []).length, closes = (t.match(/\)/g) || []).length;
  if (opens !== closes) return false;
  if (((t.match(/"/g) || []).length + (t.match(/“/g) || []).length + (t.match(/”/g) || []).length) % 2 !== 0) return false;
  t = t.replace(TAGS, "");
  const whole = t.replace(CITE, "");
  // a citation may sit before the full stop "(402.1)." or after it ". (402.1)"; closing quotes may follow the stop
  return /[.!?]["'”’)\]]*$/.test(t) || /[.!?]["'”’)\]]*$/.test(whole);
}

/** The refusal sentence for a draft that is not whole, or null. Names the field's end so the player and Gremlin know what was cut. @rule 103.1, 801.2 */
export const incompleteReason = (text) =>
  draftComplete(text) ? null : `The rule's draft stops mid-sentence ("${tailOf(text)}"). Ask Gremlin to finish it.`;

// The kinds whose after_text is new rule wording (the same three the rule check judges).
const WRITTEN_KINDS = ["amend", "addclause", "add"];

/**
 * The refusal for a general proposal whose NEW text stops mid-sentence, or null. Every paragraph this change wrote is judged (a whole-rule amendment
 * can leave an early clause cut while the last one is whole): text it left as it was (an old clause with no full stop) is never held against it, and
 * a repeal or a mark change (bracketed text) has no sentence. @rule 103.1
 */
export function newTextProblem(row) {
  if (!WRITTEN_KINDS.includes(row?.kind)) return null;   // an action's lines ("To: Bo") and a move are not sentences the player voted as written
  const was = new Set(String(row?.before_text ?? "").split(/\n\s*\n/).map((p) => p.trim()));
  for (const para of String(row?.after_text ?? "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (/^\[.*\]$/.test(para) || was.has(para)) continue;
    // a clause carries its own number in front ("205.1 text"); the number is not part of the sentence
    const why = incompleteReason(para.replace(/^\d{3}(?:\.\d{1,3})?\s+/, ""));
    if (why) return why;
  }
  return null;
}
