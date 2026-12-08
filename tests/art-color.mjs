// An entry's colour reaches its drawing (rule 801.2): a catalog entry {"name": "Buff Grass", "kind": "tile", "flavor": {"color": "buff"}} was drawn from its
// name alone, so "Buff Grass" came out bright green and "Orchid" a tan ground with one purple tuft (Rickshaw W28, T6-T21: 14 of 16 failed the look).
// The pure prompt builders only; nothing is drawn and no model is called. Run: node tests/art-color.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { colorOf, colorQuestion, checkQuestion, describeAsk, kindBlock, placementQuestion, readVerdict, stylePrompt, KIND_BLOCKS } from "../src/lib/art.js";
import { readEntry, writeAsk } from "../src/lib/catalog-art.js";
import { entryToSend } from "../moderator/catalog-art.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "\n        " + detail : ""}`); } };
const J = JSON.stringify;
const sha = (s) => createHash("sha256").update(s).digest("hex");

console.log("the colour out of an entry's flavor");
check("color or colour is read, one line, capped; anything else is none", colorOf("buff") === "buff" && colorOf("  Dusty\n rose ") === "Dusty rose" && colorOf("x".repeat(90)).length <= 30 && colorOf(undefined) === "" && colorOf(7) === "" && colorOf("{<>}") === "");

console.log("the draw prompt");
const BASE = stylePrompt("tile", {}, "Buff Grass", "");
const BUFF = stylePrompt("tile", {}, "Buff Grass", "", "buff");
check("with no colour the prompt is exactly what it was", stylePrompt("tile", {}, "Buff Grass", "", "") === BASE && stylePrompt("tile", {}, "Buff Grass") === BASE);
check("a tile's prompt states the colour as the ground itself: every blade, stone and mark, not a patch on something else", /buff/.test(BUFF) && /every (?:blade|mark)/.test(BUFF) && /not a (?:patch|spot|tuft)/.test(BUFF) && BUFF.length > BASE.length);
check("the colour comes before the house style, so it is read as the subject's, and the words stay first", BUFF.startsWith("Buff Grass. ") && BUFF.indexOf("buff") < BUFF.indexOf("flat vector shapes"));
check("a tile's 'mid tones close in value' no longer fights the colour: with a colour the tones stay close in value to each other, however light or dark the colour is", !/in mid tones close in value/.test(BUFF) && /close in value/.test(BUFF) && /as light or as dark as buff/.test(BUFF));
check("the house style does not ask for muted colours 'true to its materials' that outvote a named colour", !/muted colours true to its materials/.test(BUFF) && /shades of buff/.test(BUFF));
check("without a colour the tile block and house style are untouched", BASE.includes(KIND_BLOCKS.tile) && /in mid tones close in value/.test(BASE) && /a few muted colours true to its materials/.test(BASE));
for (const kind of ["creature", "structure", "item", "feature"]) {
  const c = stylePrompt(kind, {}, "a thing", "", "vermilion");
  check(`${kind}: the colour is stated as the thing itself, and the prompt without one is unchanged`, /vermilion/.test(c) && /not a (?:patch|spot)/.test(c) && stylePrompt(kind, {}, "a thing", "", "") === stylePrompt(kind, {}, "a thing"));
}
check("a near-black or near-white colour is asked the same way (the values inside the tile stay close)", /as light or as dark as umber/.test(stylePrompt("tile", {}, "Umber Grass", "", "umber")) && /as light or as dark as chalk/.test(stylePrompt("tile", {}, "Chalk Grass", "", "chalk")));

console.log("the describe ask");
const D0 = describeAsk("tile", "Buff Grass"), D1 = describeAsk("tile", "Buff Grass", "buff");
check("with no colour the ask is exactly what it was", describeAsk("tile", "Buff Grass", "") === D0);
check("a tile's ask says the ground is that colour all over and every mark is a shade of it, and drops 'mid tones'", /buff/.test(D1) && /every mark/.test(D1) && /shade of buff/.test(D1) && !/all in mid tones close in value/.test(D1) && /close in value/.test(D1) && /hex code/.test(D1));
for (const kind of ["creature", "structure", "item", "feature"]) {
  const d = describeAsk(kind, "a thing", "vermilion");
  check(`${kind}: the ask says the thing itself is that colour, not a patch of it`, /vermilion/.test(d) && /not a (?:patch|spot)/.test(d) && describeAsk(kind, "a thing", "") === describeAsk(kind, "a thing"));
}

console.log("the look check");
check("checkQuestion is untouched (the recorded answers' hashes still match)", !/colou?r of/.test(checkQuestion("tile", "x")) && checkQuestion("tile", "Buff Grass") === checkQuestion("tile", "Buff Grass", "buff"));
const CQ = colorQuestion("tile", "Buff Grass", "buff");
check("with no colour there is no colour question", colorQuestion("tile", "Buff Grass", "") === null && colorQuestion("item", "x", undefined) === null);
check("the colour question asks that the named colour is the main colour of the whole surface, not one patch on another ground, and is a strict yes/no JSON", /buff/.test(CQ) && /main colou?r/.test(CQ) && /whole|every part|all over/.test(CQ) && /Say yes only if every part of that is clearly true/.test(CQ) && /"answer": "yes" or "no"/.test(CQ));
check("every kind is asked it; the thing's own words are quoted, one line, capped", ["creature", "structure", "item", "feature", "tile", null].every((k) => typeof colorQuestion(k, "a\n\nb", "red") === "string" && !colorQuestion(k, "a\n\nb", "red").includes("\n")));
check("a non-tile is asked about the thing itself", /the thing itself/.test(colorQuestion("item", "a cloak", "red")));
check("placementQuestion is untouched by the colour", placementQuestion("item", "x") === placementQuestion("item", "x") && !/colou?r/.test(placementQuestion("item", "x")));

console.log("the colour look against real drawings (recorded answers, no model call; 12-08)");
{
  // tests/fixtures/art-check-color.json: CHECK_MODEL's answers to colorQuestion on Rickshaw W28's colour tiles (T6-T21), 3 looks each, 48 vision calls. The wrong ones are the
  // first pass, drawn from the name alone; the right ones are the redraws with the colour told, as published. Re-record with
  // `node scripts/record-art-placement.mjs ROWS.json OUT.json --look color` when the question changes (the pictures are not in the repo; see the fixture's note).
  const CL = JSON.parse(readFileSync(new URL("./fixtures/art-check-color.json", import.meta.url), "utf8")).rows, v = (c) => readVerdict(J(c)).verdict;
  const looks = (rs) => rs.flatMap((r) => r.checks), passes = (rs) => looks(rs).filter((c) => v(c) === "pass").length;
  const bad = CL.filter((r) => r.human === "F"), good = CL.filter((r) => r.human === "P" && /^good-final-/.test(r.id)), edge = CL.filter((r) => r.human === "P" && /^good-first-/.test(r.id));
  check("the recorded answers were given to the question as it is now: each row's hash matches colorQuestion(kind, words, color) (re-record them with scripts/record-art-placement.mjs --look color when the question changes)", CL.length === 16 && CL.every((r) => r.question_sha256 === sha(colorQuestion(r.kind, r.words, r.color))));
  check("a recorded 'no' keeps its reason and a recorded 'yes' has none, so the answers read like the live ones", CL.every((r) => r.checks.length === 3 && r.checks.every((c) => (c.answer === "yes") === (c.reason === ""))));
  check("it fails the wrong-colour drawings (Buff Grass drawn bright green, Orchid and Vermilion as a grey-green or tan ground with one coloured tuft, Sky and Chalk as a sage-green ground, Onyx as grey with lime pebbles): all 6 drawings, 18 of 18 looks fail, each with a reason", bad.length === 6 && looks(bad).length === 18 && bad.every((r) => r.checks.every((c) => v(c) === "fail" && c.reason)) && ["buff", "orchid", "vermilion"].every((c) => bad.some((r) => r.color === c)));
  check("it passes the right-colour drawings (the redraws with the colour told: Buff, Orchid, Vermilion, Umber, Onyx, Marigold, Cobalt): 7 of 8 drawings pass all or 2 of 3 looks (20 of 24 looks)", good.length === 8 && looks(good).length === 24 && passes(good) === 20 && good.filter((r) => r.checks.filter((c) => v(c) === "pass").length >= 2).length === 7);
  check("its false fails are recorded, not tuned: the white Chalk Grass failed 3 of 3 looks (dark grey gaps between the pale blades, 'not every part'), the dark Umber Grass 1 of 3; the look is strict, as the question says. A fail is kept and reported, never redrawn by itself", good.find((r) => r.color === "chalk").checks.every((c) => v(c) === "fail") && good.find((r) => r.color === "umber").checks.filter((c) => v(c) === "fail").length === 1);
  check("a right ground that carries specks, pebbles or one tuft is read strictly too: the two first-pass drawings a person called the right colour (Apricot, Umber) pass 2 of 6 looks; recorded so a later change has to beat it", edge.length === 2 && looks(edge).length === 6 && passes(edge) === 2);
}

console.log("the colour's edges");
check("a colour is capped at 30 characters on both sides, and the characters that could break a prompt are stripped", colorOf("a".repeat(80)).length === 30 && entryToSend({ id: "T1", name: "x", kind: "tile", flavor: { color: "b".repeat(80) } }).color.length === 30 && colorOf('red" } {ignore}') === "red ignore" && colorOf('red" } <b>') === "red b" && colorQuestion("tile", "x", 'red" } <b>').includes("which is red b."));
check("a colour of only stripped characters is none, so nothing is added to any prompt", colorOf("{}<>") === "" && stylePrompt("tile", {}, "x", "", "{}") === stylePrompt("tile", {}, "x") && describeAsk("item", "x", "<>") === describeAsk("item", "x"));

console.log("the entry carries its colour to the Worker");
check("the moderator sends the colour from flavor.color (or colour) and nothing else of the flavor", J(entryToSend({ id: "T6", name: "Jade Grass", kind: "tile", madeBy: "W28", attrs: {}, flavor: { color: "jade", look: "x", smell: "y" } })) === J({ id: "T6", name: "Jade Grass", kind: "tile", madeBy: "W28", attrs: {}, color: "jade" }) && entryToSend({ id: "T9", name: "A", kind: "tile", flavor: { colour: "buff" } }).color === "buff");
check("an entry with no colour sends no colour key", !("color" in entryToSend({ id: "T1", name: "Grass", kind: "tile", flavor: { look: "soft green grass" } })) && !("color" in entryToSend({ id: "I1", name: "Cloak", kind: "item" })));
check("a flavor colour that is not a colour word (a number, a list, a sentence over the cap) is not sent", !("color" in entryToSend({ id: "I1", name: "x", kind: "item", flavor: { color: 7 } })) && !("color" in entryToSend({ id: "I1", name: "x", kind: "item", flavor: { color: ["a"] } })));
check("the Worker reads the colour, cleaned, and keeps nothing else of the flavor", readEntry({ id: "T6", name: "Jade Grass", kind: "tile", madeBy: "W28", color: "  jade ", flavor: { smell: "x" } }).entry.color === "jade" && !("color" in readEntry({ id: "T1", name: "Grass", kind: "tile" }).entry) && !("color" in readEntry({ id: "T1", name: "Grass", kind: "tile", color: 5 }).entry) && !("flavor" in readEntry({ id: "T6", name: "Jade Grass", kind: "tile", flavor: { color: "jade" } }).entry));

console.log("the writer is told the colour too");
const W0 = writeAsk({ kind: "tile", name: "Buff Grass", attrs: {}, source: "" });
const W1 = writeAsk({ kind: "tile", name: "Buff Grass", attrs: {}, source: "", color: "buff" });
check("writeAsk with no colour is what it was; with one it says the sentence must name the colour as the whole thing's", /buff/.test(W1) && !/buff/i.test(W0.replace(/Buff Grass/g, "")) && writeAsk({ kind: "tile", name: "Buff Grass", attrs: {}, source: "", color: "" }) === W0);

console.log("the platform wires it (source, not a draw)");
const art = readFileSync(new URL("../src/lib/art.ts", import.meta.url), "utf8"), chk = readFileSync(new URL("../src/lib/art-check.ts", import.meta.url), "utf8"), route = readFileSync(new URL("../src/lib/catalog-art.ts", import.meta.url), "utf8");
check("makePicture hands the colour to the description, the draw prompt and the look", /a\.color/.test(art) && /stylePrompt\(a\.kind, a\.attrs, a\.prompt, details, a\.color\)/.test(art) && /describeFor\([^)]*a\.color/.test(art) && /lookAt\([^)]*a\.color/.test(art));
check("the look asks the colour question as its own look, only when there is a colour", /colorQuestion\(kind, words, color\)/.test(chk) && /art_check_color/.test(chk));
check("the catalog route passes the entry's colour to the writer and to makePicture", /color: e\.color/.test(route) && /writeAsk\(\{[^}]*color: e\.color/.test(route));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
