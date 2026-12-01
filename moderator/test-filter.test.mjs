// Pins the --only / --list filter of moderator/test.mjs (a filter that silently ran nothing and said "0 passed" would let a builder think a section was green).
//   node moderator/test-filter.test.mjs
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SUITE = fileURLToPath(new URL("./test.mjs", import.meta.url));
const run = (...args) => spawnSync("node", [SUITE, ...args], { encoding: "utf8", timeout: 120_000 });
const counts = (r) => { const m = /(\d+) passed, (\d+) failed/.exec(r.stdout); return m ? { passed: +m[1], failed: +m[2] } : null; };

let bad = 0;
const check = (name, ok, detail = "") => { if (!ok) { bad++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ""}`); } };

const list = run("--list");
const names = list.stdout.split("\n").filter(Boolean);
check("--list prints the section names, runs no check and exits 0", list.status === 0 && names.includes("units") && names.length >= 5 && !/\d+ passed, \d+ failed/.test(list.stdout), list.stdout.slice(0, 300));

const units = run("--only", "units");
const u = counts(units);
check("--only units exits 0 and runs some checks", units.status === 0 && u && u.passed > 0 && u.failed === 0, units.stdout.slice(-300));
// The whole file takes minutes, so "fewer than the full run" is shown by adding one more section (idle runs, ~8 s) and seeing the count grow.
const both = run("--only", "units,IDLE runs"), b = counts(both);
check("--only a,b runs both sections (comma-separated, case-insensitive): more checks than units alone, none failing", both.status === 0 && b && u && b.passed > u.passed && b.failed === 0, both.stdout.slice(-300));
const twice = counts(run("--only", "units", "--only", "idle runs"));
check("--only repeated adds sections up like the comma form", !!twice && !!b && twice.passed === b.passed, J(twice));

const none = run("--only", "no such section anywhere");
check("--only that matches nothing exits 2, prints the section names and never reports a pass count", none.status === 2 && !/\d+ passed, \d+ failed/.test(none.stdout) && names.every((n) => none.stderr.includes(n)), none.stderr.slice(0, 200));
const mixed = run("--only", "units,no such section anywhere");
check("--only with one good name and one unmatched exits 2 and names the unmatched one, never a pass count", mixed.status === 2 && !/\d+ passed, \d+ failed/.test(mixed.stdout) && /no such section anywhere/.test(mixed.stderr), mixed.stderr.slice(0, 200));
const empty = run("--only");
check("--only with no name exits 2", empty.status === 2 && !/\d+ passed, \d+ failed/.test(empty.stdout));

function J(x) { return JSON.stringify(x); }
console.log(bad ? `${bad} failed` : "moderator test filter: all passed");
process.exit(bad ? 1 : 0);
