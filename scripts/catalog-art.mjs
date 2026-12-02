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
//   node scripts/catalog-art.mjs <slug> --apply --stage DIR --redraw S1 --note "what to change"   draws S1 again to look at, told what to change (operator text, at most
//                                                            MAX_OPERATOR_NOTE characters): the Worker folds the note into the entry's art prompt the way a player's Redraw note on a ticket is
//                                                            folded in (rule 801.11) and draws THAT. The note goes only with --redraw AND --stage; the publish (--apply --redraw, no --stage) takes
//                                                            exactly the staged picture and needs no note. The note is never stored, logged or shown to players: only the new prompt is.
//   node scripts/catalog-art.mjs <slug> --classify            dry run: lists the drawn structures and creatures that have no size class (art.scale); asks nothing.
//   node scripts/catalog-art.mjs <slug> --apply --stage DIR --classify   asks the Worker (a text-model call each, NOTHING is drawn) for those entries' size class and
//                                                            writes nothing to the game: it saves DIR/classes.json, each entry's in-context preview at its proposed class
//                                                            (DIR/previews/) and ONE comparison sheet of every classified entry side by side (DIR/previews/comparison-sheet.png), for a person to judge
//                                                            whether the sizes are consistent. Also remembers the classes in the state folder (<slug>.classify-staged.json; a stage replaces it).
//   node scripts/catalog-art.mjs <slug> --apply --classify [--classes FILE]   publishes EXACTLY the staged classes (no second ask; FILE defaults to the state folder's, DIR/classes.json is
//                                                            the same): commits "Catalog art: size classes ...", the rule history, the tag, the deploy. An entry whose drawing changed since is left out.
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
import { applyClasses, catalogArtPass, CALL_TIMEOUT_MS, classifyPass, reportOf } from "../moderator/catalog-art.mjs";
import { checkGame, commitRuleHistory, git, triggerDeploy } from "../moderator/process-day.mjs";
import { renderPreviews, sizeOf } from "./art-preview.mjs";
import { MAX_OPERATOR_NOTE } from "../src/lib/catalog-art.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envKey = (base, slug) => `${base}_${slug.toUpperCase().replace(/-/g, "_")}`;

const ext = (type) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[type] ?? "png");

/** The game's House as a size reference for the previews: its own public drawing (a plain GET, nothing is drawn), or null when the game has none. */
async function houseReference({ dir, stage, artApi, slug, fetchFn }) {
  const houseKey = (() => { const h = JSON.parse(readFileSync(join(dir, "catalog.json"), "utf8")).find((e) => e?.kind === "structure" && (/^house$/i.test(e.name) || e.id === "S1")); const k = h?.art?.default ?? h?.art?.saved?.[0]?.key; return h && /^[0-9a-f]{64}$/.test(String(k)) ? { h, k } : null; })();
  if (!houseKey) return null;
  try {
    const pic = await fetchFn(`${artApi.replace(/\/+$/, "")}/${slug}/art/${houseKey.k}`, { signal: AbortSignal.timeout(30_000) });
    if (!pic.ok) return null;
    const f = join(stage, "previews", `.house-${houseKey.k.slice(0, 12)}.img`);
    mkdirSync(join(stage, "previews"), { recursive: true }); writeFileSync(f, Buffer.from(await pic.arrayBuffer()));
    return { id: houseKey.h.id, name: houseKey.h.name, kind: "structure", size: sizeOf(houseKey.h.attrs), scale: houseKey.h.art?.scale ?? null, file: f };
  } catch { return null; }   // no House to compare with: the player's piece is the reference
}

/** main, then the revision tag, then the deploy: the same order the moderator's reconcile uses. The rule history first (its own commit, none when current). Returns {tag, sha, historyCommit, deployed, deployError?}. */
async function ship({ dir, slug, stateDir, deploy }) {
  // The bundler refuses a game whose rules-history.json is out of date with RULES.md's git log, so the history is regenerated (its own commit,
  // none when it is current) before the tag, as the night and the reconcile do. Without it a backfill run on 12-02 tagged day-8.1 on a stale
  // history (left by two squash merges) and its deploy failed in the build.
  const historyCommit = commitRuleHistory(dir);
  // main, then the revision tag, then the deploy (written down BEFORE the tag is pushed, so a failed trigger is retried by the moderator's next run)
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
  let deployed = false, deployError;
  try {
    await deploy({ slug, day, sha });
    const { pendingDeploy: _done, ...rest } = read();
    writeFileSync(statePath, JSON.stringify({ ...rest, deployed: sha }));
    deployed = true;
  } catch (e) { deployError = String(e?.message || e); }   // stays pending: the moderator's next run triggers it
  return { tag: rev, sha, historyCommit, deployed, ...(deployError ? { deployError } : {}) };
}

/**
 * --classify (art gates): the size class of entries that are already drawn. Dry run: who lacks one. --apply --stage DIR: ask the Worker (text model, nothing drawn), write
 * nothing to the game, save DIR/classes.json, the previews at the proposed classes and ONE comparison sheet, and remember the classes in the state folder. --apply: publish
 * exactly the staged classes (no second ask). `call` is the Worker call; `artApi` is where the public pictures are read from (default the same site).
 */
async function classifyRun({ slug, apply, stage, only, classesFile, dir, call, artApi, fetchFn, preview, stateDir, deploy }) {
  const askClass = (entry) => call("catalog-art-classify", "POST", { entry }, 60_000);
  if (!apply) { const d = await classifyPass({ dir, call: askClass, dryRun: true, only }); if (d.error) throw new Error(d.error); return { classify: true, ...d }; }
  const stagedPath = join(stateDir, `${slug}.classify-staged.json`);
  if (stage) {
    const r = await classifyPass({ dir, call: askClass, only });
    if (r.error) throw new Error(r.error);
    mkdirSync(join(stage, "previews"), { recursive: true });
    // each drawing's picture (the public art route serves a bundled drawing to anyone), then each one placed at ITS PROPOSED class, and one sheet of them all. A class whose picture
    // could not be read is NOT staged: it would be on no sheet, so nobody would have looked at it, and publishing must cover only what was looked at.
    const unseen = [];
    for (const c of r.classified) {
      try {
        const pic = await fetchFn(`${artApi.replace(/\/+$/, "")}/${slug}/art/${c.key}`, { signal: AbortSignal.timeout(30_000) });
        if (!pic.ok) throw new Error(`answered ${pic.status}`);
        c.file = join(stage, `${c.id}.${ext(pic.headers.get("content-type"))}`);
        writeFileSync(c.file, Buffer.from(await pic.arrayBuffer()));
      } catch (e) { unseen.push(c.id); r.failed.push({ id: c.id, name: c.name, error: `classified, but its picture could not be read here, so the class is NOT staged: ${e.message}` }); }
    }
    r.classified = r.classified.filter((c) => !unseen.includes(c.id));
    // the record: what was looked at. A stage REPLACES the staged set in the state folder (even with none), so a later publish is of the last stage and nothing older.
    const record = { slug, stagedAt: new Date().toISOString(), classes: r.classified.map(({ file: _f, ...c }) => c) };
    writeFileSync(join(stage, "classes.json"), `${JSON.stringify(record, null, 2)}\n`);
    try {
      const house = await houseReference({ dir, stage, artApi, slug, fetchFn });
      const proposed = Object.fromEntries(r.classified.map((c) => [c.id, c.scale]));
      if (house && proposed[house.id]) house.scale = proposed[house.id];   // the House is shown at the class proposed for it, like everything else
      r.previews = preview({ items: r.classified.filter((c) => c.file).map((c) => ({ id: c.id, name: c.name, kind: c.kind, scale: c.scale, size: sizeOf({ size: c.size }), file: c.file })), house, out: join(stage, "previews"), slug, sheet: true });
    } catch (e) { r.previewError = String(e?.message || e); }
    // remembered for the plain publish only when the sheet was made: the classes are staged because someone could look at them. With no sheet DIR/classes.json is still there to read,
    // the state record is EMPTY (an older one is replaced), and publishing them is deliberate: --classes DIR/classes.json
    mkdirSync(stateDir, { recursive: true }); writeFileSync(stagedPath, `${JSON.stringify(r.previewError ? { ...record, classes: [], note: "the previews were not made; publish deliberately with --classes DIR/classes.json" } : record, null, 2)}\n`);
    return { classify: true, ...r, staged: true, commit: null, tag: null, deployed: false };
  }
  let record;
  try { record = JSON.parse(readFileSync(classesFile || stagedPath, "utf8")); } catch { throw new Error(`no staged classes at ${classesFile || stagedPath}: run --apply --stage DIR --classify first, look at the sheet, then this`); }
  if (!record || typeof record !== "object" || !Array.isArray(record.classes)) throw new Error(`${classesFile || stagedPath} is not a staged classes file ({slug, classes: [...]})`);
  if (record.slug !== slug) throw new Error(`the staged classes are for ${record.slug}, not ${slug}`);
  const a = applyClasses({ dir, staged: (record.classes ?? []).filter((c) => !only || only.includes(c.id)), git, check: (d) => checkGame(d, "catalog art") });
  if (!a.commit) return { classify: true, ...a, tag: null, deployed: false };
  return { classify: true, ...a, ...(await ship({ dir, slug, stateDir, deploy })) };
}

/**
 * The pass on a fresh clone of the game's main. Returns {would, skipped} for a dry run; for --apply {drawn, failed, deferred, skipped, commit, tag, deployed}.
 * `deploy` and `fetchFn` are the test's. Nothing is pushed unless something was drawn and committed. @rule 701.6
 */
export async function run({ slug, api, token, repoUrl, apply = false, only = null, redraw = null, note = "", stage = null, classify = false, classesFile = null, artApi = api, stateDir, deploy = triggerDeploy, fetchFn = fetch, preview = renderPreviews }) {
  note = String(note ?? "").replace(/\s+/g, " ").trim();
  if (note) {
    if (!redraw?.length || !stage || classify) throw new Error("--note says what to change in a redraw, so it goes with --apply --stage DIR --redraw IDS (the publish takes exactly the staged picture)");
    if (note.length > MAX_OPERATOR_NOTE) throw new Error(`--note is ${note.length} characters; keep it to ${MAX_OPERATOR_NOTE}`);
  }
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
    if (classify) return await classifyRun({ slug, apply, stage, only, classesFile, dir, call, artApi, fetchFn, preview, stateDir, deploy });
    // --redraw in two steps, like any drawing: with --stage the Worker draws those entries again (force) and keeps the new picture; without --stage
    // the Worker is asked plainly and answers with the picture it holds, so --apply publishes exactly what was looked at, never a third roll.
    const r = await catalogArtPass({ dir, call: (entry, again, extra) => call("catalog-art", "POST", { entry, ...(again && stage ? { force: true, ...(extra?.note ? { note: extra.note, ...(extra.prompt ? { prompt: extra.prompt } : {}) } : {}) } : {}) }, CALL_TIMEOUT_MS), git, check: (d) => checkGame(d, "catalog art"), dryRun: !apply, max: 50, minLeftMs: 0, only, redraw, note, stage: !!stage });
    if (apply && stage) {
      // the pictures, to look at: the Worker serves each stored one to the bearer token only
      mkdirSync(stage, { recursive: true });
      for (const d of r.drawn) {
        try {
          const pic = await fetchFn(`${base}/catalog-art/${d.id}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
          if (!pic.ok) throw new Error(`answered ${pic.status}`);
          d.file = join(stage, `${d.id}.${ext(pic.headers.get("content-type"))}`);
          writeFileSync(d.file, Buffer.from(await pic.arrayBuffer()));
        } catch (e) { r.failed.push({ id: d.id, name: d.name, error: `drawn, but its picture could not be saved here: ${e.message}` }); }   // one picture's trouble does not lose the report
      }
      // and each one placed the way the board will place it (art gates): next to a player's piece and the game's House, at 390 and 1280 wide, light and dark, plus the card's
      // thumbnail sizes, in DIR/previews/. A browser that will not start never loses the staged pictures: it is reported and the pictures stand.
      try {
        const house = await houseReference({ dir, stage, artApi, slug, fetchFn });
        r.previews = preview({ items: r.drawn.filter((d) => d.file).map((d) => ({ id: d.id, name: d.name, kind: d.kind, scale: d.scale, size: sizeOf({ size: d.size }), file: d.file, verdict: d.verdict, reason: d.reason })), house, out: join(stage, "previews"), slug });
      } catch (e) { r.previewError = String(e?.message || e); }
      return { ...r, staged: true, tag: null, deployed: false };
    }
    if (!apply) return r;
    if (!r.commit) return { ...r, tag: null, deployed: false };
    return { ...r, ...(await ship({ dir, slug, stateDir, deploy })) };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** What the --classify pass says on the terminal. */
function printClassify(r, { apply, stage }) {
  if (!apply) {
    console.log(r.would.length ? r.would.map((e) => `would classify ${e.id} ${e.name} (${e.kind}${e.madeBy ? `, made by ${e.madeBy}` : ""})`).join("\n") : "nothing to classify: every drawn structure and creature has a size class");
    if (r.would.length) console.log("\ndry run: nothing was asked and nothing written. Run with --apply --stage DIR --classify to ask the Worker and save the previews and the comparison sheet.");
    return;
  }
  if (stage) {
    for (const c of r.classified) console.log(`classified ${c.id} ${c.name} (${c.kind}${c.size ? `, ${typeof c.size === "string" ? c.size : `${c.size.w}x${c.size.h}`}` : ""}): ${c.scale}${r.previews?.[c.id] ? `\n  in context: ${r.previews[c.id].files.join("\n              ")}\n  ${r.previews[c.id].lines.join("\n  ")}` : ""}`);
    for (const f of r.failed) console.log(`${f.id} ${f.name}: NOT classified (${f.error})`);
    if (r.previewError) console.log(`\nthe previews were NOT made (${r.previewError}); the classes are in ${join(stage, "classes.json")} but are NOT remembered for the plain publish (nobody has seen them): fix the browser step and stage again, or publish them deliberately with --classes ${join(stage, "classes.json")}.`);
    if (r.previews?.__sheet) console.log(`\nthe comparison sheet (every entry side by side at its proposed class): ${r.previews.__sheet.file}`);
    console.log(`\nstaged: ${r.classified.length} classes in ${join(stage, "classes.json")}. Nothing was written to the game, committed, tagged or deployed. Look at the sheet; then run --apply --classify (without --stage) to publish exactly these.`);
    return;
  }
  for (const a of r.applied ?? []) console.log(`class ${a.id} ${a.name}: ${a.scale}`);
  for (const x of r.stale ?? []) console.log(`${x.id}: left out (${x.why})`);
  if (r.error) console.log(`\n${r.error}`);
  else console.log(r.commit ? `\ncommitted ${r.commit.slice(0, 8)} to main; revision ${r.tag}; ${r.deployed ? "deploy triggered" : `deploy NOT triggered (${r.deployError ?? "no commit"}): the moderator's next run will trigger it`}` : "\nnothing was committed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), slug = args.find((a) => !a.startsWith("--") && !["--only", "--stage", "--redraw", "--classes", "--note"].includes(args[args.indexOf(a) - 1]));
  if (!slug) { console.error("usage: catalog-art.mjs <slug> [--apply [--stage DIR]] [--only I2,S3] [--redraw I2,S5 [--note TEXT]] [--classify [--classes FILE]]"); process.exit(2); }
  const token = process.env[envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)];
  if (!token) { console.error(`no ${envKey("PROMPTOCRACY_MODERATOR_TOKEN", slug)} in the environment`); process.exit(2); }
  const repo = JSON.parse(readFileSync(join(ROOT, "games.manifest.json"), "utf8")).games?.[slug]?.repo;
  const repoUrl = process.env[envKey("PROMPTOCRACY_GAME_REPO", slug)] || (repo && `https://github.com/${repo}.git`);
  if (!repoUrl) { console.error(`${slug} is not in games.manifest.json`); process.exit(2); }
  const apply = args.includes("--apply"), si = args.indexOf("--stage"), stage = si >= 0 ? resolve(String(args[si + 1] ?? "")) : null, oi = args.indexOf("--only"), only = oi >= 0 ? String(args[oi + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null, ri = args.indexOf("--redraw"), redraw = ri >= 0 ? String(args[ri + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null;
  const ni = args.indexOf("--note"), note = ni >= 0 ? String(args[ni + 1] ?? "") : "";
  if (ni >= 0 && (!note.trim() || note.startsWith("--") || ri < 0 || si < 0)) { console.error("--note \"what to change\" goes with --apply --stage DIR --redraw IDS: it is told to the Worker when the redraw is staged (the publish takes exactly the staged picture)"); process.exit(2); }
  if (si >= 0 && (!apply || !args[si + 1] || args[si + 1].startsWith("--"))) { console.error("--stage needs --apply and a folder, like --apply --stage ./pictures"); process.exit(2); }
  if (oi >= 0 && !only?.length) { console.error("--only needs entry ids, like I2,S3"); process.exit(2); }
  if (ri >= 0 && (!redraw?.length || !apply)) { console.error("--redraw needs --apply and entry ids: --apply --stage DIR --redraw I2,S5 draws them again to look at; then --apply --redraw I2,S5 publishes exactly those staged drawings"); process.exit(2); }
  const classify = args.includes("--classify"), ci = args.indexOf("--classes"), classesFile = ci >= 0 ? resolve(String(args[ci + 1] ?? "")) : null;
  if (classify && ri >= 0) { console.error("--classify and --redraw are separate passes: run one, then the other"); process.exit(2); }
  if (ci >= 0 && (!classify || !apply || si >= 0 || !args[ci + 1] || args[ci + 1].startsWith("--"))) { console.error("--classes FILE goes with --apply --classify (publishing), not --stage: --apply --classify --classes DIR/classes.json"); process.exit(2); }
  if (classify && si >= 0 && !apply) { console.error("--stage needs --apply"); process.exit(2); }
  const stateDir = process.env.MODERATOR_STATE_DIR || join(homedir(), "chalantbot", "logs", "promptocracy-moderator");
  try {
    const api = process.env.PROMPTOCRACY_API || "https://promptocracy.us";
    const r = await run({ slug, api, artApi: process.env.PROMPTOCRACY_ART_API || api, token, repoUrl, apply, only, redraw, note, stage, classify, classesFile, stateDir });
    if (r.classify) { printClassify(r, { apply, stage }); process.exit(r.error ? 1 : 0); }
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
