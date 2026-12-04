// The one-click unsubscribe link in every game email (RFC 8058), /<slug>/unsubscribe?t=<token>. No sign-in: the signed token (src/lib/unsubscribe.ts) is the proof.
//  GET   shows "Stop game emails for <game>?" and one button, and changes nothing (mail scanners and link previews GET links).
//  POST  turns the game emails of that one player off (players.emails_off_at) and says how to turn them back on. It is also what a mail client sends for the List-Unsubscribe-Post
//        header: a form post with no cookie and no Origin, so there is no Origin check here; the token is the only thing it needs, and the only thing it can do is switch emails off.
// Idempotent: a second POST keeps the first time. A token that is missing, altered or made for another game is a 400 that says so and names nobody.
import { page } from "../lib/pages";
import { playerOfUnsubToken } from "../lib/unsubscribe";
import { Ctx, esc, nowIso } from "../lib/util";

const bad = (game: { name: string }) => page(game.name, `<h1>${esc(game.name)}</h1><div class="now">This unsubscribe link is not valid.</div>`, 400);

async function playerOf({ env, request, data }: Ctx): Promise<string | null> {
  return playerOfUnsubToken(env, data.game!.id, new URL(request.url).searchParams.get("t") || "");
}

/** @rule 102.4 */
export const get = async (ctx: Ctx) => {
  const game = ctx.data.game!;
  if (!(await playerOf(ctx))) return bad(game);
  const t = new URL(ctx.request.url).searchParams.get("t")!;
  return page(
    game.name,
    `<h1>${esc(game.name)}</h1><div class="now">Stop game emails for ${esc(game.name)}?</div>
<form method="POST" action="/${esc(game.slug)}/unsubscribe?t=${encodeURIComponent(t)}" class="stack" style="margin-top:16px">
  <button class="primary" type="submit">Stop game emails</button>
</form>`,
  );
};

/** @rule 102.4 */
export const post = async (ctx: Ctx) => {
  const { env } = ctx, game = ctx.data.game!;
  const playerId = await playerOf(ctx);
  if (!playerId) return bad(game);
  await env.DB.prepare("UPDATE players SET emails_off_at = COALESCE(emails_off_at, ?) WHERE id = ? AND game_id = ?").bind(nowIso(), playerId, game.id).run();
  return page(
    game.name,
    `<h1>${esc(game.name)}</h1><div class="now">Game emails are off for ${esc(game.name)}. Turn them back on in Your Stuff on the board.</div>
<p><a href="/${esc(game.slug)}/">See the board</a></p>`,
  );
};
