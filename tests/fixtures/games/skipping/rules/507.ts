// Rule 507, Tripwire (a fixture rule for the night's isolation, not part of any game): its night code always throws. The night skips it, says so in History and
// runs every other rule (rule 107.6); before that, one such rule held the whole board and the night ended with no board at all (Rickshaw night 8).
import { defineRule } from "promptocracy/engine";

export default defineRule({
  rule: 507,
  /** @rule 507.1 */
  night() {
    throw new Error("the tripwire snapped");
  },
});
