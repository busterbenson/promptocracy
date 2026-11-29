// New rule numbers are reserved across open proposals, over the real Worker (rule 103.1): two adds to one block drafted on one day take 405 and 406
// (the second sees the first's draft); one whose number was taken before it was locked in is renumbered at lock-in, never left to collide.
// No model (an add is drafted by code). Run: npm test. Real `wrangler dev`, LOCAL D1 only.
import { rmSync } from "node:fs";
import { client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

const state = newState();
let srv = null, stub = null;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/nums/main/RULES.md": "# Rules\n" });
  const g = await createGame(state, { slug: "nums", name: "Nums", max: 4, rulesBase: stub.base, repo: "busterbenson/nums" });
  d1(state, "CREATE TABLE IF NOT EXISTS dev_controls (key TEXT PRIMARY KEY, value TEXT)");
  d1(state, "INSERT INTO dev_controls (key, value) VALUES ('clock', '2026-03-08T19:00:00.000Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const gid = d1(state, "SELECT id FROM games WHERE slug = 'nums'")[0].id;
  const ana = await join(A, "nums", g.code, { email: "ana@example.com", name: "Ana", color: "teal" });
  const bo = await join(A, "nums", g.code, { email: "bo@example.com", name: "Bo", color: "cobalt" });
  d1(state, `UPDATE games SET status = 'playing', settings = json_set(settings, '$."proposals.per_day"', 3) WHERE id = '${gid}'`);
  await client(A).get("/nums/api/day");
  const P = "/nums/api/proposals";
  const num = (id) => d1(state, `SELECT new_num FROM proposals WHERE id = '${id}'`)[0].new_num;

  const a = await ana.post(P, { kind: "add", target: "400", words: "A tie goes to the older player." });
  const b = await bo.post(P, { kind: "add", target: "400", words: "Players may swap places." });
  check("two players draft an add to block 400 the same day: 405 and 406, not 405 twice", a.status === 200 && b.status === 200 && a.data.proposal.new_num === "405" && b.data.proposal.new_num === "406", a.text + b.text);
  check("the second slip says rule 406", /rule 406 to block 400/.test(b.data.proposal.head) && b.data.proposal.after_text.startsWith("406.1 "));
  const a2 = await ana.post(P, { kind: "add", target: "400", words: "A tie goes to the younger player." });
  check("a player's own earlier draft holds nothing: Ana drafting again does not burn 405 (Bo's 406 holds, so she gets 405)", a2.status === 200 && a2.data.proposal.new_num === "405", a2.text);

  // Bo's draft goes stale: 405 was free when he drafted, and Ana locks hers in first
  d1(state, `UPDATE proposals SET new_num = '405', draft_head = 'Add rule 405 to block 400:', after_text = '405.1 Players may swap places.' WHERE id = '${b.data.proposal.id}'`);
  const ca = await ana.post(`${P}/${a.data.proposal.id}/confirm`, {});
  const cb = await bo.post(`${P}/${b.data.proposal.id}/confirm`, {});
  check("Ana locks in 405; Bo's stale 405 is renumbered 406 at lock-in, words as drafted, the slip shows it",
    ca.status === 200 && cb.status === 200 && ca.data.proposal.new_num === "405" && cb.data.proposal.new_num === "406" && cb.data.proposal.after_text === "406.1 Players may swap places." && /rule 406/.test(cb.data.proposal.head), ca.text + cb.text);
  check("and it is stored, so the ballot and the night read 406", num(b.data.proposal.id) === "406");
} catch (e) {
  fail++;
  console.log("  FAIL  harness error:", e?.stack || e);
  if (srv) console.log(srv.log().slice(-2000));
} finally {
  await srv?.stop(); await stub?.stop();
  try { rmSync(state, { recursive: true, force: true }); } catch {}
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
