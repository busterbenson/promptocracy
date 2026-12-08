// The moderator's routes (rules 106, 107.2-107.8): what the night has to apply, and the claim that it is applied.
// Called by moderator/process-day.mjs on the Mac mini, never by a browser. Bearer token per game:
// `Authorization: Bearer <token>`, checked against games.moderator_token_hash (SHA-256 hex). No hash, no header or a
// wrong token: 401 with no detail.
//   GET  /<slug>/api/moderator/pending           the night in progress (processing or deploying), its passed proposals in
//                                                the order the game's rules apply them (107.2), and every not-applied
//                                                proposal (for the moderator to reconcile the repo with, 107.7)
//   GET  /<slug>/api/moderator/escalations      what Gremlin passed to Chalant and nobody has answered (rule 106.4): each with its category, the
//                                                agent's reason, and the ticket's thread or the one escalated chat turn, plus `notification`, the
//                                                metadata-only text for the always-on session (category, ticket number, link: no player text)
//                                                ?after=<id> pages (50 a page, `next` is the id to pass on, null at the end); `month` is the game's model spend
//                                                against its budget (106.7), so the job can skip every call when it is over
//   GET  /<slug>/api/moderator/night-state      reads only: what the coming night's board would read now (players, creatures, structures, tiles, today's departures and
//                                              gives, spells, first finders, once-grants, tonight's enacted proposals), for the moderator's night simulation
//   GET  /<slug>/api/moderator/rulings          escalations whose ruling is owed (answered with the holding line, not yet ruled on): same items, same paging;
//                                                an escalated general-conversation turn also carries the draft his reply showed (`turn.draft`, with drafted_by), and
//                                                `enacted` lists every enacted proposal (number, day, kind, target, drafted_by), so a ruling can tell
//                                                which of the rulebook's text a model drafted (106.5)
//   POST /<slug>/api/moderator/escalations/:id/ruled        {body, path}: the night's ruling, posted where the question was asked; closes the escalation
//   POST /<slug>/api/moderator/escalations/:id/delivered    marks it as notified (so the next tick lists only new ones in `notification`)
//   POST /<slug>/api/moderator/escalations/:id/answer       {body, usage?, ruling?: true}: Chalant's answer, plain text up to 2000 characters, posted in the
//                                                ticket's thread (or, for a chat turn, in that player's private chat); once only. ruling: true posts it and
//                                                leaves the escalation open with a ruling owed
//   POST /<slug>/api/moderator/days/:n/reclaim    {sha, replaces, tag?}: the claim moved to a fix of the claimed commit whose deploy failed to build (only while
//                                                 the day is deploying on `replaces`, not live, before the deploy deadline)
//   POST /<slug>/api/moderator/days/:n/claim      {sha, outcomes: [{number, seq, applied: true, commit} | {number, seq,
//                                                applied: false, reason}], notes?: [{number, body}], builds?: [...]}: accepted only while
//                                                day n is processing and before its deadline (107.6); the day goes to
//                                                deploying. seq is the order the moderator applied them in (1..n, each
//                                                once); the enactment follows it (107.2). builds (a game whose rules have 803.2): one
//                                                outcome per Building ticket, src/lib/builds.js readBuilds; none for a ticket that isn't.
//                                                tag (optional): day-n, or day-n.K for a night's second round (the builds of what the
//                                                night's payments paid after the points, src/lib/day.ts payAfterPoints); day-n when absent.
//   POST /<slug>/api/moderator/catalog-art  {entry: {id, name, kind, madeBy, attrs}, force?}: draws ONE catalog entry that has no drawing (rule 701.6), awaited; answers {id, key, prompt, look, verdict, reason, existing}
//   POST /<slug>/api/moderator/catalog-art-classify  {entry: {id, name, kind, madeBy, attrs}}: the size class (tiny..huge) of an entry that is ALREADY drawn (a text-model call, nothing drawn, nothing stored); answers {id, scale}
//   GET  /<slug>/api/moderator/catalog-art/<id>  the stored picture of a drawn catalog entry (bytes), to look at it before it is committed
//   GET  /<slug>/api/moderator/carry?numbers=20,27,28    what putting those not-applied proposals back to passed would do (each one's check, and a renumber of a new rule whose number is taken)
//   POST /<slug>/api/moderator/carry   {numbers, apply?}  puts them back to passed so the next night applies them first, no new vote (src/lib/carry.js); dry run unless apply: true
//   POST /<slug>/api/moderator/landed  {numbers, rule, tag, note, apply?}  a proposal the night did not apply and an operator landed afterwards (rule, tag): not_applied becomes enacted, History says how it turned out (src/lib/landed.js); dry run unless apply: true
//   POST /<slug>/api/moderator/notice  {body}            one plain sentence in History from the moderator (an operator's rule commit, which no vote made)
//   GET pending's job also lists `builds` there: every Building ticket in queue order (src/lib/builds.js pendingBuilds).
import { KEEP_STATES, keepNewest, unkeptTickets } from "../lib/art";
import { ensureCut, uncut } from "../lib/art-cuts";
import { catalogArt, catalogArtPicture, catalogClassify } from "../lib/catalog-art";
import { cutCandidates } from "../lib/cut-sweep";
import { catalogFor } from "./api-catalog";
import { publicEntriesFor } from "../lib/pending-entries";
import { endGameStatements } from "../lib/end";
import { logCall, monthSpend } from "../lib/agent";
import { PRICES } from "../lib/chat.js";
import { builderOn, clockNow, isLocked, deployDeadline, deployedSha, notAppliedStatements, timeZoneOf } from "../lib/day";
import { claimRows, claimStatements, pendingBuilds, readBuilds } from "../lib/builds.js";
import { localDate } from "../lib/day-gate.js";
import { tileLabel } from "../lib/geometry.js";
import { notificationText } from "../lib/escalate.js";
import { BOARD_OPEN, NEXT_NIGHT_SEQ, RuleError, afterActionStatements, boardContext, bundleFor, loadGiven, positionBefore, rulesFor, itemEntriesOf, landedEnactStatements, nightBoardStatements, nightState, orderPassed } from "../engine/host";
import { carriedLine, noticeProblem, nightPending } from "../lib/carry.js";
import { LANDED_MAX, cleanNote, landedFromArgs, landedLine, landedProblem, mayLandIn } from "../lib/landed.js";
import { noticeLink, outcomeNotice } from "../lib/history.js";
import { parseBook, renumbered } from "../lib/proposals.js";
import { grantStatements } from "../lib/items";
import { Ctx, json, nowIso, readJson, sha256Hex } from "../lib/util";

const SHA = /^[0-9a-f]{40}$/;
const MAX_REASON = 400, MAX_NOTE = 600, MAX_FIXES = 3, MAX_FIX = 200;

// The game whose token this is, or null. Compares the hashes in constant time.
/** @rule 106.1 */
export async function authorized(ctx: Ctx): Promise<boolean> {
  const game = ctx.data.game!;
  const h = ctx.request.headers.get("authorization") || "";
  const m = /^Bearer ([A-Za-z0-9._~+/=-]{20,200})$/.exec(h);
  if (!m || !game.moderator_token_hash) return false;
  const got = await sha256Hex(m[1]);
  const want = String(game.moderator_token_hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
const unauthorized = () => json({ error: "Not authorized." }, 401);

/** @rule 107.2, 107.7, 803.2 */
export const pending = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const nowMs = await clockNow(env);
  const day: any = game.day ? await env.DB.prepare("SELECT * FROM days WHERE game_id = ? AND n = ? AND status IN ('processing', 'deploying')").bind(game.id, game.day).first() : null;
  let job: any = null;
  if (day) {
    const rows = (await env.DB.prepare(
      `SELECT q.number, q.title, q.kind, q.scope, q.target, q.new_num, q.to_block, q.words, q.draft_head, q.before_text, q.after_text,
              q.settings, q.conflicts, q.drafted_by, q.mark, q.yes, q.no, q.needed, q.budget_minutes, q.budget_effort, q.base_sha, q.commit_sha,
              q.day_proposed, q.day_ballot, q.rule_check, p.display_name AS player
       FROM proposals q JOIN players p ON p.id = q.player_id AND p.game_id = q.game_id
       WHERE q.game_id = ? AND ${nightPending("q.")} AND q.kind NOT IN ('commission', 'action') ORDER BY q.day_ballot, q.number`,
    ).bind(game.id, day.n).all()).results as any[];
    // A night with only actions (rule 103.8) is the site's own: the moderator has nothing to apply and sees no job.
    const passed = (await orderPassed(env, game, rows, nowMs)).map((r) => ({ ...r, settings: JSON.parse(r.settings || "{}"), conflicts: JSON.parse(r.conflicts || "[]"), rule_check: r.rule_check ? JSON.parse(r.rule_check) : null, player: { name: r.player } }));
    // The night's builds, after the rule changes (rule 803.2): every Building ticket, in queue order. Only in a game whose rules have 803.2.
    const builds = builderOn(game) ? await pendingBuilds(env.DB, game, day.n) : [];
    const deadline = Date.parse(day.deadline_at);
    if (!(day.status === "processing" && !passed.length && !builds.length)) job = { day: day.n, status: day.status, locked_at: day.locked_at, deadline_at: day.deadline_at, deploy_deadline_at: Number.isFinite(deadline) ? nowIso(deployDeadline(deadline)) : null, commit_sha: day.commit_sha, tag: day.tag, entries: passed.length || builds.length ? await publicEntriesFor(env, game) : null, deploy_live: day.status === "deploying" && !!day.commit_sha && (await deployedSha(env, game)) === day.commit_sha, passed, ...(builderOn(game) ? { builds } : {}) };
  }
  const notApplied = (await env.DB.prepare("SELECT number, day_ballot AS day, not_applied_reason AS reason FROM proposals WHERE game_id = ? AND status = 'not_applied' ORDER BY number").bind(game.id).all()).results;
  const owed: any = await env.DB.prepare("SELECT COUNT(*) AS n FROM escalations WHERE game_id = ? AND ruling_owed_at IS NOT NULL AND answered_at IS NULL").bind(game.id).first();
  const processed = (await env.DB.prepare("SELECT n, status, commit_sha, tag FROM days WHERE game_id = ? AND status IN ('done', 'timed_out') ORDER BY n DESC LIMIT 3").bind(game.id).all()).results as any[];
  // A night whose board skipped a rule or did not run (rule 107.6): History's lines for it, so the moderator tells Chalant (moderator/process-day.mjs boardNotices).
  if (processed.length) {
    const lines = (await env.DB.prepare(`SELECT day, text FROM events WHERE game_id = ? AND kind IN ('rule_skipped', 'board_failed') AND day IN (${processed.map(() => "?").join(", ")}) ORDER BY id`)
      .bind(game.id, ...processed.map((d) => d.n)).all()).results as any[];
    for (const d of processed) d.board_problems = lines.filter((l) => l.day === d.n).map((l) => l.text);
    // The tickets each night built and put live (Done that night, rule 803.3): a night can have two rounds (the builds of what its payments paid after the
    // points), so a night that ended timed out may still have put its first round's builds live. The moderator's reconcile never reverts those.
    const done = (await env.DB.prepare(`SELECT number, build_night FROM tickets WHERE game_id = ? AND state = 'Done' AND build_night IN (${processed.map(() => "?").join(", ")}) ORDER BY number`)
      .bind(game.id, ...processed.map((d) => d.n)).all()).results as any[];
    for (const d of processed) d.built = done.filter((t) => t.build_night === d.n).map((t) => t.number);
  }
  // The night in progress, whatever it holds (a quiet night has no job): its status and the error its last tick kept, so the supervisor (moderator/supervisor.mjs) sees
  // a board that is failing while it is still being retried, not the morning after.
  const locked: any = game.day ? await env.DB.prepare("SELECT n, status, last_error, board_at FROM days WHERE game_id = ? AND n = ? AND status IN ('locked', 'processing', 'deploying')").bind(game.id, game.day).first() : null;
  const night = locked ? { day: locked.n, status: locked.status, last_error: locked.last_error ?? null, board_at: locked.board_at ?? null } : null;
  return json({ game: { slug: game.slug, repo: game.repo, status: game.status, day: game.day, rules_day: game.rules_day }, now: nowIso(nowMs), job, night, not_applied: notApplied, processed, rulings_owed: Number(owed?.n) || 0 });
};

// GET /api/moderator/agents[?day=N]: the night's read of the agents (rules 106.3, 106.7): what the model calls did that day, what the game has
// spent this month against its budget, the reasons of everything that was refused or invalid, and who hit the cap. Counts, outcomes and short
// reasons only: no prompt and no chat text (a player's chat is private to them).
/** @rule 106.3, 106.7 */
export const agents = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const raw = new URL(ctx.request.url).searchParams.get("day");
  const n = raw === null ? game.day : Number(raw);
  if (!Number.isInteger(n) || n < 0) return json({ error: "Bad day." }, 400);
  if (n === 0) return json({ day: 0, calls: [], reasons: [], players_at_cap: 0, month: { spent_micro: 0, budget_micro: 0, over: false } });   // a game in setup has no day yet
  const day: any = await env.DB.prepare("SELECT starts_at, ends_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!day) return json({ error: "No such day." }, 404);
  const win = [game.id, day.starts_at, day.ends_at];
  const [calls, reasons, capped] = await Promise.all([
    env.DB.prepare(`SELECT agent, purpose, outcome, COUNT(*) AS calls, COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(cache_read), 0) AS cache_read, COALESCE(SUM(cache_write), 0) AS cache_write,
        COALESCE(SUM(output_tokens), 0) AS output_tokens, COALESCE(SUM(cost_micro), 0) AS cost_micro FROM agent_calls WHERE game_id = ? AND at >= ? AND at < ? GROUP BY agent, purpose, outcome ORDER BY agent, purpose, outcome`).bind(...win).all(),
    env.DB.prepare(`SELECT outcome, reason, COUNT(*) AS n FROM agent_calls WHERE game_id = ? AND at >= ? AND at < ? AND outcome NOT IN ('ok', 'pending') AND reason IS NOT NULL GROUP BY outcome, reason ORDER BY n DESC LIMIT 50`).bind(...win).all(),
    env.DB.prepare(`SELECT COUNT(DISTINCT player_id) AS n FROM chat_messages WHERE game_id = ? AND at >= ? AND at < ? AND role = 'excuse'`).bind(...win).first(),
  ]);
  const spend = await monthSpend(env, game, timeZoneOf(game), await clockNow(env));
  return json({ day: n, calls: calls.results, reasons: reasons.results, players_at_cap: (capped as any)?.n ?? 0, month: { spent_micro: spend.spent, budget_micro: spend.budget, over: spend.over } });
};

/** @rule 107.6, 107.7, 107.8, 803.2 */
export const claim = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const n = Number(ctx.params.n);
  const body = await readJson(ctx.request);
  if (!Number.isInteger(n) || n < 1) return json({ error: "Bad day." }, 400);
  if (!body || typeof body.sha !== "string" || !SHA.test(body.sha) || !Array.isArray(body.outcomes)) return json({ error: "Send {sha, outcomes}." }, 400);
  // The tag the deploy builds from (rule 107.8): day-n, or a revision of it (day-n.K) when the night's first round already took day-n.
  const tag = body.tag === undefined ? `day-${n}` : body.tag;
  if (typeof tag !== "string" || !new RegExp(`^day-${n}(\\.[1-9]\\d{0,3})?$`).test(tag)) return json({ error: `The tag must be day-${n} or day-${n}.K.` }, 400);
  const nowMs = await clockNow(env);
  const day: any = await env.DB.prepare("SELECT * FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!day) return json({ error: "No such day." }, 404);
  // The same claim again (the moderator restarted after its claim landed): already accepted.
  if (day.status === "deploying" && day.commit_sha === body.sha) return json({ status: "deploying", deploy_deadline_at: nowIso(deployDeadline(Date.parse(day.deadline_at))), repeat: true });
  if (day.status !== "processing") return json({ error: `Day ${n} is not waiting for the moderator (it is ${day.status}).` }, 409);
  if (!(nowMs < Date.parse(day.deadline_at))) return json({ error: `Too late: the deadline for day ${n} has passed (rule 107.6).` }, 409);

  const passed = (await env.DB.prepare(`SELECT id, number, player_id, kind FROM proposals WHERE game_id = ? AND ${nightPending()} AND kind NOT IN ('commission', 'action')`).bind(game.id, n).all()).results as any[];
  const byNum = new Map(passed.map((q) => [q.number, q]));
  const seen = new Set<number>(), seqs = new Set<number>();
  for (const o of body.outcomes) {
    if (!o || !byNum.has(o.number) || seen.has(o.number)) return json({ error: "The outcomes must name each passed proposal once." }, 400);
    seen.add(o.number);
    if (!Number.isInteger(o.seq) || o.seq < 1 || o.seq > body.outcomes.length || seqs.has(o.seq)) return json({ error: `P${o.number}: each outcome needs its place in the order applied (seq 1 to ${body.outcomes.length}, each once).` }, 400);
    seqs.add(o.seq);
    if (o.applied === true) { if (typeof o.commit !== "string" || !SHA.test(o.commit)) return json({ error: `P${o.number}: an applied outcome needs its commit.` }, 400);
      // The number the night gave a new rule when the one it was voted under was taken (rule 107.9): stored, so its revision, its age and the rulings read the rule that exists.
      if (o.new_num !== undefined) {
        const q = byNum.get(o.number);
        if (q.kind !== "add" || typeof o.new_num !== "string" || !/^\d{1,6}$/.test(o.new_num) || typeof o.draft_head !== "string" || !o.draft_head.trim() || typeof o.after_text !== "string" || !o.after_text.trim() || o.draft_head.length > 2000 || o.after_text.length > 20000) return json({ error: `P${o.number}: new_num is for an add only, a number with its head and text.` }, 400);
      }
    }
    else if (o.applied === false) {
      if (typeof o.reason !== "string" || !o.reason.trim() || o.reason.length > MAX_REASON) return json({ error: `P${o.number}: a not-applied outcome needs a reason (at most ${MAX_REASON} characters).` }, 400);
      // Up to three fixes (rule 107.7): one plain sentence each.
      if (o.fixes !== undefined && (!Array.isArray(o.fixes) || o.fixes.length > MAX_FIXES || o.fixes.some((f: unknown) => typeof f !== "string" || !f.trim() || f.length > MAX_FIX))) return json({ error: `P${o.number}: fixes are up to ${MAX_FIXES} sentences of at most ${MAX_FIX} characters.` }, 400);
    }
    else return json({ error: `P${o.number}: applied must be true or false.` }, 400);
  }
  if (seen.size !== passed.length) return json({ error: "The outcomes must name each passed proposal once." }, 400);
  const notes = Array.isArray(body.notes) ? body.notes : [];
  for (const x of notes) if (!x || !byNum.has(x.number) || typeof x.body !== "string" || !x.body.trim() || x.body.length > MAX_NOTE) return json({ error: `A note needs a passed proposal's number and a body of at most ${MAX_NOTE} characters.` }, 400);
  // The builds (rule 803.2): one outcome for each Building ticket, none for a ticket that isn't. A game whose rules don't have 803.2 builds nothing.
  let builds: any[] = [];
  if (!builderOn(game)) {
    if (Array.isArray(body.builds) && body.builds.length) return json({ error: "This game's rules don't build commissions (803.2)." }, 400);
  } else {
    const r = readBuilds(body.builds, await claimRows(env.DB, game.id, body.builds), n);
    if ("error" in r) return json({ error: r.error }, 400);
    builds = r.items;
  }

  const now = nowIso(nowMs);
  // Every write lands only if THIS claim moved the day to deploying (status and sha), so a late or a second claim
  // with another sha writes nothing.
  const mine = " AND EXISTS (SELECT 1 FROM days WHERE game_id = ? AND n = ? AND status = 'deploying' AND commit_sha = ?)";
  const stmts: any[] = [
    env.DB.prepare("UPDATE days SET status = 'deploying', commit_sha = ?, tag = ? WHERE game_id = ? AND n = ? AND status = 'processing' AND deadline_at > ?").bind(body.sha, tag, game.id, n, now),
  ];
  for (const o of body.outcomes) {
    const q = byNum.get(o.number);
    if (o.applied) stmts.push(env.DB.prepare(`UPDATE proposals SET commit_sha = ?, apply_seq = ?, new_num = COALESCE(?, new_num), draft_head = COALESCE(?, draft_head), after_text = COALESCE(?, after_text) WHERE id = ? AND status = 'passed'${mine}`).bind(o.commit, o.seq, o.new_num ?? null, o.new_num === undefined ? null : o.draft_head, o.new_num === undefined ? null : o.after_text, q.id, game.id, n, body.sha));
    else {
      stmts.push(...notAppliedStatements(env, game, q, o.reason.trim().replace(/[.\s]+$/, ""), now, mine, [game.id, n, body.sha], (o.fixes ?? []).map((f: string) => f.trim())));
    }
  }
  for (const x of notes) {
    const q = byNum.get(x.number);
    stmts.push(env.DB.prepare(
      `INSERT OR IGNORE INTO notifications (id, game_id, player_id, kind, body, link, created_at)
       SELECT ?, ?, ?, 'moderator_note', ?, ?, ? WHERE EXISTS (SELECT 1 FROM days WHERE game_id = ? AND n = ? AND status = 'deploying' AND commit_sha = ?)`,
    ).bind(`audit-${q.id}`, game.id, q.player_id, x.body.trim(), `/${game.slug}/`, now, game.id, n, body.sha));
  }
  stmts.push(...claimStatements(env.DB, builds, n, mine, [game.id, n, body.sha]));
  // The rulings committed with this night: the unlock waits for them (until the deploy deadline), so each is posted inside the lock (rules 107.1, 106.5).
  const held = Array.isArray(body.rulings) ? body.rulings : [];
  if (held.length > 20 || held.some((x: any) => !Number.isInteger(x) || x < 1)) return json({ error: "rulings is up to 20 escalation ids." }, 400);
  if (held.length) stmts.push(env.DB.prepare(`UPDATE escalations SET ruling_hold_day = ? WHERE game_id = ? AND id IN (${held.map(() => "?").join(",")}) AND ruling_owed_at IS NOT NULL AND answered_at IS NULL${mine}`).bind(n, game.id, ...held, game.id, n, body.sha));
  await env.DB.batch(stmts);
  const after: any = await env.DB.prepare("SELECT status, commit_sha, deadline_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (after?.status !== "deploying" || after.commit_sha !== body.sha) return json({ error: `Day ${n} was not claimed (the deadline passed or another claim landed first).` }, 409);
  return json({ status: "deploying", deploy_deadline_at: nowIso(deployDeadline(Date.parse(after.deadline_at))) });
};

/**
 * The claim of a night moved to a FIX of it (rule 107.8): the claimed commit's deploy failed to build (Rickshaw day-8.8, 2026-12-02: the bundler refused a test file),
 * the night supervisor fixed the game on top of that commit and published it, and the deployed bundle will be the fix, never the commit that was claimed. Only the
 * commit the night waits for changes (and its tag): every outcome of the claim stands, since the fix is a commit on top of them. Allowed only while the day is
 * `deploying` on exactly the commit named in `replaces`, that commit is not what is deployed, and the deploy deadline has not passed. The same re-claim again is a 200.
 * @rule 107.8
 */
export const reclaim = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const n = Number(ctx.params.n);
  const body = await readJson(ctx.request);
  if (!Number.isInteger(n) || n < 1) return json({ error: "Bad day." }, 400);
  if (!body || typeof body.sha !== "string" || !SHA.test(body.sha) || typeof body.replaces !== "string" || !SHA.test(body.replaces) || body.sha === body.replaces) return json({ error: "Send {sha, replaces}: two different commits." }, 400);
  const tag = body.tag === undefined ? null : body.tag;
  if (tag !== null && (typeof tag !== "string" || !new RegExp(`^day-${n}(\\.\\d{1,4})?$`).test(tag))) return json({ error: `The tag must be day-${n} or day-${n}.K.` }, 400);
  const nowMs = await clockNow(env);
  const day: any = await env.DB.prepare("SELECT status, commit_sha, deadline_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!day) return json({ error: "No such day." }, 404);
  const deadline = nowIso(deployDeadline(Date.parse(day.deadline_at)));
  if (day.status === "deploying" && day.commit_sha === body.sha) return json({ status: "deploying", commit_sha: body.sha, deploy_deadline_at: deadline, repeat: true });
  if (day.status !== "deploying" || day.commit_sha !== body.replaces) return json({ error: `Day ${n} is not waiting for the deploy of ${body.replaces.slice(0, 9)} (it is ${day.status}).` }, 409);
  if (!(nowMs < deployDeadline(Date.parse(day.deadline_at)))) return json({ error: `Too late: the deploy deadline for day ${n} has passed (rule 107.6).` }, 409);
  if ((await deployedSha(env, game)) === day.commit_sha) return json({ error: "The claimed commit is deployed: there is nothing to replace." }, 409);
  await env.DB.prepare("UPDATE days SET commit_sha = ?, tag = COALESCE(?, tag) WHERE game_id = ? AND n = ? AND status = 'deploying' AND commit_sha = ?").bind(body.sha, tag, game.id, n, body.replaces).run();
  const after: any = await env.DB.prepare("SELECT status, commit_sha FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (after?.status !== "deploying" || after.commit_sha !== body.sha) return json({ error: `Day ${n}'s claim was not moved (the day closed, or another claim landed first).` }, 409);
  return json({ status: "deploying", commit_sha: body.sha, replaced: body.replaces, deploy_deadline_at: deadline });
};


// ---- carrying a passed proposal that was sent back (src/lib/carry.js) ------------------------------------------------------------------
// Buster, 2026-11-29: "passed proposals must never be returned; the night implements them with its best interpretation". A proposal that passed and came
// back not_applied is put back to passed, on the ballot it passed on, and the next night applies it first. Only while the day is open (before the lock
// counts anything), so the night finds it in its job. The operator runs it (scripts/carry-proposals.mjs): dry run first, then --apply.
const CARRY_MAX = 20;

// What carrying each number would do, in P-number order. `ok: false` rows say why they can't be carried. A new rule whose number is taken (in the
// rules as they stand, or held by another open proposal, or by an earlier one of this batch) takes the next free one, as lock-in does (renumbered),
// with the words as voted.
/** @rule 103.1, 107.2 */
async function carryPlan(ctx: Ctx, numbersIn: unknown) {
  const { env } = ctx, game = ctx.data.game!;
  const raw = Array.isArray(numbersIn) ? numbersIn : typeof numbersIn === "string" ? numbersIn.split(",") : [];
  const numbers = [...new Set(raw.map((x: unknown) => Number(String(x).replace(/^P/i, ""))))].sort((a, b) => a - b);
  if (!numbers.length || numbers.length > CARRY_MAX || numbers.some((x) => !Number.isInteger(x) || x < 1)) return { error: `Send numbers: 1 to ${CARRY_MAX} proposal numbers.` };
  const day: any = game.day ? await env.DB.prepare("SELECT status, ends_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, game.day).first() : null;
  // The clock, not only the cron's flag (the midnight lock): after the day's end the day is closed to a carry even before the next tick marks it.
  const clockOpen = day?.status === "open" && (await clockNow(env)) < Date.parse(day.ends_at);
  if (game.status !== "playing" || !clockOpen) return { error: `Day ${game.day} is not open (it is ${day?.status === "open" ? "past its end, locking" : day?.status ?? "not started"}): a carried proposal has to be back before the day locks, or the night will not see it.` };
  const book = parseBook(bundleFor(game).bundle.rulesMd);
  const reserved = new Set(((await env.DB.prepare(
    "SELECT new_num FROM proposals WHERE game_id = ? AND kind IN ('add', 'move') AND new_num IS NOT NULL AND status IN ('confirmed', 'on_ballot', 'passed')",
  ).bind(game.id).all()).results as any[]).map((r) => String(r.new_num)));
  const rows = (await env.DB.prepare(
    `SELECT id, number, kind, scope, target, to_block, new_num, words, mark, status, day_ballot, draft_head, after_text, not_applied_reason FROM proposals WHERE game_id = ? AND number IN (${numbers.map(() => "?").join(",")})`,
  ).bind(game.id, ...numbers).all()).results as any[];
  const byNum = new Map(rows.map((r) => [r.number, r]));
  return {
    day: game.day, items: numbers.map((n) => {
      const r = byNum.get(n);
      if (!r) return { number: n, ok: false, why: `P${n} does not exist.` };
      if (r.status !== "not_applied") return { number: n, ok: false, why: `P${n} is ${r.status}, not not_applied: only a proposal that passed and was sent back can be carried.` };
      if (r.kind === "commission") return { number: n, ok: false, why: `P${n} is a commission: it is approved, never applied.` };
      const again = renumbered(book, r, reserved);
      if (!again && r.new_num && (reserved.has(String(r.new_num)) || book.byNum[r.new_num])) return { number: n, ok: false, why: `P${n}'s new rule number ${r.new_num} is taken and could not be given another (its block has no free number, or the draft could not be remade).` };
      const final = again ? again.new_num : r.new_num;
      if (final) reserved.add(String(final));
      return {
        number: n, ok: true, id: r.id, kind: r.kind, day_ballot: r.day_ballot, was: r.not_applied_reason, new_num: r.new_num ?? null,
        renumber: again ? { from: r.new_num, to: again.new_num, head: again.head, after_text: again.after_text, why: book.byNum[r.new_num] ? "which is already a rule" : "which another proposal holds" } : null,
      };
    }),
  };
}

/** Reads only: what carrying those proposals would do. @rule 103.1, 107.2 */
export const carryDryRun = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const plan = await carryPlan(ctx, new URL(ctx.request.url).searchParams.get("numbers"));
  if ("error" in plan) return json({ error: plan.error }, 400);
  return json({ applied: false, ...plan });
};

/** Carries them (apply: true), all or none; without apply it is the dry run. @rule 103.1, 107.2 */
export const carry = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const plan = await carryPlan(ctx, body?.numbers);
  if ("error" in plan) return json({ error: plan.error }, 400);
  if (body?.apply !== true) return json({ applied: false, ...plan });
  const bad = plan.items.filter((i: any) => !i.ok);
  if (bad.length) return json({ error: "Nothing was carried.", problems: bad.map((i: any) => i.why), applied: false, ...plan }, 409);
  const now = nowIso(await clockNow(env));
  const stmts: any[] = [];
  for (const i of plan.items as any[]) {
    // Back to passed with nothing left of the night it was sent back from: no commit and no place in that night's order (enacting reads commit_sha),
    // no reason, no fixes. Its old "returned" notices are renamed (returned-<time>-<id>, so a second carry cannot collide, and marked read and emailed so a stale "returned" notice is never delivered now), not deleted, so tonight's outcome notices (ids outcome-/not-applied-) can be written.
    stmts.push(env.DB.prepare(
      `UPDATE proposals SET status = 'passed', not_applied_reason = NULL, fixes = NULL, commit_sha = NULL, apply_seq = NULL${i.renumber ? ", new_num = ?, draft_head = ?, after_text = ?" : ""} WHERE id = ? AND game_id = ? AND status = 'not_applied'
         AND EXISTS (SELECT 1 FROM days WHERE game_id = ? AND n = ? AND status = 'open' AND ends_at > ?)`,
    ).bind(...(i.renumber ? [i.renumber.to, i.renumber.head, i.renumber.after_text] : []), i.id, game.id, game.id, game.day, now));
    stmts.push(env.DB.prepare("UPDATE notifications SET id = 'returned-' || ? || '-' || id, read_at = COALESCE(read_at, ?), emailed_at = COALESCE(emailed_at, ?) WHERE game_id = ? AND (id = 'not-applied-' || ? OR id LIKE 'outcome-' || ? || '-%') AND EXISTS (SELECT 1 FROM proposals WHERE id = ? AND status = 'passed')").bind(now, now, now, game.id, i.id, i.id, i.id));
    stmts.push(env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, player_id)
       SELECT q.game_id, 'proposal_carried', ?, ?, ?, 'day', q.player_id FROM proposals q WHERE q.id = ? AND q.status = 'passed'`,
    ).bind(carriedLine({ number: i.number, ballotDay: i.day_ballot, renumber: i.renumber ? { from: i.renumber.from, to: i.renumber.to, why: i.renumber.why } : null }), now, game.day, i.id));
  }
  await env.DB.batch(stmts);
  const after = (await env.DB.prepare(`SELECT number, status, new_num FROM proposals WHERE game_id = ? AND number IN (${plan.items.map(() => "?").join(",")}) ORDER BY number`).bind(game.id, ...plan.items.map((i: any) => i.number)).all()).results as any[];
  // The day may have locked between the plan and the write: the guarded UPDATE then changed nothing, so say so instead of reporting a carry.
  if (after.some((r) => r.status !== "passed")) return json({ error: "Not everything was carried (the day locked while this ran).", applied: false, now: after }, 409);
  return json({ applied: true, day: plan.day, items: plan.items, now: after });
};

// ---- landing a proposal after its night (src/lib/landed.js) ---------------------------------------------------------------------------
// Buster, 2026-12-03: History must show how a night's proposal actually turned out after a follow-up. A passed proposal the night sent back (not_applied) that an
// operator then committed to the game's rules (the rule, the tag) becomes `enacted`: what History and the proposals API call applied. Nothing else about the
// row is touched (its reason, decided_at and ballot stay as history); where and how it landed is the `proposal_landed` event's args, which History reads back.
// The operator runs it (scripts/landed-proposal.mjs): dry run first, then --apply. Any day, day open or not: it writes no vote and no night work.

/** What landing each number as `rule` on `tag` would do, in P-number order. `ok: false` rows say why not; `already` ones landed this same way before. @rule 107.2, 107.7 */
async function landedPlan(ctx: Ctx, body: any) {
  const { env } = ctx, game = ctx.data.game!;
  const raw = Array.isArray(body?.numbers) ? body.numbers : [];
  const numbers = [...new Set(raw.map((x: unknown) => Number(String(x).replace(/^P/i, ""))))].sort((a: any, b: any) => a - b) as number[];
  if (!numbers.length || numbers.length > LANDED_MAX || numbers.some((x) => !Number.isInteger(x) || x < 1)) return { error: `Send numbers: 1 to ${LANDED_MAX} proposal numbers.` };
  const problem = landedProblem({ rule: body?.rule, tag: body?.tag, note: body?.note });
  if (problem) return { error: problem };
  const rule = String(body.rule), tag = String(body.tag), note = cleanNote(body.note);
  const book = parseBook(bundleFor(game).bundle.rulesMd);
  const rows = (await env.DB.prepare(
    `SELECT id, number, kind, target, status, day_ballot, new_num, not_applied_reason FROM proposals WHERE game_id = ? AND number IN (${numbers.map(() => "?").join(",")})`,
  ).bind(game.id, ...numbers).all()).results as any[];
  const byNum = new Map(rows.map((r) => [r.number, r]));
  const before = new Map<number, any>();
  for (const e of (await env.DB.prepare("SELECT args FROM events WHERE game_id = ? AND kind = 'proposal_landed' ORDER BY id").bind(game.id).all()).results as any[]) {
    const l = landedFromArgs(e.args);
    if (l) before.set(l.proposal, l);
  }
  return {
    rule, tag, note, items: numbers.map((n) => {
      const r = byNum.get(n), was = before.get(n);
      if (!r) return { number: n, ok: false, why: `P${n} does not exist.` };
      if (r.status === "enacted" && was) {
        return was.rule === rule && was.tag === tag
          ? { number: n, ok: true, already: true, id: r.id, kind: r.kind, rule, tag }
          : { number: n, ok: false, why: `P${n} already landed as rule ${was.rule} on ${was.tag}; it is not landed again as rule ${rule} on ${tag}.` };
      }
      if (r.status !== "not_applied") return { number: n, ok: false, why: `P${n} is ${r.status}, not not_applied: only a proposal that passed and was sent back can be landed.` };
      if (r.kind === "commission" || r.kind === "action") return { number: n, ok: false, why: `P${n} is ${r.kind === "action" ? "an action" : "a commission"}: it has no rule to land as.` };
      // A change to an existing rule landed in that rule (or where it was moved to); only a new rule (add, move) may land under a number other than the one it was drafted with (the night renumbers).
      if (r.kind !== "add" && r.kind !== "move" && !mayLandIn(book, r.target).includes(rule)) return { number: n, ok: false, why: `P${n} changed ${String(r.target).includes(".") ? "clause" : "rule"} ${r.target}, so it landed in rule ${mayLandIn(book, r.target).join(" or ")}, not rule ${rule}.` };
      // The rule must be in the rules that are live (the bundle this Worker runs), unless the change removed it.
      if (r.kind !== "repeal" && book.byNum[rule]?.kind !== "rule") return { number: n, ok: false, why: `P${n}: rule ${rule} is not in the game's rules as they are live now (deploy the rules that hold it first).` };
      return { number: n, ok: true, already: false, id: r.id, kind: r.kind, rule, tag, was: r.not_applied_reason, day_ballot: r.day_ballot, new_num: r.new_num ?? null };
    }),
  };
}

/** @rule 107.2, 107.7 */
export const landed = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const plan = await landedPlan(ctx, body);
  if ("error" in plan) return json({ error: plan.error }, 400);
  if (body?.apply !== true) return json({ applied: false, ...plan });
  const bad = plan.items.filter((i: any) => !i.ok);
  if (bad.length) return json({ error: "Nothing was landed.", problems: bad.map((i: any) => i.why), applied: false, ...plan }, 409);
  const now = nowIso(await clockNow(env)), stmts: any[] = [];
  // All or none even against a racing call (a carry that moved one of them back to passed after the plan): every write below also requires that none of the planned
  // proposals has left not_applied/enacted, so one that moved stops the others' writes too, and the check after the batch then reports it.
  const toLand = (plan.items as any[]).filter((x) => !x.already), allIds = toLand.map((x) => x.id);
  const noneMoved = `NOT EXISTS (SELECT 1 FROM proposals m WHERE m.game_id = ? AND m.id IN (${allIds.map(() => "?").join(",")}) AND m.status NOT IN ('not_applied', 'enacted'))`;
  // The enactment's effects first (the points the game's rule 401 gives the author, the Era check, rule 402), as the night's enactStatements does: each guarded by
  // "still not_applied", which the status UPDATEs below leave, so a re-run pays nothing twice.
  stmts.push(...(await landedEnactStatements(env, game, allIds, await clockNow(env), { sql: noneMoved, binds: [game.id, ...allIds] })));
  for (const i of toLand) {
    // enacted, nothing else: the reason, decided_at (the night it was sent back, so the rule's age is that night's) and ballot day stay. Guarded by its status, so a second
    // call or a racing one changes nothing. A new rule (add, move) takes the number it landed as; rev counts it as enactment does.
    stmts.push(env.DB.prepare(
      `UPDATE proposals SET status = 'enacted', fixes = NULL${i.kind === "add" || i.kind === "move" ? ", new_num = ?" : ""},
         rev = 1 + (SELECT COUNT(*) FROM proposals e WHERE e.game_id = proposals.game_id AND e.status = 'enacted' AND e.kind != 'action'
           AND CAST(CASE WHEN e.kind = 'add' THEN e.new_num ELSE e.target END AS INTEGER) = CAST(CASE WHEN proposals.kind = 'add' THEN ? ELSE proposals.target END AS INTEGER))
       WHERE id = ? AND game_id = ? AND status = 'not_applied' AND ${noneMoved}`,
    ).bind(...(i.kind === "add" || i.kind === "move" ? [i.rule] : []), i.rule, i.id, game.id, game.id, ...allIds));
    // The History line, once per proposal (the guard: it is enacted now and has no landing line yet).
    stmts.push(env.DB.prepare(
      `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
       SELECT q.game_id, 'proposal_landed', ?, ?, ?, ?, 'proposal_landed', json_object('proposal', q.number, 'rule', ?, 'tag', ?, 'note', ?), q.player_id FROM proposals q
       WHERE q.id = ? AND q.status = 'enacted'
         AND NOT EXISTS (SELECT 1 FROM events x WHERE x.game_id = q.game_id AND x.kind = 'proposal_landed' AND json_extract(x.args, '$.proposal') = q.number)`,
    ).bind(landedLine({ number: i.number, ballotDay: i.day_ballot, rule: i.rule, tag: i.tag, note: plan.note, kind: i.kind }), now, game.day || null, game.day ? "day" : null, i.rule, i.tag, plan.note, i.id));
  }
  // Every player is told how it ended, in the same words as History (the night's own notice said "not applied"; it stays, true when it was written).
  const told = (await env.DB.prepare(
    `SELECT q.*, p.display_name AS name FROM proposals q JOIN players p ON p.game_id = q.game_id AND p.id = q.player_id WHERE q.game_id = ? AND q.id IN (${plan.items.filter((x: any) => !x.already).map(() => "?").join(",") || "''"})`,
  ).bind(game.id, ...plan.items.filter((x: any) => !x.already).map((x: any) => x.id)).all()).results as any[];
  for (const r of told) {
    const row = { ...r, status: "enacted", new_num: r.kind === "add" || r.kind === "move" ? plan.rule : r.new_num, landed: { rule: plan.rule, tag: plan.tag, note: plan.note } };
    stmts.push(env.DB.prepare(
      `INSERT OR IGNORE INTO notifications (id, game_id, player_id, kind, body, link, created_at)
       SELECT 'landed-' || ? || '-' || p.id, p.game_id, p.id, 'proposal_outcome', ?, ?, ? FROM players p
       WHERE p.game_id = ? AND EXISTS (SELECT 1 FROM events x WHERE x.game_id = p.game_id AND x.kind = 'proposal_landed' AND json_extract(x.args, '$.proposal') = ?)`,
    ).bind(r.id, outcomeNotice(row, null), noticeLink(game.slug, row, null), now, game.id, r.number));
  }
  if (stmts.length) await env.DB.batch(stmts);
  const after = (await env.DB.prepare(`SELECT number, status, new_num FROM proposals WHERE game_id = ? AND number IN (${plan.items.map(() => "?").join(",")}) ORDER BY number`).bind(game.id, ...plan.items.map((i: any) => i.number)).all()).results as any[];
  // Another call may have moved one between the plan and the write: the guarded UPDATE then changed nothing, so say so instead of reporting a landing.
  if (after.some((r) => r.status !== "enacted")) return json({ error: "Not everything was landed (something changed while this ran).", applied: false, now: after }, 409);
  return json({ applied: true, rule: plan.rule, tag: plan.tag, items: plan.items, now: after });
};

/** One plain sentence in History from the moderator, for what no vote made (an operator's rule commit). Day phase, no player. @rule 107.2 */
export const notice = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const problem = noticeProblem(body?.body);
  if (problem) return json({ error: problem }, 400);
  const text = String(body.body).trim().replace(/\s+/g, " ");
  await env.DB.prepare("INSERT INTO events (game_id, kind, text, created_at, day, phase) SELECT ?, 'moderator_notice', ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM events WHERE game_id = ? AND kind = 'moderator_notice' AND text = ? AND day IS ?)")
    .bind(game.id, text, nowIso(await clockNow(env)), game.day || null, game.day ? "day" : null, game.id, text, game.day || null).run();
  return json({ ok: true, text });
};

// ---- replaying a night's board (rules 107.6, 602.3) ---------------------------------------------------------------------------------
// A night whose board never ran (a rule threw at the deadline, so the night ended with no board changes, rule 107.6) has days.board_at empty for good.
// The operator fixes the rule, then runs that night's board once, now: the same nightBoardStatements the midnight run uses, every statement guarded by
// "the board has not run", the last one setting board_at, so a second call or a racing midnight applies nothing twice.

/** Whether night n's board can be replayed: a past night of a playing game whose board never ran. `problem` is the refusal, with the status to answer it with. @rule 107.6 */
async function replayCheck(ctx: Ctx, raw: unknown): Promise<{ n: number; boardAt: string | null; problem: string | null; status: number }> {
  const game = ctx.data.game!;
  const n = typeof raw === "string" && /^\d{1,6}$/.test(raw) ? Number(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isInteger(n) || n < 1) return { n: 0, boardAt: null, problem: "Name the night to replay: a whole number, 1 or more.", status: 400 };
  if (game.status !== "playing") return { n, boardAt: null, problem: "This game is not playing.", status: 409 };
  if (!game.day || n >= game.day) return { n, boardAt: null, problem: `Night ${n} is not a past night (the game is on day ${game.day || 0}).`, status: 409 };
  // The midnight run is the other writer of the board: while today's day is locked or processing, its night is writing, so the replay waits for the day to open.
  // Locked is what every write gate means by it (rule 107.1): the flags say so OR the clock has passed the day's end, before the cron has caught up.
  const today: any = await ctx.env.DB.prepare("SELECT d.n, d.status, d.ends_at FROM days d WHERE d.game_id = ? AND d.n = ?").bind(game.id, game.day).first();
  if (!today || game.phase !== "open" || isLocked(game, today, await clockNow(ctx.env))) return { n, boardAt: null, problem: "The game is processing a night; replay after it opens.", status: 409 };
  const row: any = await ctx.env.DB.prepare("SELECT board_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!row) return { n, boardAt: null, problem: `There is no day ${n}.`, status: 404 };
  if (row.board_at) return { n, boardAt: row.board_at, problem: `Night ${n}'s board already ran.`, status: 409 };
  return { n, boardAt: null, problem: null, status: 200 };
}

/** The game as night n saw it: its day is n, so what a night rule reads (ctx.day, who is resting, the spellbook, when a ghost may rise) is night n's, not today's. @rule 107.6 */
const atNight = (game: any, n: number) => ({ ...game, day: n });

/** The newest History line of the game: the replay is built from the board as of this line. @rule 107.6 */
async function newestEvent(env: Ctx["env"], gameId: string): Promise<number> {
  const row: any = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM events WHERE game_id = ?").bind(gameId).first();
  return Number(row?.m) || 0;
}

/** The batch's first statement: it fails, and so rolls back the whole batch, when ANY History line of the game came after `seen` (a player's write leaves one in its own batch, and
 * so does a night's board: midnight's, or another replay's) or when today's day is no longer open: its flags say so, or the clock the route read has reached its end (the midnight lock, rule 107.1). It runs before the replay's own lines are
 * inserted (the batch is in order), so those cannot trip it. `abs` of the smallest integer is the SQL error "integer overflow". @rule 107.6 */
const SEEN_CHANGED = /integer overflow/i;
const unchanged = (env: Ctx["env"], gameId: string, seen: number, nowIsoStr: string) => env.DB.prepare(
  `SELECT CASE WHEN EXISTS (SELECT 1 FROM events WHERE game_id = ? AND id > ?)
                 OR NOT EXISTS (SELECT 1 FROM games g WHERE g.id = ? AND g.status = 'playing' AND g.phase = 'open' AND EXISTS (SELECT 1 FROM days d WHERE d.game_id = g.id AND d.n = g.day AND d.status = 'open' AND d.ends_at > ?))
               THEN abs(-9223372036854775807 - 1) ELSE 1 END AS ok`,
).bind(gameId, seen, gameId, nowIsoStr);

/**
 * Reads only: the night state the coming night's board would read now (the day that is open or being processed), for the moderator's night simulation
 * (moderator/night-sim.mjs stateFromModerator). It carries what the public pages cannot: who left which tile today, today's gives, spells, first finders, once-grants.
 * @rule 107.4
 */
export const nightStateRoute = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  if (!game.day) return json({ error: "The game has no day yet." }, 409);
  return json(await nightState(env, game, game.day, await clockNow(env)));
};

/** Reads only: whether night n's board can be replayed and how many statements it would apply (a rule that throws shows here, nothing is written). @rule 107.6, 602.3 */
export const replayBoardDryRun = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const check = await replayCheck(ctx, new URL(ctx.request.url).searchParams.get("day"));
  if (check.status === 400 || check.status === 404) return json({ error: check.problem }, check.status);
  let statements: number | null = null, problem = check.problem;
  const seenEvent = await newestEvent(env, game.id);
  if (!problem) {
    try { const stmts = await nightBoardStatements(env, atNight(game, check.n), check.n, await clockNow(env), { replay: true }); if (!stmts) problem = "This game's rules have no night to run."; else statements = stmts.length; }
    catch (e: any) { problem = `A rule failed: ${e?.message || e}`; }
  }
  return json({ applied: false, day: check.n, board_at: check.boardAt, game_day: game.day, can_run: !problem, problem, statements, seen_event: seenEvent });
};

/** Runs night n's board now, History first. A rule that throws answers 500 and writes nothing. @rule 107.6, 602.3 */
export const replayBoard = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const check = await replayCheck(ctx, body?.day);
  if (check.problem) return json({ error: check.problem, applied: false, board_at: check.boardAt }, check.status);
  const n = check.n, nowMs = await clockNow(env), now = nowIso(nowMs);
  // The board is read now and written in one batch, while players may still be moving, giving and writing (the day is open). Every player write leaves a day-phase
  // History line in its own batch, and a night's board leaves night-phase ones, so the batch starts with a check that no line of any kind came after this read and that today's day
  // is still open (a midnight that began meanwhile); if not, the whole batch rolls back (409), and the operator runs it again.
  // `seen_event` (the dry run's) pins the read to the board the operator was shown; without it, the newest line as of now.
  const seen = Number.isInteger(body?.seen_event) && body.seen_event >= 0 ? body.seen_event : await newestEvent(env, game.id);
  let stmts: any[] | null;
  try { stmts = await nightBoardStatements(env, atNight(game, n), n, nowMs, { replay: true }); }
  catch (e: any) { return json({ error: `Night ${n}'s board did not run: ${e?.message || e}`, applied: false }, 500); }
  if (!stmts) return json({ error: "This game's rules have no night to run.", applied: false }, 409);
  const seq: any = await env.DB.prepare("SELECT COALESCE(MAX(night_seq), 0) AS m FROM events WHERE game_id = ? AND day = ?").bind(game.id, n).first();
  // The History line takes the first place in the night's order, so the lines the board writes read after it; it carries the board's own guard, so a racing run writes nothing.
  const line = env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, night_seq)
     SELECT ?, 'moderator_notice', ?, ?, ?, 'night', ${NEXT_NIGHT_SEQ} WHERE ${BOARD_OPEN}`,
  ).bind(game.id, `Night ${n}'s board didn't run on time. The moderator ran it now.`, now, n, game.id, n, game.id, n, game.id);
  try { await env.DB.batch([unchanged(env, game.id, seen, now), line, ...stmts]); }
  catch (e: any) {
    if (SEEN_CHANGED.test(String(e?.message || e) + String(e?.cause?.message || ""))) return json({ error: "The board changed while replaying; run it again.", applied: false }, 409);
    return json({ error: `Night ${n}'s board did not run: ${e?.message || e}`, applied: false }, 500);
  }
  const after: any = await env.DB.prepare("SELECT board_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, n).first();
  if (!after?.board_at) return json({ error: `Night ${n}'s board was not applied (the game changed while this ran).`, applied: false }, 409);
  const history = (await env.DB.prepare("SELECT text FROM events WHERE game_id = ? AND day = ? AND night_seq > ? ORDER BY night_seq").bind(game.id, n, seq?.m ?? 0).all()).results as any[];
  return json({ applied: true, day: n, board_at: after.board_at, statements: stmts.length, history: history.map((h) => h.text) });
};

// ---- escalations (rule 106.4) -------------------------------------------------------------------------------------------------------
// The Mac mini's job polls these (the Worker can't reach it). Player text goes out through GET /escalations ONLY for an escalated turn or
// ticket and only to the bearer-token holder; the job puts it in a tool-less model call as fenced data and posts one plain-text answer back.
const ANSWER_MAX = 2000, THREAD_SHOWN = 30;
/** @rule 106.4 */
const asId = (raw: string) => (/^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null);

const PAGE = 50;
/** The `?after=<id>` of a list page: 0 when absent, "bad" when not a whole id. @rule 106.4 */
const afterOf = (ctx: Ctx): number | "bad" => {
  const raw = new URL(ctx.request.url).searchParams.get("after");
  if (raw === null) return 0;
  return /^\d{1,9}$/.test(raw) ? Number(raw) : "bad";
};

/** The items for a page of escalation rows: each with its ticket's thread or the one escalated chat turn. `drafts`: a chat turn also carries
 * the draft its reply showed (rulings only, 106.5). @rule 106.4, 106.5 */
async function escalationItems(env: Ctx["env"], game: any, open: any[], drafts = false) {
  const items: any[] = [];
  // what the catalog holds and what open commissions make (rules 701.4, 703.4), so an answer about "the Flower" is about the one that is there; no drafts (they are private)
  const entries = open.length ? await publicEntriesFor(env, game) : null;
  for (const e of open) {
    const base = { id: e.id, agent: e.agent, category: e.category, reason: e.reason, player: e.player, created_at: e.created_at, delivered_at: e.delivered_at, entries };
    if (e.ticket_id) {
      const t: any = await env.DB.prepare("SELECT number, title, brief, state, makes, estimate, price, price_reason FROM tickets WHERE id = ?").bind(e.ticket_id).first();
      const posts = ((await env.DB.prepare(
        `SELECT x.id, x.author_kind, x.body, x.at, p.display_name AS name FROM ticket_posts x LEFT JOIN players p ON p.game_id = x.game_id AND p.id = x.player_id WHERE x.ticket_id = ? ORDER BY x.id DESC LIMIT ${THREAD_SHOWN}`,
      ).bind(e.ticket_id).all()).results as any[]).reverse().map((x) => ({ id: x.id, author: x.author_kind, by: x.author_kind === "player" ? x.name : x.author_kind, body: x.body, at: x.at }));
      items.push({ ...base, where: "ticket", ticket: t ? { number: t.number, title: t.title, brief: t.brief, state: t.state, makes: JSON.parse(t.makes || "[]"), estimate: t.estimate, price: t.price, price_reason: t.price_reason } : null, posts });
    } else {
      // a private chat: ONLY the escalated turn (the player's message and Gremlin's answer to it), never the rest of the history
      const m: any = await env.DB.prepare("SELECT c.id, c.body, c.player_id, t.number AS ticket_number FROM chat_messages c LEFT JOIN tickets t ON t.id = c.ticket_id WHERE c.id = ? AND c.game_id = ?").bind(e.chat_message_id, game.id).first();
      // his answer to THAT message, by the `turn` he stored on it (the first agent line after it can belong to another turn when two tabs overlap); none found = no reply shown
      const reply: any = m ? await env.DB.prepare("SELECT body, proposal_id FROM chat_messages WHERE game_id = ? AND player_id = ? AND agent = (SELECT agent FROM chat_messages WHERE id = ?) AND role = 'agent' AND json_extract(meta, '$.turn') = ? ORDER BY id LIMIT 1").bind(game.id, m.player_id, m.id, m.id).first() : null;
      // the draft his reply showed (the slip under it), with who drafted its text: never the player's words, which are the turn's message
      const d: any = drafts && reply?.proposal_id ? await env.DB.prepare("SELECT number, status, kind, target, draft_head, before_text, after_text, drafted_by FROM proposals WHERE id = ? AND game_id = ?").bind(reply.proposal_id, game.id).first() : null;
      const draft = d ? { number: d.number ?? null, status: d.status, kind: d.kind, target: d.target, head: d.draft_head, before_text: d.before_text, after_text: d.after_text, drafted_by: d.drafted_by } : undefined;
      items.push({ ...base, where: "chat", ticket_number: m?.ticket_number ?? null, turn: m ? { message: m.body, reply: reply?.body ?? null, ...(draft ? { draft } : {}) } : null });
    }
  }
  return items;
}

/** One page of escalations (rows with the filter `where`, which is fixed text, never input), 50 at a time after id `after`. @rule 106.4 */
async function escalationPage(ctx: Ctx, where: string, drafts = false) {
  const { env } = ctx;
  const game = ctx.data.game!;
  const after = afterOf(ctx);
  if (after === "bad") return json({ error: "Bad after." }, 400);
  const rows = (await env.DB.prepare(
    `SELECT e.id, e.agent, e.category, e.reason, e.ticket_id, e.chat_message_id, e.created_at, e.delivered_at, p.display_name AS player
     FROM escalations e JOIN players p ON p.game_id = e.game_id AND p.id = e.player_id WHERE e.game_id = ? AND e.id > ? AND ${where} ORDER BY e.id LIMIT ${PAGE + 1}`,
  ).bind(game.id, after).all()).results as any[];
  const more = rows.length > PAGE;
  const open = more ? rows.slice(0, PAGE) : rows;
  return { items: await escalationItems(env, game, open, drafts), next: more ? open[open.length - 1].id : null, game };
}

/** @rule 106.4, 106.7 */
export const escalations = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const page = await escalationPage(ctx, "e.answered_at IS NULL AND e.ruling_owed_at IS NULL");
  if (page instanceof Response) return page;
  const { items, next, game } = page;
  // the notification: only for escalations not yet delivered, built from category and ticket number alone
  const fresh = items.filter((i) => !i.delivered_at).map((i) => ({ id: i.id, agent: i.agent, category: i.category, ticket: i.where === "ticket" ? i.ticket?.number ?? null : null }));
  const spend = await monthSpend(ctx.env, game, timeZoneOf(game), await clockNow(ctx.env));
  return json({ escalations: items, next, month: { spent_micro: spend.spent, budget_micro: spend.budget, over: spend.over }, notification: fresh.length ? { ids: fresh.map((f) => f.id), text: notificationText(game, fresh) } : null });
};

/** The escalations whose ruling is owed: answered with the holding line, waiting for the night. @rule 106.5 */
export const rulings = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const page = await escalationPage(ctx, "e.ruling_owed_at IS NOT NULL AND e.answered_at IS NULL", true);
  if (page instanceof Response) return page;
  // Who drafted the rulebook's text: every enacted change to it, in the order applied (the last one on a clause is the text it has now): by the night it was enacted (decided_at), not its ballot, since a carried proposal is enacted a night after the ballot it passed on.
  const enacted = ((await ctx.env.DB.prepare("SELECT number, day_ballot AS day, kind, scope, target, new_num, drafted_by FROM proposals WHERE game_id = ? AND status = 'enacted' AND kind NOT IN ('commission', 'action') ORDER BY decided_at, apply_seq, number").bind(ctx.data.game!.id).all()).results as any[])
    .map((r) => ({ number: r.number, day: r.day, kind: r.kind, scope: r.scope, target: r.target, new_num: r.new_num ?? null, drafted_by: r.drafted_by }));
  return json({ rulings: page.items, next: page.next, enacted });
};

/** @rule 106.4 */
export const delivered = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const id = asId(ctx.params.id);
  if (id === null) return json({ error: "Bad escalation." }, 400);
  const res = await ctx.env.DB.prepare("UPDATE escalations SET delivered_at = ? WHERE id = ? AND game_id = ? AND delivered_at IS NULL AND answered_at IS NULL").bind(nowIso(await clockNow(ctx.env)), id, ctx.data.game!.id).run();
  return json({ ok: true, marked: (res?.meta?.changes ?? 0) > 0 });
};

/** What the operator script would keep: the open tickets past Draft whose entries have drawings and keep none. Reads only. @rule 801.2 */
export const unkeptDrawings = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  return json({ tickets: await unkeptTickets(ctx.env, ctx.data.game!) });
};

/** Keeps the newest drawing of each such entry (keepNewest), once; the answer lists what each entry kept. @rule 801.2 */
export const keepDrawings = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const game = ctx.data.game!, nowMs = await clockNow(ctx.env), results: any[] = [];
  const rows = ((await ctx.env.DB.prepare(`SELECT * FROM tickets WHERE game_id = ? AND state IN (${KEEP_STATES.map(() => "?").join(", ")}) ORDER BY number`).bind(game.id, ...KEEP_STATES).all()).results ?? []) as any[];
  for (const t of rows) for (const r of await keepNewest(ctx.env, game, t, nowMs)) results.push({ ticket: `W${t.number}`, ...r });
  return json({ kept: results });
};

/** Draws one catalog entry that has no drawing (the night's catalog-art pass, scripts/catalog-art.mjs): src/lib/catalog-art.ts. @rule 701.6 */
export const catalogArtRoute = async (ctx: Ctx) => (await authorized(ctx)) ? catalogArt(ctx) : unauthorized();
/** The size class of an already drawn entry (`scripts/catalog-art.mjs --classify`): src/lib/catalog-art.ts. @rule 701.6 */
export const catalogClassifyRoute = async (ctx: Ctx) => (await authorized(ctx)) ? catalogClassify(ctx) : unauthorized();
/** The stored picture of a drawn catalog entry, for looking at it before it is committed. @rule 701.6 */
export const catalogArtPictureRoute = async (ctx: Ctx) => (await authorized(ctx)) ? catalogArtPicture(ctx, String(ctx.params.id ?? "")) : unauthorized();

/** The most drawings one cut-drawings call cuts: a cut is about 0.3 s of CPU in a Worker, so a request stays far inside its limit. */
const CUT_BATCH = 10;

/** Every drawing that should have a cut and its state (null: not cut), by kind, for the operator script. `?drafts=1` adds open Drafts. Reads only. @rule 801.5 */
export const uncutDrawings = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  return json({ drawings: await cutCandidates(ctx.env, ctx.data.game!, new URL(ctx.request.url).searchParams.get("drafts") === "1") });
};

/** Cuts up to CUT_BATCH of the listed drawings (their kind is the server's, from the catalog or the ticket, never the caller's). Idempotent. @rule 801.5 */
export const cutDrawings = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const body = await readJson(ctx.request), hashes = Array.isArray(body?.hashes) ? body.hashes.map(String) : [];
  if (!hashes.length || hashes.length > CUT_BATCH) return json({ error: `Send 1 to ${CUT_BATCH} hashes.` }, 400);
  const known = new Map((await cutCandidates(ctx.env, ctx.data.game!, body?.drafts === true)).map((c) => [c.hash, c]));
  const results = [];
  for (const h of hashes) {
    const c = known.get(h);
    if (!c) { results.push({ hash: h, state: "unknown" }); continue; }
    const r = await ensureCut(ctx.env, h, c.kind);
    results.push({ hash: h, state: r.state, cleared: r.cleared ?? null, figure: r.figure ?? null });
  }
  return json({ cut: results });
};

/** Takes the cuts of the listed drawings away (the script's --undo): rows and pictures, never the originals. @rule 801.5 */
export const uncutDrawingsUndo = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const body = await readJson(ctx.request), hashes = Array.isArray(body?.hashes) ? body.hashes.map(String) : [];
  if (!hashes.length || hashes.length > 50) return json({ error: "Send 1 to 50 hashes." }, 400);
  const known = new Set((await cutCandidates(ctx.env, ctx.data.game!, true)).map((c) => c.hash));
  // a drawing only another game's catalog.json names has no art_refs row there: it is kept too
  const keep = new Set<string>();
  for (const o of ((await ctx.env.DB.prepare("SELECT slug FROM games WHERE id != ?").bind(ctx.data.game!.id).all()).results ?? []) as any[])
    for (const e of catalogFor(o).entries as any[]) for (const d of e.art?.saved ?? []) if (typeof d?.key === "string") keep.add(d.key);
  return json({ removed: await uncut(ctx.env, hashes.filter((h: string) => known.has(h)), ctx.data.game!.id, keep) });
};

/** The usage the job reports for its model call, checked: known fields, whole non-negative numbers. @rule 106.7 */
function readUsage(u: any): { model: string; usage: any; ms: number } | null | "bad" {
  if (u === undefined || u === null) return null;
  if (typeof u !== "object" || Array.isArray(u)) return "bad";
  const num = (x: any) => (x === undefined ? 0 : Number.isInteger(x) && x >= 0 && x <= 10_000_000 ? x : NaN);
  const model = typeof u.model === "string" && Object.hasOwn(PRICES, u.model) ? u.model : null;
  const usage = { input_tokens: num(u.input_tokens), output_tokens: num(u.output_tokens), cache_creation_input_tokens: num(u.cache_creation_input_tokens), cache_read_input_tokens: num(u.cache_read_input_tokens) };
  const ms = num(u.ms);
  if (!model || Object.values(usage).some(Number.isNaN) || Number.isNaN(ms) || Object.keys(u).some((k) => !["model", "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "ms"].includes(k))) return "bad";
  return { model, usage, ms };
}

/** Chalant's line where the question was asked: a thread post or a private chat line. Inserts only when the statement before it changed a row. @rule 106.4 */
function postStatement(env: Ctx["env"], game: any, e: any, text: string, now: string, nowMs: number) {
  return e.ticket_id
    ? env.DB.prepare("INSERT INTO ticket_posts (ticket_id, game_id, author_kind, player_id, body, at) SELECT ?, ?, 'chalant', NULL, ?, ? WHERE changes() > 0").bind(e.ticket_id, game.id, text, now)
    : env.DB.prepare("INSERT INTO chat_messages (game_id, player_id, agent, local_date, day, role, body, ticket_id, at) SELECT ?, ?, (SELECT agent FROM chat_messages WHERE id = ?), ?, ?, 'chalant', ?, (SELECT ticket_id FROM chat_messages WHERE id = ?), ? WHERE changes() > 0")
      .bind(game.id, e.player_id, e.chat_message_id, localDate(timeZoneOf(game), nowMs), game.day || null, text, e.chat_message_id, now);
}

/** @rule 106.4 */
export const answer = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const id = asId(ctx.params.id);
  if (id === null) return json({ error: "Bad escalation." }, 400);
  const body = await readJson(ctx.request);
  // plain text only: a body and, optionally, the call's usage; no fields, no state, no markup
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => k !== "body" && k !== "usage" && k !== "ruling")) return json({ error: "Send {body} and nothing else (and optionally {usage, ruling: true})." }, 400);
  if ("ruling" in body && body.ruling !== true) return json({ error: "ruling is true or absent." }, 400);
  const ruling = body.ruling === true;
  const text = typeof body.body === "string" ? body.body.replace(/\r\n?/g, "\n").trim() : "";
  if (!text || text.length > ANSWER_MAX) return json({ error: `An answer is 1 to ${ANSWER_MAX} characters of plain text.` }, 400);
  if (/[<>]/.test(text)) return json({ error: "An answer is plain text: no markup." }, 400);
  const u = readUsage(body.usage);
  if (u === "bad") return json({ error: "usage is {model, input_tokens, output_tokens, cache_creation_input_tokens?, cache_read_input_tokens?, ms?} with whole numbers." }, 400);
  const e: any = await env.DB.prepare("SELECT * FROM escalations WHERE id = ? AND game_id = ?").bind(id, game.id).first();
  if (!e) return json({ error: "No such escalation." }, 404);
  if (e.answered_at || e.ruling_owed_at) return json({ error: "Already answered." }, 409);
  const nowMs = await clockNow(env);
  const now = nowIso(nowMs);
  // The mark and the post go in as one batch: the post goes in only if THIS request's UPDATE took the open row (changes() is that statement's), so
  // two answers racing post once. A ruling marks the ruling owed instead of the answer: the escalation stays open (rule 106.5).
  const mark = ruling
    ? env.DB.prepare("UPDATE escalations SET ruling_owed_at = ? WHERE id = ? AND game_id = ? AND answered_at IS NULL AND ruling_owed_at IS NULL").bind(now, id, game.id)
    : env.DB.prepare("UPDATE escalations SET answered_at = ? WHERE id = ? AND game_id = ? AND answered_at IS NULL AND ruling_owed_at IS NULL").bind(now, id, game.id);
  const res = await env.DB.batch([mark, postStatement(env, game, e, text, now, nowMs)]);
  if (!((res[0] as any)?.meta?.changes > 0)) return json({ error: "Already answered." }, 409);
  if (u) await logCall(env, game, timeZoneOf(game), nowMs, { player_id: e.player_id, agent: "chalant", purpose: "escalation", model: u.model, outcome: "ok", usage: u.usage, ms: u.ms });
  return json({ ok: true, where: e.ticket_id ? "ticket" : "chat", ...(ruling ? { ruling: "owed" } : {}) });
};

const RULING_PATH = /^rulings\/\d{1,6}-\d{1,3}\.md$/;
const RULE_REF = /^\d{3}(\.\d{1,2})?$/;
const QUESTION_MAX = 300;

// POST /api/moderator/escalations/:id/ruled {body, path, question, relies_on}: the ruling the night made, posted where the question was asked, closing the escalation.
// `question` (the moderator's restatement) and `relies_on` (rule numbers) are kept with it for History, which shows them with the ruling's text (rule 106.5).
/** @rule 106.5, 403.1, 404.2 */
export const ruled = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx;
  const game = ctx.data.game!;
  const id = asId(ctx.params.id);
  if (id === null) return json({ error: "Bad escalation." }, 400);
  const body = await readJson(ctx.request);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => !["body", "path", "question", "relies_on", "ending"].includes(k))) return json({ error: "Send {body, path, question, relies_on} and nothing else (and ending, when the ruling finds play impossible)." }, 400);
  const text = typeof body.body === "string" ? body.body.replace(/\r\n?/g, "\n").trim() : "";
  if (!text || text.length > ANSWER_MAX) return json({ error: `A ruling is 1 to ${ANSWER_MAX} characters of plain text.` }, 400);
  if (/[<>]/.test(text)) return json({ error: "A ruling is plain text: no markup." }, 400);
  if (typeof body.path !== "string" || !RULING_PATH.test(body.path)) return json({ error: "path is rulings/<day>-<n>.md." }, 400);
  const question = typeof body.question === "string" ? body.question.replace(/\s+/g, " ").trim() : "";
  if (!question || question.length > QUESTION_MAX || /[<>]/.test(question)) return json({ error: `question is 1 to ${QUESTION_MAX} characters of plain text.` }, 400);
  const relies = body.relies_on;
  if (!Array.isArray(relies) || !relies.length || relies.length > 12 || relies.some((r) => typeof r !== "string" || !RULE_REF.test(r))) return json({ error: "relies_on is 1 to 12 rule numbers." }, 400);
  // Paradox (rules 403.1, 404.2): a ruling that finds play impossible names the living player who wins, by color; posting it ends the game.
  let winner: any = null;
  if (body.ending !== undefined) {
    if (!body.ending || body.ending.kind !== "paradox" || typeof body.ending.player !== "string") return json({ error: "ending is {kind: \"paradox\", player: <the winner's color>}." }, 400);
    winner = await env.DB.prepare("SELECT id, display_name FROM players WHERE game_id = ? AND color = ? AND dead_day IS NULL").bind(game.id, body.ending.player).first();
    if (!winner) return json({ error: "Paradox is won by a living player: name one by color." }, 400);
  }
  const e: any = await env.DB.prepare("SELECT * FROM escalations WHERE id = ? AND game_id = ?").bind(id, game.id).first();
  if (!e) return json({ error: "No such escalation." }, 404);
  if (!e.ruling_owed_at || e.answered_at) return json({ error: e.answered_at ? "Already ruled." : "No ruling is owed on this." }, 409);
  const nowMs = await clockNow(env);
  const now = nowIso(nowMs);
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE escalations SET answered_at = ?, ruling_path = ?, ruling_question = ?, ruling_relies_on = ?, ruling_text = ? WHERE id = ? AND game_id = ? AND ruling_owed_at IS NOT NULL AND answered_at IS NULL").bind(now, body.path, question, JSON.stringify(relies), text, id, game.id),
    postStatement(env, game, e, text, now, nowMs),
    ...(winner ? endGameStatements(env, game, game.day, { ending: "paradox", player: winner.id, reason: "play became impossible" }, winner.display_name, now,
      "EXISTS (SELECT 1 FROM escalations WHERE id = ? AND game_id = ? AND ruling_path = ? AND answered_at = ?)", [id, game.id, body.path, now]) : []),
  ]);
  if (!((res[0] as any)?.meta?.changes > 0)) return json({ error: "Already ruled." }, 409);
  return json({ ok: true, where: e.ticket_id ? "ticket" : "chat" });
};

// The operator's one-time grant of an item to every player (Buster, 2026-11-27: "To start give every player 1 flower"): not a rule and not code that runs on its
// own. A grant id names it, so running it twice grants once (item_moves' unique index on (game, grant id, player)). The plan (GET) says who would get it; the grant (POST) writes it.
/** @rule 704.1 */
async function grantPlan(ctx: Ctx, q: { entry?: unknown; count?: unknown; grant?: unknown }) {
  const game = ctx.data.game!;
  const entry = typeof q.entry === "string" ? q.entry : "", grant = typeof q.grant === "string" ? q.grant : "";
  const count = Number(q.count);
  const item = itemEntriesOf(game).find((e) => e.id === entry);
  if (!item) return { error: "No such item in the catalog." as const };
  if (!Number.isInteger(count) || count < 1 || count > 99) return { error: "count is a whole number from 1 to 99." as const };
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(grant)) return { error: "grant is a short id (letters, digits, . _ -) that names this grant, so it happens once." as const };
  const players = ((await ctx.env.DB.prepare(
    `SELECT p.id, p.display_name AS name, p.color,
            EXISTS (SELECT 1 FROM item_moves m WHERE m.game_id = p.game_id AND m.grant_id = ? AND m.player_id = p.id) AS done
     FROM players p WHERE p.game_id = ? ORDER BY p.turn_order`,
  ).bind(grant, game.id).all()).results ?? []) as any[];
  return { item, count, grant, players };
}

/** What the grant would do: each player and whether they already have it. Reads only. @rule 704.1 */
export const grantItemsPlan = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const u = new URL(ctx.request.url);
  const plan = await grantPlan(ctx, { entry: u.searchParams.get("entry"), count: u.searchParams.get("count"), grant: u.searchParams.get("grant") });
  if ("error" in plan) return json({ error: plan.error }, 400);
  return json({ entry: plan.item.id, name: plan.item.name, count: plan.count, grant: plan.grant, players: plan.players.map((p) => ({ name: p.name, color: p.color, already: !!p.done })) });
};

/** Grants the item to every player who has not had this grant, one batch per player (a second run grants nobody). @rule 704.1 */
export const grantItems = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const body = await readJson(ctx.request);
  const plan = await grantPlan(ctx, body ?? {});
  if ("error" in plan) return json({ error: plan.error }, 400);
  const game = ctx.data.game!, now = nowIso(await clockNow(ctx.env)), granted: string[] = [], already: string[] = [];
  for (const p of plan.players) {
    if (p.done) { already.push(p.name); continue; }
    try {
      await ctx.env.DB.batch(grantStatements(ctx.env, game, p.id, plan.item, plan.count, { now, grantId: plan.grant }));
      granted.push(p.name);
    } catch (e: any) {
      if (/UNIQUE constraint failed/i.test(String(e?.message || e) + String(e?.cause?.message || ""))) { already.push(p.name); continue; }   // a racing run got there first
      throw e;
    }
  }
  return json({ ok: true, granted, already });
};

// ---- replaying one logged action (rules 601.3, 603.2; Buster, 2026-12-08: "kill the blob for me") ------------------------------------------------------
// A strike the rules of its day could not carry out (a strike could not take a creature's last heart, 605.1) was logged, spent the player's punch and changed nothing. When the rules change, the operator
// applies that one action again under the rules as they stand now: the rules' afterAction runs for it with the player placed where they stood when they acted (no actionAllowed: it was allowed when it was
// taken), its effects land in one batch after one History line. The line is a moderator notice (never a `creature_struck`/`player_struck` line), so the day's strike count, which every once-a-day
// limit reads (rule 601.2's ctx.today.strikes), is not touched: no new punch. The line also is the key: its args name the action, so a second apply finds it and is refused (409).
/** The History lines a logged strike is: kind -> the action the rules' afterAction is asked about. @rule 601.3 */
const STRIKE_KINDS: Record<string, string> = { creature_struck: "strike", player_struck: "strike_player" };
const STRIKE_KINDS_SQL = "('creature_struck', 'player_struck')";
const REPLAYED = "kind = 'moderator_notice' AND template = 'actionReplayed' AND json_extract(args, '$.action') = ?";

/** The actor's place when they acted cannot be read from History. @rule 504.2 */
class NoPosition extends Error {}

/** What a replay of one logged action would do, or why it cannot. Reads only. @rule 601.3 */
async function replayActionPlan(ctx: Ctx, raw: unknown) {
  const { env } = ctx, game = ctx.data.game!;
  const id = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : typeof raw === "number" && Number.isSafeInteger(raw) ? raw : NaN;
  if (!Number.isInteger(id) || id < 1) return { status: 400, error: "Name the action: its History id, a whole number, 1 or more." };
  const ev: any = await env.DB.prepare(`SELECT id, kind, args, day, created_at, player_id FROM events WHERE game_id = ? AND id = ? AND kind IN ${STRIKE_KINDS_SQL} AND player_id IS NOT NULL`).bind(game.id, id).first();
  if (!ev) return { status: 404, error: "That History line is not a logged strike of this game." };
  const args = JSON.parse(ev.args || "{}"), kind = STRIKE_KINDS[ev.kind];
  if (kind === "strike" ? !Number.isSafeInteger(args.creature) : typeof args.target !== "string") return { status: 404, error: "That History line is not a logged strike of this game." };   // an old line with no creature or target in its args
  // The History watermark is read BEFORE the actor: a death that lands after it is a line past `seen`, which the batch's unchanged guard refuses; read after, it could show in `seen` while the actor still reads as living.
  const nowMs = await clockNow(env), seen = await newestEvent(env, game.id);
  const actor: any = await env.DB.prepare("SELECT id, display_name, color, dead_day FROM players WHERE game_id = ? AND id = ?").bind(game.id, ev.player_id).first();
  const replayed = !!(await env.DB.prepare(`SELECT 1 AS x FROM events WHERE game_id = ? AND ${REPLAYED}`).bind(game.id, id).first());
  let targetName = "?", problem: string | null = null, effects: any[] = [], line: string | null = null;
  const action: any = kind === "strike" ? { kind, creature: args.creature } : { kind, target: args.target };
  if (kind === "strike") {
    const c: any = await env.DB.prepare("SELECT entry_id, gone_day FROM creatures WHERE game_id = ? AND id = ?").bind(game.id, args.creature).first();
    targetName = c ? ((bundleFor(game).bundle as any).catalog ?? []).find((e: any) => e.id === c.entry_id)?.name ?? c.entry_id : "a creature";
    if (!c || c.gone_day !== null) problem = "The creature is no longer on the board.";
  } else {
    const t: any = await env.DB.prepare("SELECT display_name, dead_day FROM players WHERE game_id = ? AND id = ?").bind(game.id, args.target).first();
    targetName = t?.display_name ?? "a player";
    if (!t || t.dead_day != null) problem = "The player who was struck is not living.";
  }
  if (!actor || actor.dead_day != null) problem = "The player who struck is not living.";
  const today: any = game.day ? await env.DB.prepare("SELECT status, ends_at FROM days WHERE game_id = ? AND n = ?").bind(game.id, game.day).first() : null;
  if (!problem && (game.status !== "playing" || game.phase !== "open" || !today || isLocked(game, today, nowMs))) problem = "The game is processing a night; apply after it opens.";
  let statements: any[] = [], placed: { x: number; y: number; z: number } | null = null;
  if (replayed) problem = "This action was already replayed; it is applied once.";
  else if (!problem) {
    try {
      // The actor is placed where they stood when they acted (their newest move line before the action's own line); everyone else is where they are now. Never the actor's current position.
      placed = await positionBefore(env, game.id, actor.id, id);
      if (!placed) throw new NoPosition();
      const bctx = await boardContext(env, game, { moved: false, gave: false, given: await loadGiven(env, game.id, actor.id, game.day) }, { ref: actor.id, ...placed });
      const names = new Map<string, string>(bctx.players.map((p: any) => [p.ref, ""]));
      for (const r of ((await env.DB.prepare("SELECT id, display_name FROM players WHERE game_id = ?").bind(game.id).all()).results ?? []) as any[]) names.set(r.id, r.display_name);
      const raw = rulesFor(game).afterAction(bctx, { ref: actor.id }, action);   // evaluated ONCE: the statements are built from this same list
      effects = raw.map((e: any) => ("player" in e ? { ...e, name: names.get(e.player) ?? e.player } : e));
      statements = afterActionStatements(env, game, bctx, { ref: actor.id }, action, nowIso(nowMs), raw);
    } catch (e: any) {
      if (e instanceof NoPosition) problem = `Where ${actor.display_name} stood when they struck cannot be found in History (no move line before it), so it cannot be replayed from the right place.`;
      else if (e instanceof RuleError) return { status: 500, error: `A rule failed: ${e.message}` };
      else throw e;
    }
  }
  const md = new Intl.DateTimeFormat("en-CA", { timeZone: timeZoneOf(game), month: "2-digit", day: "2-digit" }).format(nowMs);
  if (!problem || replayed) line = `The moderator applied ${actor?.display_name ?? "a player"}'s ${kind === "strike" ? "strike at" : "strike of"} ${targetName} again under today's rules (moderator ruling, ${md}).`;
  return { status: 200, id, ev, actor, kind, targetName, effects, statements, problem, replayed, line, seen, nowMs, placed };
}

/** A player's recent logged strikes (newest first), and each one's id. @rule 601.3 */
async function replayActionList(ctx: Ctx, name: string) {
  const { env } = ctx, game = ctx.data.game!;
  const p: any = await env.DB.prepare("SELECT id, display_name FROM players WHERE game_id = ? AND lower(display_name) = lower(?)").bind(game.id, name).first();
  if (!p) return json({ error: `No player named ${name}.` }, 404);
  const rows = ((await env.DB.prepare(
    `SELECT e.id, e.kind, e.args, e.day, e.created_at, EXISTS (SELECT 1 FROM events r WHERE r.game_id = e.game_id AND r.${REPLAYED.replace(/\?/, "e.id")}) AS replayed
     FROM events e WHERE e.game_id = ? AND e.player_id = ? AND e.kind IN ${STRIKE_KINDS_SQL} ORDER BY e.id DESC LIMIT 20`,
  ).bind(game.id, p.id).all()).results ?? []) as any[];
  const catalog = (bundleFor(game).bundle as any).catalog ?? [];
  const actions = [];
  for (const r of rows) {
    const a = JSON.parse(r.args || "{}");
    let target: string;
    if (r.kind === "creature_struck") {
      const c: any = Number.isSafeInteger(a.creature) ? await env.DB.prepare("SELECT entry_id FROM creatures WHERE game_id = ? AND id = ?").bind(game.id, a.creature).first() : null;
      target = catalog.find((e: any) => e.id === c?.entry_id)?.name ?? "a creature";
    } else target = typeof a.target === "string" ? ((await env.DB.prepare("SELECT display_name FROM players WHERE game_id = ? AND id = ?").bind(game.id, a.target).first()) as any)?.display_name ?? "a player" : "a player";
    actions.push({ id: r.id, kind: STRIKE_KINDS[r.kind], by: p.display_name, target, day: r.day, at: r.created_at, already_replayed: !!r.replayed });
  }
  return json({ player: p.display_name, actions });
}

/** Reads only: `?list=<player>` finds the ids; `?action=<id>` says what replaying that action would do under today's rules. @rule 601.3 */
export const replayActionDryRun = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const q = new URL(ctx.request.url).searchParams;
  if (q.get("list")) return replayActionList(ctx, q.get("list")!);
  const plan: any = await replayActionPlan(ctx, q.get("action"));
  if (plan.status !== 200) return json({ error: plan.error }, plan.status);
  const { ev, actor, kind, targetName } = plan;
  return json({
    action: { id: plan.id, kind, by: actor?.display_name ?? null, by_id: ev.player_id, target: targetName, day: ev.day, at: ev.created_at },
    acting: `${actor?.display_name ?? "The player"} is placed where they stood when they struck (${plan.placed ? tileLabel(plan.placed.x, plan.placed.y, plan.placed.z) : "not found in History"}); everyone else is where they are now, on today's board.`,
    effects: plan.effects, statements: plan.statements.length, line: plan.line, already_replayed: plan.replayed, can_apply: !plan.problem, problem: plan.problem, seen_event: plan.seen,
  });
};

/** Applies one logged action again, once: History first, then the rules' effects, in one batch; no new punch. 409 when already replayed, the creature is gone or the actor is not living. @rule 601.3 */
export const replayAction = async (ctx: Ctx) => {
  if (!(await authorized(ctx))) return unauthorized();
  const { env } = ctx, game = ctx.data.game!;
  const body = await readJson(ctx.request);
  const plan: any = await replayActionPlan(ctx, body?.action);
  if (plan.status !== 200) return json({ error: plan.error, applied: false }, plan.status);
  if (plan.problem) return json({ error: plan.problem, applied: false }, 409);
  // The batch is guarded like the board's replay: it rolls back (409) when any History line came after the one the operator saw, or the day is no longer open; and the line itself
  // refuses when an equal replay line exists, so two racing applies write one.
  const seen = Number.isInteger(body?.seen_event) && body.seen_event >= 0 ? Math.min(body.seen_event, plan.seen) : plan.seen, now = nowIso(plan.nowMs);
  const line = env.DB.prepare(
    `INSERT INTO events (game_id, kind, text, created_at, day, phase, template, args, player_id)
     SELECT g.id, 'moderator_notice', CASE WHEN NOT EXISTS (SELECT 1 FROM events WHERE game_id = g.id AND ${REPLAYED}) THEN ? ELSE NULL END, ?, g.day, 'day', 'actionReplayed', json_object('action', ?, 'by', ?), NULL
     FROM games g WHERE g.id = ?`,
  ).bind(plan.id, plan.line, now, plan.id, plan.ev.player_id, game.id);
  try { await env.DB.batch([unchanged(env, game.id, seen, now), line, ...plan.statements]); }
  catch (e: any) {
    const msg = String(e?.message || e) + String(e?.cause?.message || "");
    if (SEEN_CHANGED.test(msg)) return json({ error: "The board changed while applying; read the plan again and retry.", applied: false }, 409);
    if (/NOT NULL constraint failed/i.test(msg) && await env.DB.prepare(`SELECT 1 AS x FROM events WHERE game_id = ? AND ${REPLAYED}`).bind(game.id, plan.id).first()) return json({ error: "This action was already replayed; it is applied once.", applied: false }, 409);
    return json({ error: `The action was not applied: ${e?.message || e}`, applied: false }, 500);
  }
  const history = ((await env.DB.prepare("SELECT text FROM events WHERE game_id = ? AND id > ? ORDER BY id").bind(game.id, plan.seen).all()).results as any[]).map((h) => h.text);
  return json({ applied: true, action: plan.id, effects: plan.effects, history });
};
