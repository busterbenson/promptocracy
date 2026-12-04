// The newsletter, the Worker half (rule 106.1; capability `newsletter`): after a night has opened a day, the one issue that day is owed (a `newsletters` row written by the night's own batch) is written here, once
// per cron tick until it is, at most NEWSLETTER_TRIES times. It runs OUTSIDE the night's steps and in its own try/catch (src/lib/day.ts tickGame): the day opens whether or not Gremlin can write it.
// The call goes through the same agent plumbing as his chat (src/lib/agent.ts): the key, the timeout, the per-game monthly budget and the agent_calls log (agent `gremlin`, purpose `newsletter`).
import { callModel, logCall, monthSpend } from "./agent";
import { historyDays } from "./history-day";
import { CANARY, MODEL, personaText, repeatsPrompt } from "./gremlin.js";
import { NEWSLETTER_OUTPUT_TOKENS, NEWSLETTER_PAST_ISSUES, NEWSLETTER_TIMEOUT_MS, NEWSLETTER_TRIES, cleanIssue, newsletterPrompt } from "./newsletter.js";
import { Env, nowIso } from "./util";
import { timeZoneOf } from "./day";

/** The public inputs of the issue for day n: the counted ballot of day n - 1, that night's History lines, and the last written issues. Nothing private is read. @rule 104.4, 106.1 */
export async function newsletterInputs(env: Env, game: any, n: number) {
  const recap = (await historyDays(env, game, [n - 1], null))[0]?.items ?? [];
  const events = ((await env.DB.prepare("SELECT text FROM events WHERE game_id = ? AND day = ? AND phase = 'night' ORDER BY COALESCE(night_seq, 0) DESC, id DESC LIMIT 40").bind(game.id, n - 1).all()).results as any[]).map((r) => String(r.text)).reverse();   // the night's LAST 40 lines, in order: the deaths and risings come after the steps
  const past = ((await env.DB.prepare("SELECT day, text FROM newsletters WHERE game_id = ? AND status = 'written' AND day < ? ORDER BY day DESC LIMIT ?").bind(game.id, n, NEWSLETTER_PAST_ISSUES).all()).results as any[]).map((r) => ({ day: r.day as number, text: String(r.text) }));
  return { recap, events, past };
}

/** How long a tick holds the try it is making: longer than the call's own timeout and its writes, short enough that a tick killed mid-call frees the issue for the next one. @rule 106.1 */
export const NEWSLETTER_LEASE_MS = 2 * 60_000;

/**
 * Writes the issue day n owes, if it owes one. Returns what happened ("none" when nothing is owed or another tick holds it). Never throws. No key or no budget marks the day `skipped` (no retries). Otherwise
 * the try is LEASED first: `attempts + 1` with a claim id and a time, only when no tick holds a lease that has not run out, so two overlapping ticks make one call; only the holder may store its result or its
 * failure, and a tick killed after the claim frees the issue when the lease runs out. A failed call, a refusal, an empty answer or one that repeats the prompt leaves the row `owed` for the next tick, and the
 * third failed try marks it `failed`. @rule 106.1
 */
export async function writeNewsletter(env: Env, game: any, n: number, nowMs: number): Promise<"none" | "written" | "skipped" | "retry" | "failed"> {
  const row: any = await env.DB.prepare("SELECT entry, attempts FROM newsletters WHERE game_id = ? AND day = ? AND status = 'owed' AND EXISTS (SELECT 1 FROM days WHERE game_id = newsletters.game_id AND n = newsletters.day AND status = 'open')").bind(game.id, n).first();
  if (!row) return "none";
  // a skip never clears a live lease: another tick may be mid-call (and its call may be what put the game over budget); its paid-for issue must still land (Codex P2, 12-04)
  const mark = (status: string, why: string | null) => env.DB.prepare("UPDATE newsletters SET status = ?, last_error = ?, claim_id = NULL, claimed_at = NULL WHERE game_id = ? AND day = ? AND status = 'owed' AND (claimed_at IS NULL OR claimed_at < ?)").bind(status, why, game.id, n, nowIso(nowMs - NEWSLETTER_LEASE_MS)).run();
  if ((Number(row.attempts) || 0) >= NEWSLETTER_TRIES) {
    // the third try may be generating right now: only a row whose lease has run out (a tick killed after its claim, or a failed write of the failure) is closed, so it cannot call forever; a live lease is left alone
    const closed = await env.DB.prepare("UPDATE newsletters SET status = 'failed', last_error = 'tries used', claim_id = NULL, claimed_at = NULL WHERE game_id = ? AND day = ? AND status = 'owed' AND attempts >= ? AND (claimed_at IS NULL OR claimed_at < ?)").bind(game.id, n, NEWSLETTER_TRIES, nowIso(nowMs - NEWSLETTER_LEASE_MS)).run();
    return closed.meta?.changes ? "failed" : "none";
  }
  if (!env.MODEL_API_KEY) { await mark("skipped", "no key"); return "skipped"; }
  const tz = timeZoneOf(game);
  if ((await monthSpend(env, game, tz, nowMs)).over) { await mark("skipped", "over_budget"); return "skipped"; }
  const me = crypto.randomUUID();
  const claim = await env.DB.prepare(
    "UPDATE newsletters SET attempts = attempts + 1, claim_id = ?, claimed_at = ? WHERE game_id = ? AND day = ? AND status = 'owed' AND attempts < ? AND (claimed_at IS NULL OR claimed_at < ?)",
  ).bind(me, nowIso(nowMs), game.id, n, NEWSLETTER_TRIES, nowIso(nowMs - NEWSLETTER_LEASE_MS)).run();
  if (!claim.meta?.changes) return "none";   // another tick holds this try
  const fail = async (why: string) => {
    await env.DB.prepare("UPDATE newsletters SET last_error = ?, claim_id = NULL, claimed_at = NULL, status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'owed' END WHERE game_id = ? AND day = ? AND status = 'owed' AND claim_id = ?").bind(String(why).slice(0, 200), NEWSLETTER_TRIES, game.id, n, me).run();
    const now: any = await env.DB.prepare("SELECT status FROM newsletters WHERE game_id = ? AND day = ?").bind(game.id, n).first();
    return now?.status === "failed" ? "failed" as const : "retry" as const;
  };
  try {
    const inputs = await newsletterInputs(env, game, n);
    const req = newsletterPrompt({ persona: personaText(), masthead: row.entry, gameName: game.name, day: n, ...inputs });
    const r = await callModel(env, { model: MODEL, system: req.system, messages: req.messages, maxTokens: NEWSLETTER_OUTPUT_TOKENS, timeoutMs: NEWSLETTER_TIMEOUT_MS, effort: "low" });
    const text = r.ok ? cleanIssue(r.text, row.entry) : "";
    // an issue that carries the canary or repeats a run of the prompt is never shown (the same guard as his chat's answers)
    const leak = !!text && (text.includes(CANARY) || repeatsPrompt(text, req.system));
    await logCall(env, game, tz, nowMs, { agent: "gremlin", purpose: "newsletter", model: MODEL, outcome: r.ok ? (!text ? "invalid" : leak ? "invalid" : "ok") : r.code, usage: r.usage, ms: r.ms, reason: r.ok ? (!text ? "empty" : leak ? "repeated the prompt" : null) : r.reason });
    if (!r.ok) return await fail(r.reason);
    if (!text) return await fail("empty");
    if (leak) return await fail("repeated the prompt");
    const w = await env.DB.prepare("UPDATE newsletters SET text = ?, status = 'written', written_at = ?, last_error = NULL, claim_id = NULL, claimed_at = NULL WHERE game_id = ? AND day = ? AND status = 'owed' AND claim_id = ?").bind(text, nowIso(nowMs), game.id, n, me).run();
    return w.meta?.changes ? "written" : "none";
  } catch (e: any) {
    console.error(`newsletter ${game.slug} day ${n}:`, e?.message || "error");
    return await fail(`error: ${String(e?.message || "error").slice(0, 120)}`);
  }
}
