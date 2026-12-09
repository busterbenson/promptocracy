// Scratch directories for tests: every test that needs a temp dir gets it here, and it is removed when the process exits.
// Before this, each test file made its own with mkdtempSync and never removed it (438 moderator-test-* dirs, 3.6 GB, by 2026-12-08).
// scripts/check-test-scratch.mjs (run by npm test) fails a test file that calls mkdtempSync itself.
// KEEP_SCRATCH=1 keeps the directories and prints their paths, so a failing run can still be inspected.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

const made = [];
let armed = false;

/** Removes the directories this process made. Each is checked to sit under the real system temp dir and carry its prefix. */
function cleanup() {
  const base = realpathSync(tmpdir());
  for (const { dir, prefix } of made.splice(0)) {
    if (!dir.startsWith(base + sep) || !dir.slice(base.length + 1).startsWith(prefix)) continue;
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

function arm() {
  if (armed) return;
  armed = true;
  process.on("exit", () => {
    if (process.env.KEEP_SCRATCH === "1") { for (const { dir } of made) console.error(`KEEP_SCRATCH: kept ${dir}`); return; }
    cleanup();
  });
  // Node does not fire "exit" on a signal. Clean up, then leave with the conventional code (128 + signal number).
  for (const [sig, n] of [["SIGINT", 2], ["SIGTERM", 15]]) {
    process.on(sig, () => process.exit(128 + n));
  }
}

/** A new empty directory under the system temp dir, real path (macOS /var is /private/var), removed at process exit. */
export function scratchDir(prefix) {
  if (!prefix || /[\\/]/.test(prefix)) throw new Error(`scratchDir: bad prefix ${JSON.stringify(prefix)}`);
  arm();
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)));
  made.push({ dir, prefix });
  return dir;
}
