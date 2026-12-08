#!/usr/bin/env node
// Records a drawing look (the placement look, src/lib/art.js placementQuestion, or the colour look, colorQuestion) against known drawings, the way
// tests/fixtures/art-check-face.json was recorded: each saved drawing is shown to CHECK_MODEL N times with the question's words, the answers are stored
// with the question's SHA-256, and tests/art.mjs (placement) or tests/art-color.mjs (colour) replays them (no model call) so a wording change breaks the
// hash until the answers are re-recorded.
//   node scripts/record-art-placement.mjs ROWS.json OUT.json [--runs 3] [--look placement|color]
// ROWS.json: {note, rows: [{id, kind, words, file, human: "P"|"F", note, runs?, color?}]}; `file` is the picture (the bytes the board would be given, e.g. fetched
// from the game's public art route), `human` what a person looking says (placement, P: alone on the page, F: it brings a base, surface or backdrop; color, P: the
// entry's colour is the main colour of the whole surface or thing, F: it is not, and `color` is the entry's flavor colour). Costs one vision call per
// run per row (about $0.003 each); the key is PROMPTOCRACY_MODEL_API_KEY (never printed). Nothing is drawn.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { CHECK_MODEL, CHECK_SCHEMA, colorQuestion, placementQuestion, readVerdict } from "../src/lib/art.js";

const [rowsPath, outPath] = process.argv.slice(2), ri = process.argv.indexOf("--runs"), runs = ri >= 0 ? Number(process.argv[ri + 1]) : 3;
const li = process.argv.indexOf("--look"), lookName = li >= 0 ? process.argv[li + 1] : "placement";
const questionOf = { placement: (r) => placementQuestion(r.kind, r.words), color: (r) => colorQuestion(r.kind, r.words, r.color) }[lookName];
const key = process.env.PROMPTOCRACY_MODEL_API_KEY || process.env.MODEL_API_KEY;
if (!rowsPath || !outPath || !key || !(runs >= 1 && runs <= 5) || !questionOf) { console.error("usage: PROMPTOCRACY_MODEL_API_KEY=... record-art-placement.mjs ROWS.json OUT.json [--runs 3] [--look placement|color]"); process.exit(2); }
const sha = (s) => createHash("sha256").update(s).digest("hex");
const input = JSON.parse(readFileSync(rowsPath, "utf8"));
const system = "You look at one picture and answer one question about it. You are strict: you answer yes only when it is clearly so.";   // art-check.ts's, word for word
const type = (b) => (b[0] === 0x89 ? "image/png" : b[0] === 0xff ? "image/jpeg" : "image/webp");
async function look(bytes, question) {
  const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(60_000), headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: CHECK_MODEL, max_tokens: 1000, output_config: { format: { type: "json_schema", schema: CHECK_SCHEMA } }, system, messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: type(bytes), data: bytes.toString("base64") } }, { type: "text", text: question }] }] }) });
  if (!res.ok) throw new Error(`the model answered ${res.status}`);
  const text = ((await res.json()).content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("");
  const o = (() => { try { return JSON.parse(text); } catch { return {}; } })();
  return { answer: o.answer === "yes" ? "yes" : "no", reason: String(o.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 100), verdict: readVerdict(text).verdict };
}
const rows = [];
let calls = 0;
await Promise.all(input.rows.map(async (r) => {
  const q = questionOf(r), bytes = readFileSync(r.file);
  const checks = [];
  for (let i = 0; i < (r.runs ?? runs); i++) { const c = await look(bytes, q); calls++; checks.push({ answer: c.answer, reason: c.answer === "yes" ? "" : c.reason }); }
  const { file: _f, runs: _r, ...rest } = r;
  rows.push({ ...rest, question_sha256: sha(q), checks });
}));
rows.sort((a, b) => input.rows.findIndex((r) => r.id === a.id) - input.rows.findIndex((r) => r.id === b.id));
writeFileSync(outPath, `${JSON.stringify({ note: input.note, model: CHECK_MODEL, recorded: new Date().toISOString().slice(0, 10), runs, rows }, null, 1)}\n`);
console.log(`${calls} vision calls; wrote ${outPath}`);
