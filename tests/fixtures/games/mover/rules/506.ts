// Rule 506, Footprints (a fixture rule for the night's context, not part of any game): at night, each player who left a tile by their own move that day (ctx.leftToday, W14: the night is
// given the day's departures) is moved 1 step north, living or a Ghost. It shows that a night rule can read what happened in the day that just ended.
import { defineRule, effects } from "promptocracy/engine";

export default defineRule({
  rule: 506,
  /** @rule 506.1 */
  night(ctx) {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const t of ctx.leftToday) {
      if (seen.has(t.player)) continue;
      seen.add(t.player);
      const p = ctx.players.find((q) => q.ref === t.player);
      if (p) out.push(effects.move(p.ref, { x: p.x, y: p.y + 1, z: p.z }, "Footprints"));
    }
    return out;
  },
});
