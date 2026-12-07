// GET /<slug>/api/panels: the panels of the site the signed-in player sees now (rule 702.1; capability `site-panels`; Rickshaw's The Day Info Card, 405.1).
//   {panels: [{panel, rule, entry: {id, name, art}, ...data}]}
// `panel` is a kind the site draws ("day-info-card"), `rule` the number of the rule that turned it on, `entry` the feature of the catalog it is (its name and the address of its default drawing, or null).
// The game's rules are asked on every request and nothing is stored: a panel is there while a rule says so. A visitor and a signed-in non-player get an empty list, as does a game whose rules have no
// sitePanels hook. Never an error for a rule's fault: a rule that throws or gives a panel the site can't draw is logged and left out (sitePanelsOf).
import { boardContext, bundleFor, hasSitePanels, sitePanelsOf } from "../engine/host";
import { HASH } from "../lib/art.js";
import { getPlayer } from "../lib/auth";
import { Ctx, json } from "../lib/util";

/** The address of an entry's default drawing (the picked default, else the first saved), or null. @rule 702.1 */
const artOf = (slug: string, e: any): string | null => {
  const saved: any[] = e?.art?.saved ?? [];
  const key = saved.some((d) => d.key === e?.art?.default) ? e.art.default : saved[0]?.key;
  return typeof key === "string" && HASH.test(key) ? `/${slug}/art/${key}` : null;
};

/** @rule 702.1 */
export const get = async (ctx: Ctx) => {
  const { env, request } = ctx;
  const game = ctx.data.game!;
  const player = await getPlayer(env, request, game);
  if (!player || !hasSitePanels(game)) return json({ panels: [] });
  const bctx = await boardContext(env, game);
  const entries = new Map(((bundleFor(game).bundle as any).catalog ?? []).map((e: any) => [e.id, e]));
  const panels = sitePanelsOf(game, bctx, { ref: player.id }).map((p: any) => {
    const e: any = entries.get(p.entry);
    return { ...p, entry: { id: p.entry, name: e?.name ?? p.entry, art: artOf(game.slug, e) } };
  });
  return json({ panels });
};
