// Rule 805, Notes: any player of the game can leave a note or a comment (805.1). The site stores and shows the posts; this module only answers the postNote hook, which is what turns the Notes page on.
// It answers null for every poster: players who joined are all "players" (102.1), the dead and Ghosts included, as in a ticket's discussion (804.1).
import { defineRule } from "promptocracy/engine";

export default defineRule({
  rule: 805,
  /** @rule 805.1 */
  postNote: () => null,
});
