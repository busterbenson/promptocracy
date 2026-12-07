// History's page renderer (public/js/history.js) for a day it has not loaded (issue #240): a ruling older than the loaded page makes a placeholder day, and a placeholder
// must not say "Nothing was on the ballot." (its ballot was simply not fetched); once the day is loaded it says what it really holds. No server: the module is pure.
// Run: node tests/history-ruling-only.mjs
import { createHistory } from "../public/js/history.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

const EMPTY = "Nothing was on the ballot.";
const item = (n, sentence) => ({ n: `P${n}`, number: n, kind: "amend", target: "402", status: "enacted", sentence, by: { name: "Ada", color: "#fff" }, mine: false, ticket: null });
const day = (d, items = []) => ({ day: d, items, night: [], issue: null });
const ruling = { day: 3, n: 1, question: "Do Ghosts vote?", relies_on: ["604"], text: "No." };
const pages = [{ days: [day(14, [item(9, "A change to rule 402.")]), day(13)], next: 13 }, { days: [day(12), day(3, [item(2, "A repeal of rule 403.")]), day(2)], next: null }];

const make = () => {
  let page = 0;
  const api = async () => ({ ok: true, data: pages[page++] });
  return createHistory({ api, pill: () => "", rpill: (n) => n, pPill: (p) => p.n, wPill: (n) => n, rulings: () => [ruling] });
};

console.log("a ruling older than the loaded page");
const H = make();
await H.load();
const before = H.html();
check("day 3 is shown for its ruling", /aria-label="Day 3"/.test(before) && /Ruling 3-1/.test(before));
const d3 = (h) => h.split('<section class="hday"').find((s) => s.includes('aria-label="Day 3"')) || "";
check("the unloaded day does not claim an empty ballot", !d3(before).includes(EMPTY), d3(before).slice(0, 200));
check("a loaded day with nothing on its ballot still says so", before.split('<section class="hday"').find((s) => s.includes('aria-label="Day 13"')).includes(EMPTY));
await H.more();
const after = H.html();
check("once the day is loaded it shows its real ballot, and its ruling", d3(after).includes("A repeal of rule 403.") && !d3(after).includes(EMPTY) && /Ruling 3-1/.test(d3(after)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
