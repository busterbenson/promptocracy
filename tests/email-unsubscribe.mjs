// Players can stop game emails (Buster, 2026-12-04: "create a way for players to unsubscribe from the emails"). The pure parts first (the signed token, the List-Unsubscribe
// headers on the sender), then a real `wrangler dev` on a throwaway LOCAL D1: notify() skips the email of a player who opted out and keeps the in-game row, a signed link
// in every game email turns emails off with one POST and no sign-in, a sign-in link still reaches an opted-out player, and the Your Stuff switch flips it either way.
// Run: node tests/email-unsubscribe.mjs
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { scratchDir } from "./scratch.mjs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { COLORS, ROOT, client, createGame, d1, freePort, join, migrate, newState, startRulesStub, startServer } from "./lib.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

console.log("the token and the sender (in process)");
const dir = scratchDir("email-unsub-");
writeFileSync(pjoin(dir, "entry.ts"), `export * from ${JSON.stringify(ROOT + "/src/lib/email.ts")}; export * from ${JSON.stringify(ROOT + "/src/lib/unsubscribe.ts")};`);
await build({ entryPoints: [pjoin(dir, "entry.ts")], bundle: true, platform: "node", format: "esm", outfile: pjoin(dir, "out.mjs"), logLevel: "silent" });
const { sendEmail, unsubToken, playerOfUnsubToken, unsubscribeFor } = await import(pjoin(dir, "out.mjs"));
const env = { UNSUBSCRIBE_SECRET: "test-secret" };
const tok = await unsubToken(env, "g1", "p1");
check("a token is made for a player and does not carry an email", typeof tok === "string" && tok.length > 20 && !tok.includes("@"));
check("a valid token gives back exactly that player", (await playerOfUnsubToken(env, "g1", tok)) === "p1");
check("another game's id refuses it", (await playerOfUnsubToken(env, "g2", tok)) === null);
check("a changed player id or signature is refused", (await playerOfUnsubToken(env, "g1", tok.replace("p1", "p2"))) === null && (await playerOfUnsubToken(env, "g1", tok.slice(0, -2) + (tok.endsWith("aa") ? "bb" : "aa"))) === null && (await playerOfUnsubToken(env, "g1", "")) === null && (await playerOfUnsubToken(env, "g1", "junk")) === null);
check("another secret refuses it", (await playerOfUnsubToken({ UNSUBSCRIBE_SECRET: "other" }, "g1", tok)) === null);
check("with no secret outside DEV_MODE no token is made", (await unsubToken({}, "g1", "p1")) === null);

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { if (String(url).startsWith("https://api.resend.com")) { sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); } return realFetch(url, init); };
const resend = { RESEND_API_KEY: "k", MAIL_FROM: "P <p@example.test>" };
await sendEmail(resend, { to: "a@x.test", subject: "s", text: "t", headers: { "List-Unsubscribe": "<https://x.test/one/unsubscribe?t=abc>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
await sendEmail(resend, { to: "a@x.test", subject: "s", text: "t" });
globalThis.fetch = realFetch;
check("a game email goes to Resend with List-Unsubscribe and the one-click Post header", sent[0]?.headers?.["List-Unsubscribe"] === "<https://x.test/one/unsubscribe?t=abc>" && sent[0]?.headers?.["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click", JSON.stringify(sent[0]));
check("a sign-in email carries no such header", sent[1] && !("headers" in sent[1]), JSON.stringify(sent[1]));
let cf = null;
await sendEmail({ EMAIL: { send: async (m) => { cf = m; } }, MAIL_FROM: "P <p@example.test>" }, { to: "a@x.test", subject: "s", text: "t", headers: { "List-Unsubscribe": "<https://x.test/u>" } });
check("the Cloudflare sender is given the same headers", cf?.headers?.["List-Unsubscribe"] === "<https://x.test/u>", JSON.stringify(cf));

let calls = [];
await sendEmail({ EMAIL: { send: async (m) => { calls.push(m); if (m.headers) throw new Error("headers refused"); } }, MAIL_FROM: "P <p@example.test>" }, { to: "a@x.test", subject: "s", text: "t", headers: { "List-Unsubscribe": "<https://x.test/u>" } });
check("if Cloudflare refuses the headers, the email is sent again without them", calls.length === 2 && !calls[1].headers && calls[1].text === "t", JSON.stringify(calls));
check("with no SITE_URL there is no link to give (a relative List-Unsubscribe is invalid)", (await unsubscribeFor(env, { id: "g1", slug: "one" }, "p1", "")) === null && (await unsubscribeFor(env, { id: "g1", slug: "one" }, "p1", "https://x.test"))?.url.startsWith("https://x.test/one/unsubscribe?t="));

console.log("the Worker");
const state = newState();
let srv = null, stub = null;
try {
  migrate(state);
  stub = await startRulesStub(await freePort(), { "/busterbenson/one/main/RULES.md": "# Rules\n", "/busterbenson/two/main/RULES.md": "# Rules\n" });
  const one = await createGame(state, { slug: "one", name: "Game One", repo: "busterbenson/one", max: 6, rulesBase: stub.base });
  const two = await createGame(state, { slug: "two", name: "Game Two", repo: "busterbenson/two", max: 6, rulesBase: stub.base });
  srv = await startServer(state, await freePort(), ["DEV_MODE=1", "SITE_URL=http://example.test", "UNSUBSCRIBE_SECRET=test-secret", `RULES_BASE_URL=${stub.base}`]);
  const A = srv.base;
  const ada = await join(A, "one", one.code, { email: "ada@example.com", name: "Ada", color: COLORS[0] });
  const bo = await join(A, "one", one.code, { email: "bo@example.com", name: "Bo", color: COLORS[1] });
  const zed = await join(A, "two", two.code, { email: "ada@example.com", name: "Ada", color: COLORS[0] });
  const off = (email, slug = "one") => d1(state, `SELECT emails_off_at FROM players WHERE email = '${email}' AND game_id = (SELECT id FROM games WHERE slug = '${slug}')`)[0].emails_off_at;
  const mailTo = (email, like) => d1(state, `SELECT subject, body FROM outbox WHERE to_addr = '${email}' AND subject LIKE '${like}' ORDER BY id`);
  const linkIn = (body) => /(http:\/\/example\.test\/[a-z]+\/unsubscribe\?t=[^\s]+)/.exec(body)?.[1];

  const m0 = mailTo("ada@example.com", "Game One: %");
  const link = linkIn(m0[0]?.body || "");
  check("a game email ends with an unsubscribe link and the link carries no email address", !!link && !link.includes("@") && !decodeURIComponent(link).includes("example.com"), m0[0]?.body);
  const path = link ? new URL(link).pathname + new URL(link).search : "/one/unsubscribe?t=missing";
  const bare = client(A);

  const g = await bare.get(path);
  check("GET shows the confirm page and changes nothing", g.status === 200 && g.text.includes("Stop game emails for Game One") && g.text.includes("<form") && off("ada@example.com") === null, g.text.slice(0, 300));
  const bad = await bare.get(path.replace(/.$/, (c) => (c === "a" ? "b" : "a")));
  check("the page sends no Referer to other sites (the token is in its query; the whole site sets same-origin)", g.headers.get("referrer-policy") === "same-origin");
  const head = await bare.req("HEAD", path);
  check("HEAD changes nothing", head.status === 200 && off("ada@example.com") === null);
  check("a tampered token is refused on GET and shows no form", bad.status === 400 && !bad.text.includes("<form"), String(bad.status));
  const badPost = await bare.form(path.replace(/.$/, (c) => (c === "a" ? "b" : "a")), { "List-Unsubscribe": "One-Click" });
  check("a tampered token changes nothing on POST", badPost.status === 400 && off("ada@example.com") === null);
  const wrong = await bare.form(path.replace("/one/", "/two/"), { "List-Unsubscribe": "One-Click" });
  check("a token used on another game is refused, and the player there is untouched", wrong.status === 400 && off("ada@example.com") === null && off("ada@example.com", "two") === null);

  const p1 = await bare.req("POST", path, undefined, { "content-type": "application/x-www-form-urlencoded" }, "List-Unsubscribe=One-Click");
  const t1 = off("ada@example.com");
  check("a one-click POST with no cookie and no Origin turns Ada's emails off, in this game only", p1.status === 200 && !!t1 && off("bo@example.com") === null && off("ada@example.com", "two") === null && /Game emails are off/.test(p1.text) && !/Turn them back on/.test(p1.text), p1.text.slice(0, 300));
  const p2 = await bare.req("POST", path, undefined, { "content-type": "application/x-www-form-urlencoded" }, "List-Unsubscribe=One-Click");
  check("a second POST is the same answer and does not move the time", p2.status === 200 && off("ada@example.com") === t1);

  const before = d1(state, "SELECT COUNT(*) AS n FROM outbox WHERE to_addr = 'ada@example.com' AND subject LIKE 'Game One: %'")[0].n;
  await join(A, "one", one.code, { email: "cy@example.com", name: "Cy", color: COLORS[2] });
  const after = d1(state, "SELECT COUNT(*) AS n FROM outbox WHERE to_addr = 'ada@example.com' AND subject LIKE 'Game One: %'")[0].n;
  const boMail = mailTo("bo@example.com", "Game One: %").filter((m) => m.body.includes("Cy"));
  check("a notify skips the email of a player who opted out", after === before, `${before} -> ${after}`);
  check("the others still get it, with their own unsubscribe link", boMail.length === 1 && !!linkIn(boMail[0].body) && linkIn(boMail[0].body) !== link);
  const adaNotes = await ada.get("/one/api/notifications");
  check("the opted-out player still gets the in-game row", adaNotes.data.notifications.some((n) => n.kind === "player_joined" && n.body.includes("Cy")), adaNotes.text.slice(0, 200));

  const lr = await client(A).post("/one/api/login", { email: "ada@example.com" });
  const si = d1(state, "SELECT subject, body FROM outbox WHERE to_addr = 'ada@example.com' AND body LIKE '%auth/verify%' ORDER BY id DESC LIMIT 1")[0];
  check("a sign-in link is still sent to an opted-out player, with no unsubscribe link", lr.status === 200 && !!si && !si.body.includes("unsubscribe"), lr.text.slice(0, 200));

  console.log("the Your Stuff switch");
  check("Your Stuff says emails are off for Ada and on for Bo", (await ada.get("/one/api/me/items")).data.emails === false && (await bo.get("/one/api/me/items")).data.emails === true);
  const on = await ada.post("/one/api/me/emails", { on: true });
  check("Ada switches them on from her page", on.status === 200 && on.data.emails === true && off("ada@example.com") === null && (await ada.get("/one/api/me/items")).data.emails === true, on.text);
  const offAgain = await ada.post("/one/api/me/emails", { on: false });
  check("and off again", offAgain.status === 200 && offAgain.data.emails === false && !!off("ada@example.com"));
  check("her switch changes only her own row (Bo's, and Ada in the other game, are untouched)", off("bo@example.com") === null && off("ada@example.com", "two") === null);
  check("the other game's own switch works on its own", (await zed.post("/two/api/me/emails", { on: false })).status === 200 && !!off("ada@example.com", "two"));
  check("a visitor gets 401 and a bad body gets 400", (await client(A).post("/one/api/me/emails", { on: false })).status === 401 && (await ada.post("/one/api/me/emails", { on: "no" })).status === 400);
  check("nothing in the pages or the API shows an email address", !/example\.com/.test((await ada.get("/one/api/me/items")).text) && !/example\.com/.test(g.text) && !/example\.com/.test(p1.text));
  const home = await client(A).get("/one/unsubscribe");
  check("the bare address with no token is refused, not an error page", home.status === 400);
} finally {
  if (srv) await srv.stop();
  if (stub) await stub.stop();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
