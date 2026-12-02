// The stored cut-out of every drawing (rule 801.2), on a real `wrangler dev` with a LOCAL D1 and a LOCAL R2 bucket. The image model is the tests'
// stand-in (ART_STUB: `page` draws a figure on a white page, `seeded` a full-bleed picture) and the look is ART_CHECK_STUB; the live model is never
// called, so what the stand-in proves is the cut, the storage, the routes and the redraw around it, NOT what Flux draws. What is real here: the Worker
// bundle, D1 and R2 (local), the cutter, and Rickshaw's own saved drawings (tests/fixtures/drawings) cut inside the Worker by the operator's moderator
// routes, with the CPU measured from the workerd process. Run: node tests/art-cuts.mjs
import { CUT_VERSION } from "../public/js/cutout.js";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join as pjoin } from "node:path";
import { ROOT, client, createGame, d1, freePort, join, migrate, newState, r2Delete, r2Get, r2Put, startRulesStub, startServer } from "./lib.mjs";
import { artCutKey, artKey, tmpCutKey, tmpKey } from "../src/lib/art.js";
import { decodeImage } from "../src/lib/art-cut.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const until = async (f, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) return null; await new Promise((r) => setTimeout(r, 250)); } };

const SRV_PORT = await freePort(), TOKEN = "mod-token-0123456789abcdefghij";
const state = newState();
let srv = null, rules = null;
const startSrv = (mode, extra = []) => startServer(state, SRV_PORT, [...extra, "DEV_MODE=1", `SITE_URL=http://localhost:${SRV_PORT}`, `RULES_BASE_URL=${rules.base}`, `ART_STUB=${mode}`, "ART_CHECK_STUB=pass"]);
// CPU seconds the Worker's own processes have used: wrangler's child tree, summed from ps (10 ms resolution)
const cpu = () => {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,cputime="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/));
  const kids = new Map(); for (const [pid, ppid, t] of rows) { (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)).push([pid, t]); }
  const secs = (t) => t.split(":").reduce((a, v) => a * 60 + parseFloat(v), 0);
  let total = 0; const walk = (pid) => { for (const [k, t] of kids.get(pid) ?? []) { total += secs(t); walk(k); } };
  walk(String(srv.pid));
  return total;
};
try {
  migrate(state);
  rules = await startRulesStub(await freePort(), { "/busterbenson/kn/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "kn", name: "Cuts", max: 6, rulesBase: rules.base, repo: "busterbenson/kn" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  d1(state, "INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-11-10T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  srv = await startSrv("page");
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'kn'")[0].id;
  d1(state, `UPDATE games SET moderator_token_hash = '${sha(TOKEN)}', status = 'playing', day = 1, phase = 'open' WHERE id = '${gid}'; INSERT OR IGNORE INTO days (game_id, n, starts_at, ends_at, status) VALUES ('${gid}', 1, '2000-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'open')`);
  const Ana = await join(A, "kn", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const Bo = await join(A, "kn", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  const visitor = client(A);
  d1(state, `INSERT OR IGNORE INTO day_turns (game_id, day, player_id) SELECT '${gid}', 1, id FROM players WHERE game_id = '${gid}'`);
  const T = "/kn/api/tickets", ART = "/kn/art";
  const tk = (n) => d1(state, `SELECT * FROM tickets WHERE game_id = '${gid}' AND number = ${n}`)[0];
  const refs = (n) => d1(state, `SELECT * FROM art_refs WHERE ticket_id = '${tk(n).id}' ORDER BY id`);
  const draws = (n) => d1(state, `SELECT * FROM art_draws WHERE ticket_id = '${tk(n).id}' ORDER BY id`);
  const cutRow = (h) => d1(state, `SELECT * FROM art_cuts WHERE hash = '${h}'`)[0] ?? null;
  const draft = async (c, name, kind, prompt = "a thing") => {
    const o = await c.post(T, {}), n = Number(String(o.data.ticket).slice(1));
    d1(state, `UPDATE tickets SET drafted = 1, title = 'A ${name}', brief = 'A ${name}.', makes = '${J([{ kind: "entry", name, catalogKind: kind, art: { prompt } }])}' WHERE game_id = '${gid}' AND number = ${n}`);
    return n;
  };
  const get = (c, path) => { const cookie = c.cookieFor(path); return fetch(A + path, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(20000) }); };
  const redraw = (c, n, entry) => c.post(`${T}/W${n}/art`, { entry, action: "redraw", note: "a little different" });

  console.log("migration 0031");
  const refused = (sql) => { try { d1(state, sql); return false; } catch { return true; } };
  check("art_cuts exists, empty; a hash must be 64 lowercase hex; a state must be one of the six", d1(state, "SELECT COUNT(*) AS n FROM art_cuts")[0].n === 0
    && refused("INSERT INTO art_cuts (hash, version, state, created_at) VALUES ('../x', 1, 'done', 'x')") && refused(`INSERT INTO art_cuts (hash, version, state, created_at) VALUES ('${"a".repeat(64)}', 1, 'bogus', 'x')`));

  console.log("a new drawing is cut when it is drawn (the stand-in draws a figure on a white page)");
  const w1 = await draft(Ana, "Frog", "creature", "a frog");
  const r1 = await redraw(Ana, w1, "Frog");
  check("Redraw starts a draw", r1.status === 200 && r1.data.redrawing === true, r1.text);
  await until(() => draws(w1).length === 1 && draws(w1)[0].state !== "pending" && refs(w1).length === 1);
  const h1 = refs(w1)[0]?.hash;
  await until(() => h1 && cutRow(h1));
  const c1 = cutRow(h1);
  check("the draw is done with nothing recorded against it; one art_cuts row says done, with a stance and the fractions", draws(w1)[0].state === "done" && draws(w1)[0].reason === null && c1?.state === "done" && c1.version === CUT_VERSION && c1.w > 0 && c1.rx > 0 && c1.figure > 0.1 && c1.cleared > 0.5, J([draws(w1), c1]));
  const orig = r2Get(state, tmpKey(h1)), cutPng = r2Get(state, tmpCutKey(h1));
  check("the original is under tmp/<hash> untouched (its key is its own SHA-256); the cut is a PNG under tmp/cut/<hash> whose size is the row's w x h; nothing under art/ yet", sha(orig) === h1 && !!cutPng && decodeImage(cutPng)?.width === c1.w && decodeImage(cutPng)?.height === c1.h && r2Get(state, artCutKey(h1)) === null && r2Get(state, artKey(h1)) === null);
  const cr = await get(Ana, `${ART}/${h1}/cut`);
  check("the owner gets the cut at /art/<hash>/cut: an image/png, private and not stored while it is a draft, the same bytes", cr.status === 200 && cr.headers.get("content-type") === "image/png" && cr.headers.get("cache-control") === "private, no-store" && sha(Buffer.from(await cr.arrayBuffer())) === sha(cutPng));
  const vr = await get(visitor, `${ART}/${h1}/cut`), vo = await get(visitor, `${ART}/${h1}`);
  check("a stranger gets 404 for another player's draft cut, exactly as for the draft itself (same access gate)", vr.status === 404 && vo.status === 404);
  check("a hash that was never drawn, and one that is not a hash, are 404 at /cut", (await get(Ana, `${ART}/${"d".repeat(64)}/cut`)).status === 404 && (await get(Ana, `${ART}/not-a-hash/cut`)).status === 404);
  const view = (await Ana.get(`${T}/W${w1}`)).data.ticket.entry_views[0].art;
  check("the ticket page says this drawing has a cut (an additive field, drawings[].cut)", view.drawings[0].cut === true && view.shown === h1, J(view));

  console.log("saving the drawing copies its cut beside it (art/cut/<hash>)");
  const s1 = await Ana.post(`${T}/W${w1}/art`, { entry: "Frog", action: "save", hash: h1 });
  check("Save: art/<hash> and art/cut/<hash> both exist, the cut is the same bytes as tmp/cut/<hash>", s1.status === 200 && sha(r2Get(state, artKey(h1)) ?? new Uint8Array()) === h1 && sha(r2Get(state, artCutKey(h1)) ?? new Uint8Array()) === sha(cutPng));
  d1(state, `UPDATE tickets SET state = 'Proposed', proposed_at = '2026-11-10T18:00:00.000Z' WHERE id = '${tk(w1).id}'`);
  const pub = await get(visitor, `${ART}/${h1}/cut`);
  check("once the ticket has left Draft anyone may see the cut, cacheable", pub.status === 200 && /^public/.test(pub.headers.get("cache-control")));
  d1(state, `UPDATE tickets SET state = 'Draft', proposed_at = NULL WHERE id = '${tk(w1).id}'`);

  console.log("the cut row and the saved cut stay together; a cut with no stance is no cut; a drawing both drafted and saved; undo is the game's own");
  const w6 = await draft(Ana, "Skink", "creature", "a skink");
  await redraw(Ana, w6, "Skink");
  await until(() => draws(w6).length === 1 && draws(w6)[0].state === "done" && refs(w6).length === 1);
  const h6 = refs(w6)[0].hash;
  await until(() => cutRow(h6));
  d1(state, `UPDATE art_cuts SET w = NULL WHERE hash = '${h6}'`);
  const v6 = (await Ana.get(`${T}/W${w6}`)).data.ticket.entry_views[0].art;
  check("a row with no stance is not a cut: the ticket page says cut false (the board would say null)", v6.drawings[0].cut === false, J(v6.drawings));
  d1(state, `DELETE FROM art_cuts WHERE hash = '${h6}'`);   // the row is lost while tmp/cut/<hash> stays
  check("(setup) the cut picture is in tmp/cut and has no row", !!r2Get(state, tmpCutKey(h6)) && cutRow(h6) === null);
  const s6 = await Ana.post(`${T}/W${w6}/art`, { entry: "Skink", action: "save", hash: h6 });
  check("Save never copies a cut that has no row: art/cut/<hash> exists only together with an art_cuts row (done, a stance)", s6.status === 200 && !!r2Get(state, artCutKey(h6)) && cutRow(h6)?.state === "done" && cutRow(h6)?.w > 0, J(cutRow(h6)));
  const mod = (path, method = "GET", body = null) => fetch(`${A}/kn/api/moderator/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, ...(body ? { body: J(body) } : {}), signal: AbortSignal.timeout(60000) }).then((r) => r.json());
  const w7 = await draft(Bo, "Skink", "creature", "a skink");   // a second ticket drafting the same bytes
  d1(state, `INSERT INTO art_refs (hash, game_id, ticket_id, entry_name, prompt, saved, is_default, created_at) VALUES ('${h6}', '${gid}', '${tk(w7).id}', 'Skink', 'p', 0, 0, '2026-11-10T18:30:00.000Z')`);
  const listed = (await mod("uncut-drawings?drafts=1")).drawings.find((c) => c.hash === h6);
  check("a drawing that is both a draft and saved is listed once as saved and, with its cut in art/cut, as cut (the sweep does not report it left to cut)", listed?.source === "saved" && listed?.cut === "done", J(listed));
  d1(state, `DELETE FROM art_refs WHERE ticket_id = '${tk(w7).id}'`);
  await createGame(state, { slug: "kn2", name: "Other", max: 6, rulesBase: rules.base, repo: "busterbenson/kn" });
  const gid2 = d1(state, "SELECT id FROM games WHERE slug = 'kn2'")[0].id;
  d1(state, `INSERT INTO art_refs (hash, game_id, ticket_id, entry_name, prompt, saved, is_default, created_at) VALUES ('${h6}', '${gid2}', '${tk(w7).id}', 'Skink', 'p', 1, 0, '2026-11-10T18:30:00.000Z')`);
  const un = await mod("uncut-drawings", "POST", { hashes: [h6] });
  check("--undo in one game leaves the cut of bytes another game also uses (same hash, same stored object)", un.removed === 0 && !!r2Get(state, artCutKey(h6)) && cutRow(h6)?.state === "done", J(un));
  d1(state, `DELETE FROM art_refs WHERE game_id = '${gid2}'`);
  const un2 = await mod("uncut-drawings", "POST", { hashes: [h6] });
  check("and removes it once nothing of another game uses it", un2.removed === 1 && cutRow(h6) === null && r2Get(state, artCutKey(h6)) === null, J(un2));
  d1(state, `DELETE FROM art_refs WHERE ticket_id = '${tk(w6).id}'`); r2Delete(state, artKey(h6)); r2Delete(state, tmpKey(h6));   // the later sweep counts only its own drawings

  console.log("a tile is never cut");
  const w2 = await draft(Bo, "Grass", "tile", "grass");
  await redraw(Bo, w2, "Grass");
  await until(() => draws(w2).length === 1 && draws(w2)[0].state === "done");
  const ht = refs(w2)[0]?.hash;
  check("a tile's drawing is stored as drawn: no art_cuts row, no cut object, /cut is 404", !!ht && cutRow(ht) === null && r2Get(state, tmpCutKey(ht)) === null && (await get(Bo, `${ART}/${ht}/cut`)).status === 404);

  console.log("a cut that fails: the drawing is redrawn once, like a failed look (creature, structure), and only those");
  await srv.stop();
  srv = await startSrv("seeded");
  const w3 = await draft(Ana, "Toad", "creature", "a toad"), w4 = await draft(Bo, "Flower", "item", "a flower");
  await redraw(Ana, w3, "Toad"); await redraw(Bo, w4, "Flower");
  await until(() => draws(w3).length === 1 && draws(w3)[0].state === "done" && draws(w4).length === 1 && draws(w4)[0].state === "done");
  await until(() => /cut: nopage/.test(draws(w3)[0].reason ?? ""));
  const ha = refs(w3)[0].hash;
  check("a full-bleed picture of a creature has no page: art_cuts says nopage, no cut object, and the draw says check failed: cut: nopage", cutRow(ha)?.state === "nopage" && r2Get(state, tmpCutKey(ha)) === null && /^check failed: cut: nopage$/.test(draws(w3)[0].reason), J([cutRow(ha), draws(w3)]));
  check("the same for an item records nopage but is NOT redrawn: its draw has no reason (an item is shown as drawn)", cutRow(refs(w4)[0].hash)?.state === "nopage" && draws(w4)[0].reason === null);
  await Ana.get(`${T}/W${w3}`);   // the requester's next read starts the one redraw (redrawFailed)
  await until(() => draws(w3).length === 2 && draws(w3)[1].state === "done");
  await until(() => /cut: nopage/.test(draws(w3)[1]?.reason ?? ""));
  check("the redraw is made once and its failed cut says 'check failed again' (recorded, shown as drawn)", draws(w3).length === 2 && /^check failed again: cut: nopage$/.test(draws(w3)[1].reason), J(draws(w3)));
  await Ana.get(`${T}/W${w3}`); await Ana.get(`${T}/W${w3}`);
  await new Promise((r) => setTimeout(r, 1500));
  check("and never a third: further reads start nothing", draws(w3).length === 2);
  check("a tests' stand-in model that is not looked at is not judged by its cut (every other test's drawings stay as they were): ART_CHECK_STUB unset, ART_STUB=seeded → no reason", await (async () => {
    await srv.stop();
    srv = await startServer(state, SRV_PORT, ["DEV_MODE=1", `SITE_URL=http://localhost:${SRV_PORT}`, `RULES_BASE_URL=${rules.base}`, "ART_STUB=seeded"]);
    const w5 = await draft(Ana, "Newt", "creature", "a newt");
    await redraw(Ana, w5, "Newt");
    await until(() => draws(w5).length === 1 && draws(w5)[0].state === "done");
    await until(() => refs(w5)[0] && cutRow(refs(w5)[0].hash));
    return cutRow(refs(w5)[0].hash)?.state === "nopage" && draws(w5)[0].reason === null;
  })());
  await srv.stop();
  srv = await startSrv("webp");
  const w8 = await draft(Ana, "Gecko", "creature", "a gecko");
  await redraw(Ana, w8, "Gecko");
  await until(() => draws(w8).length === 1 && draws(w8)[0].state === "done" && refs(w8).length === 1);
  await until(() => cutRow(refs(w8)[0].hash));
  await Ana.get(`${T}/W${w8}`); await Ana.get(`${T}/W${w8}`);
  await new Promise((r) => setTimeout(r, 1500));
  check("a WebP creature is 'unsupported' (the cutter cannot read it) and is NOT redrawn: a second model call could not help, so the draw has no reason and there is one draw", cutRow(refs(w8)[0].hash)?.state === "unsupported" && draws(w8).length === 1 && draws(w8)[0].reason === null, J([cutRow(refs(w8)[0].hash), draws(w8)]));
  await srv.stop();
  srv = await startSrv("page");

  console.log("the sweep of the drawings that already exist: Rickshaw's own saved drawings, cut inside the Worker (real bytes, local D1 and R2)");
  const FIX = pjoin(ROOT, "tests/fixtures/drawings");
  const SET = [["C2-thermostat-of-doom.jpg", "The Thermostat of Doom", "creature"], ["C3-unread-inbox.jpg", "The Unread Inbox", "creature"], ["C8-doomscroll.jpg", "The Doomscroll", "creature"], ["C11-helpful-robot.jpg", "The Helpful Robot", "creature"], ["C12-pancake.jpg", "Pancake", "creature"], ["S1-house.jpg", "House", "structure"], ["I1-flower.jpg", "Flower", "item"], ["T1-grass.jpg", "Grass", "tile"]];
  const real = [];
  for (const [f, name, kind] of SET) {
    const bytes = readFileSync(pjoin(FIX, f)), hash = sha(bytes), n = await draft(Ana, name, kind, "p");
    d1(state, `UPDATE tickets SET state = 'Ready' WHERE game_id = '${gid}' AND number = ${n}`);
    d1(state, `INSERT OR IGNORE INTO art_objects (hash, size_bytes, content_type, model, created_at) VALUES ('${hash}', ${bytes.length}, 'image/jpeg', 'flux', '2026-11-10T18:00:00.000Z')`);
    d1(state, `INSERT INTO art_refs (hash, game_id, ticket_id, entry_name, prompt, saved, is_default, created_at) VALUES ('${hash}', '${gid}', '${tk(n).id}', '${name}', 'p', 1, 1, '2026-11-10T18:00:00.000Z')`);
    r2Put(state, artKey(hash), bytes, "image/jpeg");
    real.push({ f, name, kind, hash, bytes });
  }
  const script = (...args) => execFileSync(process.execPath, [pjoin(ROOT, "scripts/cut-drawings.mjs"), "kn", ...args], { env: { PATH: process.env.PATH, PROMPTOCRACY_API: A, PROMPTOCRACY_MODERATOR_TOKEN_KN: TOKEN }, encoding: "utf8", timeout: 300000 });
  const rowsBefore = d1(state, "SELECT COUNT(*) AS n FROM art_cuts")[0].n;
  const dry = script();
  console.log(dry.split("\n").map((l) => "        " + l).join("\n"));
  const mine = real.filter((r) => r.kind !== "tile");
  check("a dry run (the default) counts the games' drawings by kind, says all are still to cut, and predicts every real drawing ends done (the cut is run on the public originals, locally)", /kn: 8 drawings \(creature 6, item 1, structure 1\)/.test(dry) && /would end: done 7/.test(dry) && !/Grass/.test(dry.replace(/Grass 0/, "")), dry);
  check("a dry run lists no tile (Grass) and writes nothing: art_cuts has the rows it had, no cut object exists", d1(state, "SELECT COUNT(*) AS n FROM art_cuts")[0].n === rowsBefore && mine.every((r) => r2Get(state, artCutKey(r.hash)) === null));
  const bad = await fetch(`${A}/kn/api/moderator/cut-drawings`, { method: "POST", headers: { authorization: "Bearer not-the-token-0123456789", "content-type": "application/json" }, body: J({ hashes: [mine[0].hash] }) });
  const badList = await fetch(`${A}/kn/api/moderator/uncut-drawings`);
  check("the routes are the moderator's: a wrong token or none is 401 and cuts nothing", bad.status === 401 && badList.status === 401 && cutRow(mine[0].hash) === null);
  const post = (path, hashes) => fetch(`${A}/kn/api/moderator/${path}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: J({ hashes }), signal: AbortSignal.timeout(120000) });
  check("a hash the game does not know, a tile's hash and more than 10 hashes are refused or marked unknown, never cut", (await (await post("cut-drawings", ["f".repeat(64)])).json()).cut[0].state === "unknown" && (await (await post("cut-drawings", [real.find((r) => r.kind === "tile").hash])).json()).cut[0].state === "unknown" && (await post("cut-drawings", Array(11).fill("a".repeat(64)))).status === 400);

  // CPU: one cut per request, the workerd process tree's CPU read before and after (a warm-up first: the first call compiles the cutter)
  await post("cut-drawings", [mine[0].hash]);
  const per = [];
  for (const r of mine.slice(1).concat(mine.slice(0, 1))) {
    if (r === mine[0]) d1(state, `DELETE FROM art_cuts WHERE hash = '${r.hash}'`);   // the warm-up's, so the first drawing is measured too
    const c0 = cpu(), t0 = Date.now(), res = await (await post("cut-drawings", [r.hash])).json(), ms = Date.now() - t0, used = cpu() - c0;
    per.push({ f: r.f, state: res.cut[0].state, ms, cpu: Math.round(used * 100) / 100 });
  }
  console.log("        CPU per cut in local workerd (ps cputime of the Worker tree; wall ms of the request):\n" + per.map((p) => `          ${p.f.padEnd(24)} ${p.state.padEnd(5)} cpu ${p.cpu.toFixed(2)} s   wall ${p.ms} ms`).join("\n"));
  const avg = per.reduce((s, p) => s + p.cpu, 0) / per.length, max = Math.max(...per.map((p) => p.cpu));
  console.log(`        average ${avg.toFixed(2)} s, worst ${max.toFixed(2)} s CPU per cut (1024 x 1024 JPEG in, 512 px PNG out)`);
  check("every real drawing is cut in the Worker: done, a PNG under art/cut/<hash> (they are saved), its row's w x h are the picture's, the original bytes are exactly as they were", per.every((p) => p.state === "done") && mine.every((r) => { const row = cutRow(r.hash), png = r2Get(state, artCutKey(r.hash)); return row?.state === "done" && png && decodeImage(png).width === row.w && sha(r2Get(state, artKey(r.hash))) === r.hash; }));
  check("the Worker's cut equals the node cut of the same bytes (one cutter, no second copy): stance and PNG identical", await (async () => { const { cutBytes } = await import("../src/lib/art-cut.js"); const r = mine[4], n = cutBytes(r.bytes, r.kind), row = cutRow(r.hash), png = r2Get(state, artCutKey(r.hash)); return n.state === row.state && n.stance.cx === row.cx && n.stance.rx === row.rx && n.stance.front === row.front && sha(n.png) === sha(png); })());
  check("a cut is cheap enough for a Worker request (under 2 s of CPU each locally; the paid plan allows 30 s per request, the free plan 10 ms)", max < 2, `worst ${max}`);
  const served = await get(visitor, `${ART}/${mine[0].hash}/cut`);
  check("a saved drawing in a Ready ticket serves its cut to a stranger", served.status === 200 && served.headers.get("content-type") === "image/png");

  console.log("--apply, a second run, --undo");
  d1(state, "DELETE FROM art_cuts");
  const applied = script("--apply");
  check("--apply cuts all eight (the seven fixtures and the Frog saved above; never the tile), 10 to a request, and says none are left", /cut now: done 8/.test(applied) && /left to cut: 0/.test(applied) && d1(state, "SELECT COUNT(*) AS n FROM art_cuts WHERE state = 'done'")[0].n === 8, applied);
  const again = script();
  check("a second run lists nothing to cut", /to cut: 0/.test(again) && /already cut: 8 \(done 8\)/.test(again), again);
  r2Delete(state, artCutKey(mine[2].hash));   // a saved drawing's cut picture lost (a copy that failed) while its row still says done
  const lost = script();
  check("a row that says done whose picture is missing is listed as still to cut, and --apply makes it again (not trusted on the row alone)", /to cut: 1 /.test(lost) && /already cut: 7 /.test(lost) && /cut now: done 1/.test(script("--apply")) && !!r2Get(state, artCutKey(mine[2].hash)), lost);
  const etag = (await get(visitor, `${ART}/${mine[2].hash}/cut`)).headers.get("etag"), etag0 = (await get(visitor, `${ART}/${mine[2].hash}`)).headers.get("etag");
  check("the cut's ETag carries the cutter's version and differs from the original's (a new CUT_VERSION cannot be answered with a stale body)", /^"[0-9a-f]{64}-c\d+"$/.test(etag) && etag !== etag0, `${etag} ${etag0}`);
  const undone = script("--undo");
  check("--undo removes the cuts (rows and pictures) and leaves every original", /removed 8 cuts/.test(undone) && mine.every((r) => cutRow(r.hash) === null && r2Get(state, artCutKey(r.hash)) === null && sha(r2Get(state, artKey(r.hash))) === r.hash), undone);
  check("after --undo the cut route is 404 again (the views fall back to the original)", (await get(visitor, `${ART}/${mine[0].hash}/cut`)).status === 404 && (await get(visitor, `${ART}/${mine[0].hash}`)).status === 200);
  script("--apply");

  console.log("the daily sweep takes a deleted drawing's cut with it, and keeps a kept drawing's");
  const cron = async () => { const r = await fetch(`${srv.base}/__scheduled?cron=15+3+*+*+*`, { signal: AbortSignal.timeout(30000) }); await r.text(); return r.status; };
  const gone = mine[0], kept = mine[1];
  const goneTicket = d1(state, `SELECT ticket_id FROM art_refs WHERE hash = '${gone.hash}'`)[0].ticket_id;
  d1(state, `UPDATE tickets SET state = 'Shelved', decided_at = '2026-09-01T00:00:00.000Z', updated_at = '2026-09-01T00:00:00.000Z' WHERE id = '${goneTicket}'`);
  d1(state, `UPDATE art_refs SET saved = 1 WHERE hash = '${kept.hash}'`);
  check("the sweep cron answers", await cron() === 200);
  check("the Shelved ticket's drawing, its cut object and its art_cuts row are gone; the other drawing keeps its picture, its cut and its row", r2Get(state, artKey(gone.hash)) === null && r2Get(state, artCutKey(gone.hash)) === null && cutRow(gone.hash) === null && !!r2Get(state, artKey(kept.hash)) && !!r2Get(state, artCutKey(kept.hash)) && cutRow(kept.hash)?.state === "done");
} catch (e) {
  fail++;
  console.log("  FAIL  " + (e.stack || e.message));
} finally {
  await srv?.stop(); await rules?.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
