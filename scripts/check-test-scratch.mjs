// A test file must not call mkdtempSync itself: use scratchDir() from tests/scratch.mjs, which removes the directory when the process exits.
// Run by npm test:  node scripts/check-test-scratch.mjs   (exit 1 names each file:line)
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED = new Set(["tests/scratch.mjs"]);

function testFiles() {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) { if (name !== "node_modules") walk(p); continue; }
      if (!/\.(js|mjs|ts)$/.test(name)) continue;
      const rel = relative(ROOT, p);
      if (rel.startsWith("tests/") || /^moderator\/(.*\.)?test\.(js|mjs|ts)$/.test(rel)) out.push(rel);
    }
  };
  for (const d of ["tests", "moderator"]) if (existsSync(join(ROOT, d))) walk(join(ROOT, d));
  return out;
}

/** The lines of a source text that mention mkdtempSync (an import counts: a test has no business with it). */
export function findRawTemps(src) {
  const hits = [];
  src.split("\n").forEach((line, i) => { if (/\bmkdtemp(Sync)?\b/.test(line)) hits.push(i + 1); });
  return hits;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = [];
  for (const f of testFiles()) {
    if (ALLOWED.has(f)) continue;
    for (const line of findRawTemps(readFileSync(join(ROOT, f), "utf8"))) problems.push(`${f}:${line} uses mkdtemp directly; use scratchDir() from tests/scratch.mjs`);
  }
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  console.log("check-test-scratch: ok");
}
