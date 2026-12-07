// Rule 712, Even-day moon (a TEST FIXTURE for the platform capability `site-panels`): a rule that makes the moon a condition and says whether the condition holds today (here, a stand-in moon that is full on even days).
import { defineRule } from "promptocracy/engine";

export default defineRule({
  rule: 712,
  /** @rule 712.1 */
  moonCondition: (ctx) => (ctx.day ?? 0) % 2 === 0,
});
