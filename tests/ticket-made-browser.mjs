// A ticket's Makes is what it made (Rickshaw W28, 2026-12-08: the sheet showed Red Grass only, while the catalog held 17 colored Grass entries made by W28, added by the
// operator after the draft). Game "madeby" (tests/fixtures/games/madeby) holds the real Rickshaw entries T1, T2 and T5-T21; the tickets are the real W28's shape
// (its stored makes, tasks and log read from the live game): W28 stores Red Grass and uses Grass, the catalog says W28 made 17 tiles; W1 stores nothing and made Grass;
// W30 made nothing. The server half checks GET /api/tickets/<n> (entry_views, makes) and the ballot's snapshot; the browser half (tests/browser-ticket-made.py)
// checks the sheet's top and the entry card's rows at 390 and 1280. Set MADE_SHOTS=<dir> to keep the screenshots, MADE_SERVE=<seconds> to keep the server up first. Run: node tests/ticket-made-browser.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { ROOT, createGame, d1, join, migrate, newState, r2Put, startPlaying, startRulesStub, startServer, freePort, PYTHON } from "./lib.mjs";
import { artKey, sha256Hex, stubPng } from "../src/lib/art.js";

const shots = process.env.MADE_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true });
const state = newState();
let srv = null, stub = null, failed = false, pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; failed = true; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const sq = (v) => `'${String(v).replace(/'/g, "''")}'`;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/madeby/main/RULES.md": readFileSync(ROOT + "/tests/fixtures/games/madeby/RULES.md", "utf8") });
  // the catalog's saved drawings are in the bucket, as after the night (stand-in pictures: the bytes are not the point, the keys are)
  const catalog = JSON.parse(readFileSync(ROOT + "/tests/fixtures/games/madeby/catalog.json", "utf8"));
  const keys = [...new Set(catalog.flatMap((e) => (e.art?.saved ?? []).map((d) => d.key)))];
  for (const [i, k] of keys.entries()) r2Put(state, artKey(k), stubPng(i % 6));
  const g = await createGame(state, { slug: "madeby", name: "Made by", repo: "busterbenson/madeby", rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const ada = await join(srv.base, "madeby", g.code, { email: "ada@example.com", name: "Ada", color: "teal" });
  startPlaying(state, "madeby");
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'madeby'")[0].id;
  const T = "/madeby/api/tickets";
  const open = async () => { const r = await ada.post(T, {}); if (r.status !== 200) throw new Error(`open: ${r.status} ${r.text}`); return Number(r.data.ticket.slice(1)); };
  // three tickets by the API (right columns; a player holds one draft at a time, so each is filled in before the next opens), renumbered and filled the way the live game has them
  const real = JSON.parse(readFileSync(ROOT + "/tests/fixtures/w28-ticket.json", "utf8"));
  const set = (n, to, o) => d1(state, `UPDATE tickets SET number = ${to}, title = ${sq(o.title)}, brief = ${sq(o.brief)}, makes = ${sq(JSON.stringify(o.makes))}, state = '${o.state ?? "Done"}', drafted = 1, estimate = ${o.estimate}, price = ${o.price}, paid = ${o.price}, paid_at = 'x', approved_at = '2026-12-08T08:00:57.917Z' WHERE game_id = '${gid}' AND number = ${n}`);
  set(await open(), 28, { title: real.title, brief: real.brief, makes: real.makes, estimate: 2, price: 8 });
  set(await open(), 1, { title: "Grass", brief: "Grass tiles.", makes: [], estimate: 1, price: 0 });
  set(await open(), 30, { title: "A lantern that never goes out, however long the night and however hard the wind blows over the north hill", brief: "A lantern.", makes: [{ kind: "rule", num: null, draft: "A lantern can be lit by anyone." }], estimate: 1, price: 0 });
  // W41: five entries, none built (Ready: it has not been made yet), so each stays a full card; W42: one entry not built and four built, so one card and four rows
  const unbuilt = (name, kind, attrs, flavor) => ({ kind: "entry", name, catalogKind: kind, attrs, flavor, needsBuild: [] });
  set(await open(), 41, { title: "Five things for the market", brief: "Five things.", state: "Ready", makes: [unbuilt("Moon lamp", "item", {}, { look: "a pale lamp" }), unbuilt("Salt cart", "structure", {}, { look: "a low cart" }), unbuilt("Tin bell", "item", {}, { look: "a small bell" }), unbuilt("Reed hut", "structure", {}, { look: "a hut of reeds" }), unbuilt("Fox", "creature", {}, { look: "a red fox" })], estimate: 1, price: 0 });
  set(await open(), 42, { title: "Brass and a lamp", brief: "Brass things.", makes: [unbuilt("Moon lamp", "item", {}, { look: "a pale lamp" })], estimate: 1, price: 0 });
  const tid = (n) => d1(state, `SELECT id FROM tickets WHERE game_id = '${gid}' AND number = ${n}`)[0].id;
  real.tasks.forEach((t, i) => d1(state, `INSERT INTO ticket_tasks (ticket_id, pos, text, done, done_day) VALUES ('${tid(28)}', ${i + 1}, ${sq(t.text)}, 1, ${t.done_day})`));
  for (const l of real.log) d1(state, `INSERT INTO ticket_log (ticket_id, day, kind, text, at) VALUES ('${tid(28)}', ${l.day}, ${sq(l.kind)}, ${sq(l.text)}, ${sq(l.at)})`);
  const get = async (n) => { const r = await ada.get(`${T}/W${n}`); if (r.status !== 200) throw new Error(`get W${n}: ${r.status} ${r.text.slice(0, 200)}`); return r.data.ticket; };

  // ---- server half: what the ticket made, from the catalog
  const w28 = await get(28);
  const names = w28.entry_views.map((v) => v.name);
  check("W28 stores 1 entry and the catalog holds 17 made by it: the ticket shows all 17, the stored one first", names.length === 17 && names[0] === "Red Grass" && names.includes("Jade Grass") && names.includes("Buff Grass"), JSON.stringify(names));
  check("W28's entries each show their catalog id", w28.entry_views.map((v) => v.id).join() === ["T5", ...Array.from({ length: 16 }, (_, i) => `T${i + 6}`)].join(), w28.entry_views.map((v) => v.id).join());
  check("W28's stored rules and uses stay as they were, once each", w28.makes.filter((m) => m.kind === "rule").length === 3 && w28.makes.filter((m) => m.kind === "uses").length === 1 && w28.makes.filter((m) => m.kind === "entry").length === 17, JSON.stringify(w28.makes.map((m) => m.kind)));
  check("W28's built entries keep their saved drawings", w28.entry_views.filter((v) => v.art && ((v.art.saved?.length ?? 0) > 0 || v.art.shown)).length === 17);
  const w1 = await get(1);
  check("a ticket that stores nothing but made Grass shows the Grass card", w1.entry_views.length === 1 && w1.entry_views[0].name === "Grass" && w1.entry_views[0].id === "T1", JSON.stringify(w1.entry_views.map((v) => v.name)));
  const w41 = await get(41), w42 = await get(42);
  check("an unbuilt 5-entry ticket shows all five, none with a catalog id", w41.entry_views.length === 5 && w41.entry_views.every((v) => !v.id) && w41.entry_views.map((v) => v.kind).join() === "item,structure,item,structure,creature", JSON.stringify(w41.entry_views.map((v) => [v.name, v.kind, v.id])));
  check("a ticket with one unbuilt entry and four built ones shows the unbuilt one first, then the four", w42.entry_views.length === 5 && !w42.entry_views[0].id && w42.entry_views.slice(1).map((v) => v.id).join() === "T23,T24,T25,T26", JSON.stringify(w42.entry_views.map((v) => v.id)));
  const w30 = await get(30);
  check("a ticket that made nothing shows no entries and keeps its stored rule", w30.entry_views.length === 0 && w30.makes.length === 1 && w30.makes[0].kind === "rule");
  const dr = await ada.post(T, {}); const dn = dr.data.ticket;
  d1(state, `UPDATE tickets SET number = 40 WHERE number = ${Number(dn.slice(1))}`);   // the catalog has an entry madeBy W40 (T22): a draft carrying that number must not claim it
  check("a draft is never padded from the catalog, even when the catalog has an entry made by its number", (await get(40)).entry_views.length === 0 && (await get(40)).state === "Draft");

  // ---- browser half
  const cookie = [...ada.jar].find(([k]) => k === "s|/madeby")[1];
  if (process.env.MADE_SERVE) { console.log("SERVE", srv.base, cookie); await new Promise((res) => setTimeout(res, Number(process.env.MADE_SERVE) * 1000)); }
  const r = await promisify(execFile)(PYTHON, [ROOT + "/tests/browser-ticket-made.py", srv.base, shots || "-", cookie], { timeout: 240000, maxBuffer: 1 << 24 });
  process.stdout.write(r.stdout);
} catch (e) {
  failed = true;
  if (e.stdout) process.stdout.write(e.stdout);
  console.log("  FAIL  " + (e.stderr || e.message));
} finally {
  await srv?.stop(); await stub?.stop();
  try { if (state.includes("promptocracy-test-")) rmSync(state, { recursive: true, force: true }); } catch {}
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(failed ? 1 : 0);
