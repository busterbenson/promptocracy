// scratchDir removes what it made when the process exits, and keeps it under KEEP_SCRATCH=1.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findRawTemps } from "../scripts/check-test-scratch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const child = `import { scratchDir } from ${JSON.stringify(join(here, "scratch.mjs"))};
import { writeFileSync } from "node:fs"; import { join } from "node:path";
const d = scratchDir("scratch-selftest-"); writeFileSync(join(d, "f.txt"), "x"); console.log(d);
if (process.env.DIE === "TERM") { process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 5000); }`;
const run = (env) => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", child], { env: { ...process.env, KEEP_SCRATCH: "", ...env }, encoding: "utf8" });
  return { dir: r.stdout.trim().split("\n")[0], status: r.status, err: r.stderr };
};

let r = run({});
assert.equal(r.status, 0, r.err);
assert.ok(r.dir.startsWith(realpathSync(tmpdir())) && r.dir.includes("scratch-selftest-"), r.dir);
assert.equal(existsSync(r.dir), false, "dir is gone after a normal exit");

r = run({ DIE: "TERM" });
assert.equal(existsSync(r.dir), false, "dir is gone after SIGTERM");

r = run({ KEEP_SCRATCH: "1" });
try {
  assert.equal(existsSync(r.dir), true, "KEEP_SCRATCH=1 keeps the dir");
  assert.match(r.err, /KEEP_SCRATCH: kept /, "and prints its path");
} finally {
  if (r.dir.includes("scratch-selftest-") && r.dir.startsWith(realpathSync(tmpdir()))) rmSync(r.dir, { recursive: true, force: true });
}

// the check names a raw call
assert.deepEqual(findRawTemps("a\nconst d = mkdt" + "empSync(join(tmpdir(), 'x-'));\n"), [2]);
assert.deepEqual(findRawTemps("const d = scratchDir('x-');"), []);
console.log("scratch-test: ok");
