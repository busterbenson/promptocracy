// The look at a drawing after it is made (rule 801.2): the vision call. The question per kind, the reading of the answer and the redraw
// are the pure parts in src/lib/art.js; this is the one place a model is shown a picture. It uses the agents' API (src/lib/agent.ts:
// the key only in a header, a hard timeout, no prompt or picture logged) and the cheapest model that reads images.
// A check that errors, times out or is refused is "unchecked" and never a pass. Its cost is counted in the month's budget like any call.
import { CHECK_MODEL, CHECK_SCHEMA, DESCRIBE_MODEL, MAX_PROMPT, REWRITE_MODEL, REWRITE_TIMEOUT_MS, checkQuestion, colorQuestion, describeAsk, placementQuestion, readRewrite, readVerdict, rewriteAsk, shortDetails } from "./art.js";
import { callModel, logCall } from "./agent";
import { Env } from "./util";

export type Look = { verdict: "pass" | "fail" | "unchecked"; reason: string };

/** Base64 of some bytes (a picture can be a megabyte: built in pieces so no call spreads it into arguments). @rule 801.2 */
const toBase64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/**
 * Shows one drawing to the model with its kind's question, and a structure's, item's or feature's second one (is it alone: placementQuestion). ART_CHECK_STUB (the tests
 * only; never set in production) stands in for the model: pass, fail or unchecked; "model" makes the real call (the tests point MODEL_BASE_URL at a recorded stub).
 * Never throws. @rule 801.2
 */
export async function lookAt(env: Env, game: { id: string }, tz: string, playerId: string | null, kind: string | null, words: string, made: { bytes: Uint8Array; type: string }, timeoutMs: number, color: string = ""): Promise<Look> {
  const stub = env.ART_CHECK_STUB;
  if (stub && stub !== "model") {
    const v = stub;
    return v === "pass" || v === "fail" || v === "unchecked" ? { verdict: v, reason: v === "pass" ? "" : `stub ${v}` } : { verdict: "unchecked", reason: "stub" };
  }
  if (!env.MODEL_API_KEY) return { verdict: "unchecked", reason: "not checked: no key" };
  // Two looks at once for a structure, an item or a feature (what it is; whether it stands alone, placementQuestion), one for the rest. Each is a clear yes or a fail;
  // a look that could not be made is unchecked; the drawing fails if either fails, passes only if every look passes, and is unchecked otherwise.
  // A third look when the entry names a colour (colorQuestion): is it the main colour of the whole surface or thing. Its own question, so checkQuestion's recorded answers stay valid.
  const questions = [
    { q: checkQuestion(kind, words), purpose: "art_check" },
    { q: placementQuestion(kind, words), purpose: "art_check_placement" },
    { q: colorQuestion(kind, words, color), purpose: "art_check_color" },
  ].filter((x): x is { q: string; purpose: string } => !!x.q);
  const looks = await Promise.all(questions.map((x) => ask(env, game, tz, playerId, x.q, x.purpose, made, timeoutMs)));
  const failed = looks.find((l) => l.verdict === "fail");
  if (failed) return { verdict: "fail", reason: failed.purpose === "art_check_placement" ? `placement: ${failed.reason || "not alone"}`.slice(0, 100) : failed.purpose === "art_check_color" ? `colour: ${failed.reason || "not that colour"}`.slice(0, 100) : failed.reason };
  const unchecked = looks.find((l) => l.verdict === "unchecked");
  return unchecked ? { verdict: "unchecked", reason: unchecked.reason } : { verdict: "pass", reason: "" };
}

/** One vision call: the picture and one question; the answer read as a look. Never throws. @rule 801.2 */
async function ask(env: Env, game: { id: string }, tz: string, playerId: string | null, question: string, purpose: string, made: { bytes: Uint8Array; type: string }, timeoutMs: number): Promise<Look & { purpose: string }> {
  const t0 = Date.now();
  let r;
  try {
    r = await callModel(env, {
      model: CHECK_MODEL, maxTokens: 1000, timeoutMs: Math.max(1000, timeoutMs), schema: CHECK_SCHEMA,
      system: "You look at one picture and answer one question about it. You are strict: you answer yes only when it is clearly so.",
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: made.type, data: toBase64(made.bytes) } },
        { type: "text", text: question },
      ] }],
    });
  } catch { r = null; }
  if (!r || !r.ok) {
    const reason = r && !r.ok ? r.reason : "error";
    await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose, model: CHECK_MODEL, outcome: "failed", ms: Date.now() - t0, reason, usage: r && !r.ok ? r.usage : undefined });
    return { verdict: "unchecked", reason: `not checked: ${reason}`.slice(0, 100), purpose };
  }
  const v = readVerdict(r.text);
  await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose, model: CHECK_MODEL, outcome: "ok", ms: r.ms, usage: r.usage });
  return { verdict: v.verdict as "pass" | "fail", reason: v.verdict === "pass" ? "" : v.reason, purpose };
}

/**
 * Asks the cheap model how Gremlin's words look before they are drawn (src/lib/art.js describeAsk), so the image model is told what makes
 * them that exact thing. Returns the description, or "" (draw from the words alone) when there is no key, an error or no time. Never throws.
 * ART_CHECK_STUB (the tests) answers without a call. @rule 801.2
 */
export async function describeFor(env: Env, game: { id: string }, tz: string, playerId: string | null, kind: string | null, words: string, timeoutMs: number, model: string = DESCRIBE_MODEL, color: string = ""): Promise<string> {
  const stub = env.ART_CHECK_STUB;
  if (stub && stub !== "model") return "";
  if (!env.MODEL_API_KEY) return "";
  const t0 = Date.now();
  let r;
  try {
    r = await callModel(env, {
      model, maxTokens: 2000, effort: "low", timeoutMs: Math.max(1000, timeoutMs),
      system: "You describe how things look, for an illustrator, in plain concrete visual words.",
      messages: [{ role: "user", content: describeAsk(kind, words, color) }],
    });
  } catch { r = null; }
  if (!r || !r.ok) {
    await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose: "art_describe", model, outcome: "failed", ms: Date.now() - t0, reason: r && !r.ok ? r.reason : "error", usage: r && !r.ok ? r.usage : undefined });
    return "";
  }
  await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose: "art_describe", model, outcome: "ok", ms: r.ms, usage: r.usage });
  return shortDetails(r.text);
}

/**
 * The redraw's rewrite (rule 801.11): one small model call that turns the entry's current art prompt, why its last drawing failed (plain words)
 * and the player's note into the entry's new art prompt. {ok: true, prompt} or {ok: false, reason}; a failure draws nothing and costs no message. Never
 * throws. The call is logged as `art_rewrite` with its usage, so the month's budget counts it where the drawings and the looks are counted.
 * ART_REWRITE_STUB (the tests only; never set in production): "fail" makes the call fail. With the tests' image stand-in (ART_STUB) and no
 * model stub (ART_CHECK_STUB=model) the rewrite is the note and the old prompt joined, so a test can tell what was stored.
 */
export async function rewriteFor(env: Env, game: { id: string }, tz: string, playerId: string | null, a: { kind: string | null; name: string; prompt: string; why: string; note: string }): Promise<{ ok: true; prompt: string } | { ok: false; reason: string }> {
  if (env.ART_REWRITE_STUB === "fail") return { ok: false, reason: "stub fail" };
  if (env.ART_STUB && env.ART_CHECK_STUB !== "model") { const p = readRewrite(`${a.note}: ${a.prompt}`); return p ? { ok: true, prompt: p } : { ok: false, reason: "stub empty" }; }
  const t0 = Date.now();
  let r;
  try {
    r = await callModel(env, {
      model: REWRITE_MODEL, maxTokens: 2000, effort: "low", timeoutMs: REWRITE_TIMEOUT_MS,   // Haiku sometimes thinks first (up to ~450 tokens, seen live): 400 ran out before any text
      system: "You rewrite the one-sentence description a game gives an image model, changing only what the player asked to change. You answer with the sentence and nothing else.",
      messages: [{ role: "user", content: rewriteAsk({ kind: a.kind, name: a.name, prompt: a.prompt, why: a.why, note: a.note }) }],
    });
  } catch { r = null; }
  if (!r || !r.ok) {
    const reason = r && !r.ok ? r.reason : "error";
    await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose: "art_rewrite", model: REWRITE_MODEL, outcome: "failed", ms: Date.now() - t0, reason, usage: r && !r.ok ? r.usage : undefined });
    return { ok: false, reason };
  }
  await logCall(env, game, tz, Date.now(), { player_id: playerId, agent: "gremlin", purpose: "art_rewrite", model: REWRITE_MODEL, outcome: "ok", ms: r.ms, usage: r.usage });
  const prompt = readRewrite(r.text);
  return prompt && prompt.length <= MAX_PROMPT ? { ok: true, prompt } : { ok: false, reason: "no new description" };
}
