// The moderator's checkout sync (moderator/sync-checkout.sh): before a night starts, the code the night runs (moderator/ and the
// engine in src/) is fast-forwarded to origin/main, so a platform change that was merged in the day is the one the night uses.
// Night 11 (2026-12-05) ran on a checkout 5 commits behind main: the Worker had the `newsletter` effect, the night's own check did
// not, rule 208's test failed there, and commission W21's build failed with it.
// Nothing here reaches the network: origin is a local bare repo in a temp folder.
//   node moderator/sync-checkout.test.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { scratchDir } from "../tests/scratch.mjs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "sync-checkout.sh");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ""}`); } };
const TMP = scratchDir("moderator-sync-test-");
check("guard: the test's folders are not under ~/chalantbot", !TMP.startsWith(join(realpathSync(homedir()), "chalantbot")), TMP);

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd, ...a) => execFileSync("git", a, { cwd, env: ENV, encoding: "utf8" }).trim();
const sync = (dir, extra = {}) => spawnSync("bash", [SCRIPT, dir], { env: { ...ENV, ...extra }, encoding: "utf8" });

// origin (bare) with two commits; a clone that has only the first.
function setup(name) {
  const origin = join(TMP, `${name}-origin.git`), seed = join(TMP, `${name}-seed`), co = join(TMP, `${name}-checkout`);
  git(TMP, "init", "-q", "--bare", "-b", "main", origin);
  git(TMP, "clone", "-q", origin, seed);
  git(seed, "checkout", "-q", "-b", "main");
  writeFileSync(join(seed, "engine.js"), "export const effects = {};\n");
  git(seed, "add", "."); git(seed, "commit", "-q", "-m", "one"); git(seed, "push", "-q", "origin", "main");
  git(TMP, "clone", "-q", "-b", "main", origin, co);
  writeFileSync(join(seed, "engine.js"), "export const effects = { newsletter() {} };\n");
  git(seed, "commit", "-q", "-am", "two: newsletter"); git(seed, "push", "-q", "origin", "main");
  return { origin, seed, co, head: git(seed, "rev-parse", "HEAD") };
}

console.log("behind main: fast-forwarded");
{
  const { co, head } = setup("behind");
  const r = sync(co);
  check("exits 0", r.status === 0, r.stderr);
  check("the checkout is at origin/main", git(co, "rev-parse", "HEAD") === head);
  check("says what it moved", /checkout synced [0-9a-f]{7}\.\.[0-9a-f]{7}/.test(r.stderr), r.stderr);
  const again = sync(co);
  check("a second run is a no-op and says it is current", again.status === 0 && /checkout current at [0-9a-f]{7}/.test(again.stderr), again.stderr);
}

console.log("an untracked file does not block it");
{
  const { co, head } = setup("untracked");
  writeFileSync(join(co, ".starling-live-ledger.json"), "{}\n");
  const r = sync(co);
  check("synced past an untracked file", r.status === 0 && git(co, "rev-parse", "HEAD") === head, r.stderr);
}

console.log("never forced: a local edit, a local commit, or another branch leaves the checkout alone and says so");
{
  const { co } = setup("dirty");
  const before = git(co, "rev-parse", "HEAD");
  writeFileSync(join(co, "engine.js"), "// a local edit\n");
  const r = sync(co);
  check("a tracked edit: not synced, exit 0 (the night still runs)", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout NOT synced: .*uncommitted/.test(r.stderr), r.stderr);
}
{
  const { co } = setup("ahead");
  writeFileSync(join(co, "local.txt"), "x\n"); git(co, "add", "."); git(co, "commit", "-q", "-m", "local");
  const before = git(co, "rev-parse", "HEAD");
  const r = sync(co);
  check("a local commit (diverged): not synced", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout NOT synced: .*fast-forward/.test(r.stderr), r.stderr);
}
{
  const { co } = setup("branch");
  git(co, "checkout", "-q", "-b", "wip");
  const before = git(co, "rev-parse", "HEAD");
  const r = sync(co);
  check("another branch: not synced", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout NOT synced: .*on wip, not main/.test(r.stderr), r.stderr);
}

console.log("unreachable origin");
{
  const { co, origin } = setup("offline");
  git(co, "remote", "set-url", "origin", join(TMP, "no-such-origin.git"));
  const before = git(co, "rev-parse", "HEAD");
  const r = sync(co);
  check("a failed fetch: not synced, exit 0", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout NOT synced: .*fetch/.test(r.stderr), r.stderr);
  void origin;
}

console.log("a stalled origin: the fetch is cut off and the night starts on the checkout it has");
{
  const { co } = setup("stalled");
  // A local origin whose upload-pack never answers (Codex on #237 reproduced the hang this way).
  const marker = `sync-test-stall-${process.pid}`;
  // The stalled process itself carries the marker on its command line (a bare `sleep` would not), so the check below sees it if it survives.
  git(co, "config", "remote.origin.uploadpack", `'${process.execPath}' -e 'setTimeout(() => {}, 30000)' ${marker}; git-upload-pack`);
  const before = git(co, "rev-parse", "HEAD");
  const t0 = Date.now();
  const r = sync(co, { MODERATOR_SYNC_TIMEOUT: "2" });
  const took = (Date.now() - t0) / 1000;
  check("returns within a few seconds of the timeout, not after the stall", took < 10, `${took}s`);
  const left = spawnSync("pgrep", ["-f", marker], { encoding: "utf8" }).stdout.trim();
  check("the stalled upload-pack is killed too, not left running", left === "", left);
  check("not synced, says the fetch timed out, exit 0", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout NOT synced: fetch from origin timed out after 2 s/.test(r.stderr), r.stderr);
}

console.log("switched off");
{
  const { co } = setup("off");
  const before = git(co, "rev-parse", "HEAD");
  const r = sync(co, { MODERATOR_NO_SYNC: "1" });
  check("MODERATOR_NO_SYNC=1 leaves it alone", r.status === 0 && git(co, "rev-parse", "HEAD") === before && /checkout sync off/.test(r.stderr), r.stderr);
}

console.log("run.sh calls it before the night starts");
{
  const runsh = execFileSync("cat", [join(dirname(SCRIPT), "run.sh")], { encoding: "utf8" });
  const at = runsh.indexOf("sync-checkout.sh"), start = runsh.indexOf('"$NODE" "$HERE/process-day.mjs"');
  check("run.sh runs sync-checkout.sh on its own checkout, before process-day.mjs", at > 0 && start > at && /bash "\$HERE\/sync-checkout\.sh" "\$HERE\/\.\."/.test(runsh));
  check("run.sh starts again from the new copy when the sync changed it, once", /MODERATOR_SYNCED=1 exec \/bin\/bash "\$HERE\/run\.sh" "\$@"/.test(runsh));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
