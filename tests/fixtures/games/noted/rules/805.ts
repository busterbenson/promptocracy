// Rule 805, Notes: any player of the game can leave a note or a comment (805.1). The site stores and shows the posts; this module only answers the postNote hook, which is what turns the Notes page on.
// It answers null for every poster: players who joined are all "players" (102.1), the dead and Ghosts included, as in a ticket's discussion (804.1).
// Like Rickshaw's rule 207 it allows a post only while the feature its commission made is in the catalog (703.4), so these tests fail if the site asks the hook
// with a context that has no catalog (the 2026-12-02 bug: every Rickshaw player was refused "can't post" for that reason).
import { defineRule, entryMadeBy } from "promptocracy/engine";

export default defineRule({
  rule: 805,
  /** @rule 805.1 */
  postNote: (ctx: { catalog: any[] }) => (entryMadeBy(ctx.catalog, "W12", "structure") ? null : undefined),
});
