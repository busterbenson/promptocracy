#!/usr/bin/env node
// One-time operator pass for rule 701.6 ("Every entry has a drawing"): the entries that came into a game's catalog.json before the night's catalog-art
// pass existed, and so have no drawing (a proposal's structures and items on Rickshaw: S2, I2, I3, I4, S3, S4, S5, I8). It is the SAME pass the night runs
// (moderator/catalog-art.mjs), pointed at the game's repo by hand. The pictures, the prompts and the records are the Worker's (the route
// POST /<slug>/api/moderator/catalog-art), so this calls it with the moderator's bearer token; it never touches D1 or R2 itself.
//
//   node scripts/catalog-art.mjs <slug>                       dry run (the default): lists the entries that have no drawing, what it would do, and the
//                                                            starter entries it leaves alone. Draws nothing, writes nothing, asks the Worker nothing.
//   node scripts/catalog-art.mjs <slug> --apply               draws them (one request each, about 30 s), commits "Catalog art: ..." to the game repo's
//                                                            main, tags the revision day-N.K and triggers the deploy: THE LIVE GAME'S BUNDLE CHANGES.
//   node scripts/catalog-art.mjs <slug> --apply --only I2,S3  only those entries
//   node scripts/catalog-art.mjs <slug> --apply --stage DIR   draws them and saves each picture to DIR/<id>.png to LOOK AT, then stops: nothing is committed,
//                                                            tagged or deployed. The Worker remembers each drawing, so the plain --apply that follows
//                                                            commits exactly those pictures (it asks again, and an entry already drawn costs nothing).
//                                                            Beside each picture it writes DIR/previews/<id>-<390|1280>-<light|dark>.png: that drawing placed the way the
//                                                            board will place it (the real sizing code, the stored cut the board is sent) next to a player's piece and the game's House,
//                                                            and at the catalog card's sizes (scripts/art-preview.mjs). LOOK AT THESE before the plain --apply.
//
// Run it by hand, once, after the pictures have been looked at (they are in the bucket the moment they are drawn, but nobody sees one until the deploy
// names it: the art route serves a hash only when a bundled catalog.json does). It refuses to --apply while a night is in progress. A draw that failed
// its look is KEPT and reported, never redrawn; to redo one: POST the route with {entry, force: true}. Run it again afterwards and it lists nothing.
// Environment (export from ~/chalantbot/.env first, e.g. `set -a; . ~/chalantbot/.env; set +a`; never printed): PROMPTOCRACY_API (default
// https://promptocracy.us), PROMPTOCRACY_MODERATOR_TOKEN_<SLUG> (SLUG upper-cased, - as _); the deploy needs the three CLOUDFLARE / PROMPTOCRACY_BUILD_TRIGGER
// values run.sh exports (without them the deploy stays pending and the next moderator run triggers it).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { catalogArtPass, CALL_TIMEOUT_MS, reportOf } from "../moderator/catalog-art.mjs";
import { checkGame, commitRuleHistory, git, triggerDeploy } from "../moderator/process-day.mjs";
import { renderPreviews, sizeOf } from "./art-preview.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

/**
 * The pass on a fresh clone of the game's main. Returns {would, skipped} for a dry run; for --apply {drawn, failed, deferred, skipped, commit, tag, deployed}.
 * `deploy` and `fetchFn` are the test's. Nothing is pushed unless something was drawn and committed. @rule 701.6
 */
export async function run({ slug, api, token, repoUrl, apply = false, only = null, redraw = null, stage = null, stateDir, deploy = triggerDeploy, fetchFn = fetch, preview = renderPreviews }) {
  const base = `${api.replace(/\/+$/, "")}/${slug}/api/moderator`;
  const call = async (path, method, body, ms = 20_000) => {
    const r = await fetchFn(`${base}/${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  if (apply) {
    const p = await call("pending", "GET");
    if (p.status !== 200) throw new Error(`pending answered ${p.status}`);
    if (p.body.job) throw new Error(`a night is in progress (day ${p.body.job.day}, ${p.body.job.status}); try again when it is over`);
  }
  const work = mkdtempSync(join(tmpdir(), `catalog-art-${slug}-`));
  try {
    const dir = join(work, "game");
    git(["clone", "-q", "--branch", "main", "--", repoUrl, dir], work);
    // --redraw in two steps, like any drawing: with --stage the Worker draws those entries again (force) and keeps the new picture; without --stage
    // the Worker is asked plainly and answers with the picture it holds, so --apply publishes exactly what was looked at, never a third roll.
    const r = await catalogArtPass({ dir, call: (entry, again) => call("catalog-art", "POST", { entry, ...(again && stage ? { force: true } : {}) }, CALL_TIMEOUT_MS), git, check: (d) => checkGame(d, "catalog art"), dryRun: !apply, max: 50, minLeftMs: 0, only, redraw, stage: !!stage });
    if (apply && stage) {
      // the pictures, to look at: the Worker serves each stored one to the bearer token only
      mkdirSync(stage, { recursive: true });
      for (const d of r.drawn) {
        try {
          const pic = await fetchFn(`${base}/catalog-art/${d.id}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
          if (!pic.ok) throw new Error(`answered ${pic.status}`);
          const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[pic.headers.get("content-type")] ?? "png";
          d.file = join(stage, `${d.id}.${ext}`);
          writeFileSync(d.file, Buffer.from(await pic.arrayBuffer()));
        } catch (e) { r.failed.push({ id: d.id, name: d.name, error: `drawn, but its picture could not be saved here: ${e.message}` }); }   // one picture's trouble does not lose the report
      }
      // and each one placed the way the board will place it (art gates): next to a player's piece and the game's House, at 390 and 1280 wide, light and dark, plus the card's
      // thumbnail sizes, in DIR/previews/. A browser that will not start never loses the staged pictures: it is reported and the pictures stand.
      try {
        const houseKey = (() => { const h = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8")).find((e) => e?.kind === "structure" && (/^house$/i.test(e.name) || e.id === "S1")); const k = h?.art?.default ?? h?.art?.saved?.[0]?.key; return h && /^[0-9a-f]{64}$/.test(String(k)) ? { h, k } : null; })();
        let house = null;
        if (houseKey) {   // the House's own drawing is public (the art route serves a bundled drawing to anyone): a plain GET, nothing is drawn
          try {
            const pic = await fetchFn(`${api.replace(/\/+$/, "")}/${slug}/art/${houseKey.k}`, { signal: AbortSignal.timeout(30_000) });
            if (pic.ok) { const f = join(stage, "previews", `.house-${houseKey.k.slice(0, 12)}.img`); mkdirSync(join(stage, "previews"), { recursive: true }); writeFileSync(f, Buffer.from(await pic.arrayBuffer())); house = { id: houseKey.h.id, name: houseKey.h.name, kind: "structure", size: sizeOf(houseKey.h.attrs), scale: houseKey.h.art?.scale ?? null, file: f }; }
          } catch { /* no House to compare with: the player's piece is the reference */ }
        }
        r.previews = preview({ items: r.drawn.filter((d) => d.file).map((d) => ({ id: d.id, name: d.name, kind: d.kind, scale: d.scale, size: sizeOf({ size: d.size }), file: d.file, verdict: d.verdict, reason: d.reason })), house, out: join(stage, "previews"), slug });
      } catch (e) { r.previewError = String(e?.message || e); }
      return { ...r, staged: true, tag: null, deployed: false };
    }
    if (!apply) return r;
    if (!r.commit) return { ...r, tag: null, deployed: false };
    // The bundler refuses a game whose rules-history.json is out of date with RULES.md's git log, so the history is regenerated (its own commit,
    // none when it is current) before the tag, as the night and the reconcile do. Without it a backfill run on 12-02 tagged day-8.1 on a stale
    // history (left by two squash merges) and its deploy failed in the build.
    const historyCommit = commitRuleHistory(dir);
    // main, then the revision tag, then the deploy: the same order the moderator's reconcile uses (written down BEFORE the tag is pushed, so a failed trigger is retried by its next run)
    const tags = (git(["ls-remote", "--tags", "--refs", "origin", "refs/tags/day-*"], dir) ?? "").split("\n").map((l) => l.split("refs/tags/")[1]).filter(Boolean);
    const days = tags.map((t) => /^day-(\d{1,6})(?:\.(\d{1,4}))?$/.exec(t)).filter(Boolean).map((m) => ({ day: Number(m[1]), rev: Number(m[2] ?? 0) })).sort((a, b) => b.day - a.day || b.rev - a.rev);
    if (!days.length || days[0].day < 1) throw new Error("no night has been tagged yet (day-N): nothing to tag a revision of");
    const day = days[0].day, rev = `day-${day}.${Math.max(...days.filter((d) => d.day === day).map((d) => d.rev)) + 1}`;
    git(["push", "-q", "origin", "HEAD:main"], dir);
    const sha = git(["rev-parse", "HEAD"], dir).trim(), statePath = join(stateDir, `${slug}.state.json`);
    mkdirSync(stateDir, { recursive: true });
    const read = () => { try { return JSON.parse(readFileSync(statePath, "utf8")); } catch { return {}; } };
    writeFileSync(statePath, JSON.stringify({ ...read(), pendingDeploy: { tag: rev, day, sha } }));
    git(["tag", rev], dir);
    git(["push", "-q", "origin", `refs/tags/${rev}`], dir);
    let deployed = false;
    try {
      await deploy({ slug, day, sha });
      const { pendingDeploy: _done, ...rest } = read();
      writeFileSync(statePath, JSON.stringify({ ...rest, deployed: sha }));
      deployed = true;
    } catch (e) { r.deployError = String(e?.message || e); }   // stays pending: the moderator's next run triggers it
    return { ...r, tag: rev, sha, historyCommit, deployed };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), slug = args.find((a) => !a.startsWith("--") && !["--only", "--stage", "--redraw"].includes(args[args.indexOf(a) - 1]));
  if (!slug) { console.error("usage: catalog-art.mjs <slug> [--apply [--stage DIR]] [--only I2,S3] [--redraw I2,S5]"); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  const repo = JSON.parse(readFileSync(join(ROOT, "games.manifest.json"), "utf8")).games?.[slug]?.repo;
  const repoUrl = process.env[envKey("PROMPTOCRACY_GAME_REPO", slug)] || (repo && `https://github.com/${repo}.git`);
  if (!repoUrl) { console.error(`${slug} is not in games.manifest.json`); process.exit(2); }
  const apply = args.includes("--apply"), si = args.indexOf("--stage"), stage = si >= 0 ? resolve(String(args[si + 1] ?? "")) : null, oi = args.indexOf("--only"), only = oi >= 0 ? String(args[oi + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null, ri = args.indexOf("--redraw"), redraw = ri >= 0 ? String(args[ri + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null;
  if (si >= 0 && (!apply || !args[si + 1] || args[si + 1].startsWith("--"))) { console.error("--stage needs --apply and a folder, like --apply --stage ./pictures"); process.exit(2); }
  if (oi >= 0 && !only?.length) { console.error("--only needs entry ids, like I2,S3"); process.exit(2); }
  if (ri >= 0 && (!redraw?.length || !apply)) { console.error("--redraw needs --apply and entry ids: --apply --stage DIR --redraw I2,S5 draws them again to look at; then --apply --redraw I2,S5 publishes exactly those staged drawings"); process.exit(2); }
  const stateDir = process.env.MODERATOR_STATE_DIR || join(homedir(), "chalantbot", "logs", "promptocracy-moderator");
  try {
    const r = await run({ slug, api: process.env.PROMPTOCRACY_API || "https://promptocracy.us", token, repoUrl, apply, only, redraw, stage, stateDir });
    if (!apply) {
      const lines = r.would.map((e) => `would draw ${e.id} ${e.name} (${e.kind}, made by ${e.madeBy})`);
      console.log(lines.length ? lines.join("\n") : "nothing to draw: every entry has a drawing");
      if (r.skipped.length) console.log(`\nleft alone (no madeBy: the starter's own look on the board): ${r.skipped.join(", ")}`);
      if (lines.length) console.log("\ndry run: nothing was asked and nothing written. Run again with --apply to draw them, commit, tag and deploy.");
    } else {
      for (const d of r.drawn) console.log(`drawn ${d.id} ${d.name}: ${d.key.slice(0, 12)} ${d.verdict}${d.reason ? ` (${d.reason})` : ""}, size class ${d.scale ?? "none"}${d.file ? `\n  picture: ${d.file}` : ""}${r.previews?.[d.id] ? `\n  in context: ${r.previews[d.id].files.join("\n              ")}\n  ${r.previews[d.id].lines.join("\n  ")}` : ""}`);
      if (r.previewError) console.log(`\nthe in-context previews were NOT made (${r.previewError}); the pictures above stand. Fix the browser step, or look at them on the board before applying.`);
      const said = reportOf(r); if (said) console.log(`\n${said}`);
      if (r.staged) console.log("\nstaged: nothing was committed, tagged or deployed. Look at the pictures, then run --apply again (without --stage) to commit and deploy these same drawings.");
      else console.log(r.commit ? `\ncommitted ${r.commit.slice(0, 8)} to main; revision ${r.tag}; ${r.deployed ? "deploy triggered" : `deploy NOT triggered (${r.deployError ?? "no commit"}): the moderator's next run will trigger it`}` : "\nnothing was committed");
    }
  } catch (e) { console.error(`catalog-art: ${e.message}`); process.exit(1); }
}
