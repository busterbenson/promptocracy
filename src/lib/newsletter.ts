// The newsletter, the Worker half (rule 106.1; capability `newsletter`): after a night has opened a day, the one issue that day is owed (a `newsletters` row written by the night's own batch) is written here, once
// per cron tick until it is, at most NEWSLETTER_TRIES times. It runs OUTSIDE the night's steps and in its own try/catch (src/lib/day.ts tickGame): the day opens whether or not Gremlin can write it.
// The call goes through the same agent plumbing as his chat (src/lib/agent.ts): the key, the timeout, the per-game monthly budget and the agent_calls log (agent `gremlin`, purpose `newsletter`).
import { callModel, logCall, monthSpend } from "./agent";
import { historyDays } from "./history-day";
import { MODEL, personaText } from "./gremlin.js";
import { NEWSLETTER_OUTPUT_TOKENS, NEWSLETTER_PAST_ISSUES, NEWSLETTER_TIMEOUT_MS, NEWSLETTER_TRIES, cleanIssue, newsletterPrompt } from "./newsletter.js";
import { Env, nowIso } from "./util";
import { timeZoneOf } from "./day";

/** The public inputs of the issue for day n: the counted ballot of day n - 1, that night's History lines, and the last written issues. Nothing private is read. @rule 104.4, 106.1 */
export async function newsletterInputs(env: Env, game: any, n: number) {
  const recap = (await historyDays(env, game, [n - 1], null))[0]?.items ?? [];
  const events = ((await env.DB.prepare("SELECT text FROM events WHERE game_id = ? AND day = ? AND phase = 'night' ORDER BY COALESCE(night_seq, 0), id LIMIT 40").bind(game.id, n - 1).all()).results as any[]).map((r) => String(r.text));
  const past = ((await env.DB.prepare("SELECT day, text FROM newsletters WHERE game_id = ? AND status = 'written' AND day < ? ORDER BY day DESC LIMIT ?").bind(game.id, n, NEWSLETTER_PAST_ISSUES).all()).results as any[]).map((r) => ({ day: r.day as number, text: String(r.text) }));
  return { recap, events, past };
}

/**
 * Writes the issue day n owes, if it owes one. Returns what happened ("none" when nothing is owed). Never throws: a failure is an attempt counted on the row. No key or no budget marks the day `skipped`
 * (no retries); a failed call, an empty or refused answer counts an attempt and the next tick tries again, and the third failure marks the day `failed`. The write only lands on a row still `owed`. @rule 106.1
 */
export async function writeNewsletter(env: Env, game: any, n: number, nowMs: number): Promise<"none" | "written" | "skipped" | "retry" | "failed"> {
  const row: any = await env.DB.prepare("SELECT entry, attempts FROM newsletters WHERE game_id = ? AND day = ? AND status = 'owed' AND EXISTS (SELECT 1 FROM days WHERE game_id = newsletters.game_id AND n = newsletters.day AND status = 'open')").bind(game.id, n).first();
  if (!row) return "none";
  const mark = (status: string, why: string | null) => env.DB.prepare("UPDATE newsletters SET status = ?, last_error = ? WHERE game_id = ? AND day = ? AND status = 'owed'").bind(status, why, game.id, n).run();
  if (!env.MODEL_API_KEY) { await mark("skipped", "no key"); return "skipped"; }
  const tz = timeZoneOf(game);
  if ((await monthSpend(env, game, tz, nowMs)).over) { await mark("skipped", "over_budget"); return "skipped"; }
  const inputs = await newsletterInputs(env, game, n);
  const req = newsletterPrompt({ persona: personaText(), masthead: row.entry, gameName: game.name, day: n, ...inputs });
  const r = await callModel(env, { model: MODEL, system: req.system, messages: req.messages, maxTokens: NEWSLETTER_OUTPUT_TOKENS, timeoutMs: NEWSLETTER_TIMEOUT_MS, effort: "low" });
  const text = r.ok ? cleanIssue(r.text) : "";
  await logCall(env, game, tz, nowMs, { agent: "gremlin", purpose: "newsletter", model: MODEL, outcome: r.ok ? (text ? "ok" : "invalid") : r.code, usage: r.usage, ms: r.ms, reason: r.ok ? (text ? null : "empty") : r.reason });
  if (text) {
    const w = await env.DB.prepare("UPDATE newsletters SET text = ?, status = 'written', written_at = ?, last_error = NULL WHERE game_id = ? AND day = ? AND status = 'owed'").bind(text, nowIso(nowMs), game.id, n).run();
    return w.meta?.changes ? "written" : "none";
  }
  const why = r.ok ? "empty" : r.reason;
  const attempts = (Number(row.attempts) || 0) + 1;
  await env.DB.prepare("UPDATE newsletters SET attempts = ?, last_error = ?, status = ? WHERE game_id = ? AND day = ? AND status = 'owed'").bind(attempts, String(why).slice(0, 200), attempts >= NEWSLETTER_TRIES ? "failed" : "owed", game.id, n).run();
  return attempts >= NEWSLETTER_TRIES ? "failed" : "retry";
}
