// GET /<slug>/api/rule-history: every rule's changes, newest first, the document `rules-history.json` of the game's repo as it stood at the
// deployed day tag (generated from RULES.md's git log by scripts/rule-history.mjs, checked by the bundler; src/lib/rule-history.js has the shape).
// It rides in the bundle with the rules, so the history you read is the history of the text you are reading. PUBLIC, like the rulebook.
// A game with no bundle (the starter pack, a test's stub) has none: `{rules: {}}`, and every rule reads "unchanged since Day 0".
import { bundleFor } from "../engine/host";
import { Ctx, json } from "../lib/util";

/** @rule 101 */
export const get = async ({ data }: Ctx) => {
  const { bundle } = bundleFor(data.game!);
  const h = bundle.ruleHistory;
  return json({ version: 1, commits: h?.commits ?? 0, rules: h?.rules ?? {} }, 200, { "cache-control": "public, max-age=60" });
};
