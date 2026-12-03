// A passed proposal that the night did not apply and an operator landed afterwards (Buster, 2026-12-03: "whenever follow-ups happen on a night, let's make sure the items in
// the history tab reflect the most accurate state of how things turned out"). Night 9's P51 and P54 came back not_applied; the operator then committed each to the game's
// rules (rule 111, tag day-9.1; rule 618, tag day-9.2) with `[interpreted: P51]`. The moderator route `landed` (src/routes/api-moderator.ts) moves such a proposal to
// `enacted` and writes one `proposal_landed` event whose args carry where and how it landed; History reads that event back (src/routes/api-history.ts, src/lib/history.js).
// Pure: no D1 here.

export const LANDED_MAX = 10;
export const NOTE_MAX = 400;
/** A rule number: the whole rule, three digits ("111"), not a clause. */
export const RULE_RE = /^[1-9]\d{2}$/;
/** A tag of the game's repo ("day-9.1"): letters, digits, dot, dash, underscore, up to 40 characters. */
export const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

/** What is wrong with the landing's own fields (not with any proposal), or null. @rule 107.2 */
export function landedProblem({ rule, tag, note }) {
  if (typeof rule !== "string" && typeof rule !== "number") return "Send rule: the number of the rule it landed as (like 111).";
  if (!RULE_RE.test(String(rule))) return "rule is a whole rule number (like 111), not a clause.";
  if (typeof tag !== "string" || !TAG_RE.test(tag)) return "Send tag: the game repo's tag it landed in (like day-9.1).";
  if (typeof note !== "string" || !note.trim()) return "Send note: one sentence on how it was interpreted.";
  if (note.trim().length > NOTE_MAX) return `The note is at most ${NOTE_MAX} characters.`;
  return null;
}

/** The note as stored: one line, no trailing full stop (the sentence adds its own). */
export const cleanNote = (note) => String(note ?? "").trim().replace(/\s+/g, " ").replace(/[.\s]+$/, "");

/** The History line for the follow-up, written once per proposal. @rule 107.2 */
export function landedLine({ number, ballotDay, rule, tag, note, kind }) {
  const where = kind === "add" || kind === "move" ? `as rule ${rule}` : `in rule ${rule}`;
  return `P${number} passed on day ${ballotDay} but was not applied that night. It landed ${where} on ${tag} after the night, interpreted: ${cleanNote(note)}.`;
}

/** The `landed` object History reads, from a `proposal_landed` event's args (a JSON string or an object), or null. */
export function landedFromArgs(args) {
  let a = args;
  if (typeof a === "string") { try { a = JSON.parse(a); } catch { return null; } }
  if (!a || typeof a !== "object" || !Number.isInteger(a.proposal)) return null;
  return { proposal: a.proposal, rule: String(a.rule ?? ""), tag: String(a.tag ?? ""), note: String(a.note ?? "") };
}

/**
 * The rule numbers a change to an existing rule may have landed in: the rule its target names, or, when that rule was moved (the rules now hold the stub
 * "[Moved to 410]" under the old number), the number it moved to. `book` is the parsed rules (parseBook).
 */
export function mayLandIn(book, target) {
  const rule = String(target).split(".")[0];
  const moved = /^\[Moved to (\d{3})\]$/.exec(String(book?.byNum?.[rule]?.title ?? ""));
  return moved ? [rule, moved[1]] : [rule];
}
