// The one-click unsubscribe link in every game email (RFC 8058): /<slug>/unsubscribe?t=<token>. The token is `<player id>.<signature>`, the signature an HMAC-SHA256 over the
// game id and the player id with the Worker secret UNSUBSCRIBE_SECRET, so it names no email address, cannot be made without the secret, and does not work on another game.
// It works without signing in and never expires (an old email's link must still work). Sign-in links are not these: they are transactional and always sent.
import { Env } from "./util";

const DEV_SECRET = "promptocracy-dev-unsubscribe-secret";   // DEV_MODE only: a local run needs no secret set

const secretOf = (env: Env): string | null => env.UNSUBSCRIBE_SECRET || (env.DEV_MODE === "1" ? DEV_SECRET : null);

async function key(env: Env, usage: "sign" | "verify"): Promise<CryptoKey | null> {
  const s = secretOf(env);
  return s ? crypto.subtle.importKey("raw", new TextEncoder().encode(s), { name: "HMAC", hash: "SHA-256" }, false, [usage]) : null;
}
const message = (gameId: string, playerId: string) => new TextEncoder().encode(`unsubscribe\n${gameId}\n${playerId}`);
const toHex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string) => (/^[0-9a-f]{64}$/.test(h) ? Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)) : null);

/** The token for one player of one game, or null when the Worker has no secret to sign with. @rule 102.4 */
export async function unsubToken(env: Env, gameId: string, playerId: string): Promise<string | null> {
  const k = await key(env, "sign");
  return k ? `${playerId}.${toHex(await crypto.subtle.sign("HMAC", k, message(gameId, playerId)))}` : null;
}

/** The player id a token is good for in this game, or null for a token that is missing, altered, or made for another game. @rule 102.4 */
export async function playerOfUnsubToken(env: Env, gameId: string, token: string): Promise<string | null> {
  const k = await key(env, "verify");
  const i = token.lastIndexOf(".");
  if (!k || i < 1) return null;
  const playerId = token.slice(0, i), sig = fromHex(token.slice(i + 1));
  if (!sig) return null;
  return (await crypto.subtle.verify("HMAC", k, sig, message(gameId, playerId))) ? playerId : null;
}

/** The link and the two headers a game email carries, or null when there is no secret (the email then goes without them). @rule 102.4 */
export async function unsubscribeFor(env: Env, game: { id: string; slug: string }, playerId: string, base: string): Promise<{ url: string; headers: Record<string, string> } | null> {
  if (!base) return null;   // a relative link is no List-Unsubscribe (RFC 8058): no SITE_URL, no link
  const t = await unsubToken(env, game.id, playerId);
  if (!t) { console.warn("UNSUBSCRIBE_SECRET is not set: game emails are going out without an unsubscribe link"); return null; }
  const url = `${base}/${game.slug}/unsubscribe?t=${t}`;
  return { url, headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}
