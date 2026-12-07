// How an item drawn on a player's avatar is laid out (rule 701.1; capability `avatar-marks`; public/js/pieces.js, board.js, people.js): in node, no browser. Every badge of one to three marks stays inside the piece's
// box on the board and inside the card avatar's viewBox; an item with no drawing is a ring and its first letter; an address that is not one of the Worker's art addresses is never an <image>; the name is escaped.
// The page's absolute /js/ imports are mapped to public/js. Run: node tests/avatar-marks-draw.mjs
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const PUB = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, n) { return s.startsWith("/js/") ? n(${JSON.stringify(pathToFileURL(PUB).href)} + s, c) : n(s, c); }`));
const { sceneSVG } = await import(pathToFileURL(join(PUB, "js/board.js")).href);
const { cardMarksSVG, pieceMarksSVG } = await import(pathToFileURL(join(PUB, "js/pieces.js")).href);
const { HALF_WIDTH, HEIGHT, FIT, CANVAS, MID } = await import(pathToFileURL(join(PUB, "js/pieces-data.js")).href);

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };

const ART = (c) => "/g/art/" + c.repeat(64);
const mark = (c, name = "Flower") => ({ entry: "I" + c, name, art: ART(c), cut: null });
const boxes = (markup) => [...markup.matchAll(/<image class="cart-img mark-img"[^>]* x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));

console.log("the card's avatar (a 44 by 50 viewBox)");
const mid = (MID.pawn ?? -17) * HEIGHT / CANVAS.tall * (FIT.pawn || 1);
for (const n of [1, 2, 3]) {
  const bs = boxes(cardMarksSVG(Array.from({ length: n }, (_, i) => mark("abc"[i])), mid));
  check(`${n} mark${n > 1 ? "s" : ""}: ${bs.length} badge${n > 1 ? "s" : ""}, each fully inside the viewBox`, bs.length === n && bs.every((b) => b.x >= -22 && b.x + b.w <= 22 && b.y >= mid - 25 && b.y + b.h <= mid + 25), JSON.stringify(bs));
}
check("the first badge is at the right, about 40 percent of the avatar's width", (() => { const [b] = boxes(cardMarksSVG([mark("a")], mid)); return b.x + b.w > 15 && b.w / 44 > 0.3 && b.w / 44 < 0.45; })());
check("no marks, no markup", cardMarksSVG([], mid) === "" && cardMarksSVG(null, mid) === "" && pieceMarksSVG({ shape: "pawn", marks: [] }) === "");

console.log("the piece on the board");
const half = HALF_WIDTH.pawn * (HEIGHT / CANVAS.tall * FIT.pawn) * 1.1;
for (const n of [1, 2, 3]) {
  const bs = boxes(pieceMarksSVG({ shape: "pawn", marks: Array.from({ length: n }, (_, i) => mark("abc"[i])) }));
  check(`${n} mark${n > 1 ? "s" : ""}: every badge is inside the piece's width (${(2 * half).toFixed(1)}), above its feet and no wider than 80 percent of half of it`, bs.length === n && bs.every((b) => b.x >= -half - 0.01 && b.x + b.w <= half + 0.01 && b.y + b.h <= 2.01 && b.w <= 0.8 * half + 0.01), JSON.stringify(bs));
}
check("at most 3 are drawn, whatever the board is sent", boxes(pieceMarksSVG({ shape: "pawn", marks: ["a", "b", "c", "d", "e"].map((c) => mark(c)) })).length === 3);

console.log("what is drawn");
const tiles = []; for (let x = -2; x < 4; x++) for (let y = -2; y < 4; y++) tiles.push({ x, y, z: 0 });
const COL = { key: "teal", main: "#22817E", shade: "#135553", tint: "#73A3A0", deep: "#0F3433", hex: "#22817E" };
const board = (marks) => sceneSVG({ tiles, structures: [], creatures: [], pieces: [{ name: "Ana", color: COL, shape: "pawn", at: { x: 0, y: 0, z: 0 }, marks }] }, { id: "t" }).markup;
check("the board draws a marked piece's badge inside the piece's own group, and a plain piece has none", /<g class="piece" data-piece="teal"[^>]*>.*<g class="avatar-marks".*<\/g><\/g>/s.test(board([mark("a")])) && !board([]).includes("avatar-marks") && !board(undefined).includes("avatar-marks"));
const plain = pieceMarksSVG({ shape: "pawn", marks: [{ entry: "I9", name: 'Fur <b>"x"</b> & more', art: null, cut: null }] });
check("an item with no drawing is a ring and its first letter, never an image", plain.includes('class="mark-ring"') && plain.includes(">F</text>") && !plain.includes("<image"), plain);
check("the name is escaped in the label (no raw tag or quote reaches the markup)", plain.includes('aria-label="Carrying Fur &lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; more"') && !plain.includes("<b>"), plain);
const hostile = pieceMarksSVG({ shape: "pawn", marks: [{ entry: "I9", name: "X", art: 'javascript:alert(1)" onload="x', cut: null }, { entry: "I8", name: "Y", art: "/g/art/" + "z".repeat(64), cut: null }] });
check("an address that is not one of the Worker's art addresses is never drawn as an image", !hostile.includes("<image") && !hostile.includes("javascript"), hostile);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
