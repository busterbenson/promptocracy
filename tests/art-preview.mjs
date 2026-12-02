// The in-context previews of staged drawings (scripts/art-preview.mjs, art-preview.py, art-preview/page.html), on stub drawings drawn here (a thin flower, a wide chest, a
// House, a creature, each on a white page, as the model makes them) and in real Chromium: the page uses public/js/pieces.js's own sizing, so the previews show what the board
// will draw. Proves the files (PNG, 390 and 1280 wide, light and dark, for each entry), that the class changes what is drawn, that a drawing with no class is shown as before,
// and that nothing outside the folder is written. Does NOT prove how a real FLUX drawing looks: that is what the previews are for. Run: node tests/art-preview.mjs
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { renderPreviews, sizeOf } from "../scripts/art-preview.mjs";
import { cutBytes, decodeImage } from "../src/lib/art-cut.js";
import { STRUCTURE_CLASS_TALL } from "../public/js/size-class.js";
import { HW } from "../public/js/pieces.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const J = JSON.stringify;

// a PNG: a white page with a coloured shape. `shape(x, y)` returns an [r, g, b] inside the figure or null on the page.
function png(size, shape) {
  const rows = [];
  for (let y = 0; y < size; y++) { const row = [0]; for (let x = 0; x < size; x++) row.push(...(shape(x, y) ?? [255, 255, 255])); rows.push(Buffer.from(row)); }
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(b) >>> 0); const l = Buffer.alloc(4); l.writeUInt32BE(d.length); return Buffer.concat([l, b, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const S = 160;
const FLOWER = png(S, (x, y) => (Math.abs(x - 80) < 4 && y > 40 && y < 150 ? [40, 120, 50] : (x - 80) ** 2 + (y - 40) ** 2 < 600 ? [230, 60, 90] : null));   // a thin stem and a head
const CHEST = png(S, (x, y) => (x > 20 && x < 140 && y > 70 && y < 150 ? [150, 100, 40] : null));
const HOUSE = png(S, (x, y) => (x > 30 && x < 130 && y > 60 && y < 150 ? [200, 190, 170] : y < 62 && y > 20 && Math.abs(x - 80) < (y - 20) * 1.2 ? [160, 60, 50] : null));
const CAT = png(S, (x, y) => ((x - 80) ** 2 / 3600 + (y - 110) ** 2 / 1200 < 1 ? [90, 90, 100] : null));
const MOTE = png(S, (x, y) => (x > 67 && x < 93 && y > 50 && y < 110 ? [30, 60, 160] : null));   // a small figure (26 x 60) on a 160 px page
const dir = mkdtempSync(join(tmpdir(), "art-preview-test-"));
const LIVE = realpathSync(homedir()) + "/chalantbot";
check("guard: the test's folder is not under ~/chalantbot", !realpathSync(dir).startsWith(LIVE), dir);
const put = (n, b) => { const f = join(dir, n); writeFileSync(f, b); return f; };
const out = join(dir, "out");
const items = [
  { id: "S3", name: "Flower", kind: "structure", scale: "tiny", size: sizeOf({ size: "1x1" }), file: put("S3.png", FLOWER), verdict: "passed", reason: "" },
  { id: "S4", name: "Chest", kind: "structure", scale: "small", size: sizeOf({ size: { w: 1, h: 1 } }), file: put("S4.png", CHEST), verdict: "failed", reason: "The drawing did not pass the check: placement: it stands on a tile" },
  { id: "S5", name: "Gate", kind: "structure", scale: null, size: sizeOf({ size: "2x1" }), file: put("S5.png", CHEST) },
  { id: "C2", name: "Cat", kind: "creature", scale: "small", size: { w: 1, h: 1 }, file: put("C2.png", CAT) },
  { id: "S6", name: "Mote", kind: "structure", scale: "tiny", size: { w: 1, h: 1 }, file: put("S6.png", MOTE) },
  { id: "I2", name: "Cloak", kind: "item", scale: "small", size: { w: 1, h: 1 }, file: put("I2.png", CHEST) },
];
const res = renderPreviews({ items, house: { id: "S1", name: "House", kind: "structure", size: { w: 2, h: 2 }, scale: null, file: put("house.png", HOUSE) }, out, slug: "game" });
const wide = (f) => readFileSync(f).readUInt32BE(16);
check("a size is read from text ('2x1'), from {w, h}, and is 1x1 when there is none or it is not one", J(sizeOf({ size: "2x1" })) === J({ w: 2, h: 1 }) && J(sizeOf({ size: { w: 3, h: 2 } })) === J({ w: 3, h: 2 }) && J(sizeOf({})) === J({ w: 1, h: 1 }) && J(sizeOf({ size: "big" })) === J({ w: 1, h: 1 }));
check("each entry gets four PNGs: 390 and 1280 wide, light and dark", items.every((m) => J(res[m.id].files.map((f) => f.split("/").pop())) === J(["390", "1280"].flatMap((w) => ["light", "dark"].map((t) => `${m.id}-${w}-${t}.png`)))) && items.every((m) => res[m.id].files.every((f) => readFileSync(f).slice(1, 4).toString() === "PNG")), J(res));
check("the pictures are as wide as their viewport (390 / 1280 css px at scale 1), and light and dark differ", items.every((m) => res[m.id].files.every((f, i) => wide(f) === (i < 2 ? 390 : 1280))) && !readFileSync(res.S3.files[0]).equals(readFileSync(res.S3.files[1])));
check("it writes only into its folder (the staged pictures and the folder 'out' are all there is)", J(readdirSync(dir).sort()) === J(["C2.png", "I2.png", "S3.png", "S4.png", "S5.png", "S6.png", "house.png", "out"]) && readdirSync(out).length === 24, J(readdirSync(dir)));
const h = (id, label) => { const l = res[id].lines.find((x) => x.startsWith(label + ":")); const m = l && /picture ([\d.]+) x ([\d.]+) units/.exec(l); return m ? Number(m[2]) : null; };
const flower = h("S3", "Flower"), chest = h("S4", "Chest"), houseOnFlower = h("S3", "House"), houseOnChest = h("S4", "House");
check("the House is drawn the same next to every drawing (it is the reference), and a tiny flower is drawn smaller than a small chest, which is smaller than the House", houseOnFlower !== null && houseOnFlower === houseOnChest && flower !== null && chest !== null && flower < chest && chest < houseOnFlower, J({ flower, chest, houseOnFlower, houseOnChest }));
{
  // Codex, words/promptocracy#206: the board is given each drawing's STORED cut (the Worker's cutter trims the figure and measures it), so a preview that cut the whole
  // page in the browser measured a different width and showed a size the live board would not draw. 26 x 60 figure on a 160 px page, class tiny.
  const r = cutBytes(MOTE, "structure"), st = r.stance, expect = st.h * (2 * HW * STRUCTURE_CLASS_TALL.tiny) / (st.front - st.top), got = h("S6", "Mote");
  check("a drawing with a stored cut is previewed through THAT cut and stance (the same cutter, the same {cut, stance} the board is sent): the tiny Mote's picture is as tall as structureArt makes it from the stored stance", ["done", "edge"].includes(r.state) && got !== null && Math.abs(got - expect) < 0.15, J({ got, expect, state: r.state, st }));
}
{
  // 12-02: `--stage DIR --redraw S1` previews the NEW House while the game's House reference is the OLD live one, and both have the id S1. The cut each was
  // given used to be written to <id>.cut.png, so the reference's cut overwrote the new drawing's and the board showed the old House (the card thumbnails, served
  // by hash, were the new one). The board must draw the cut of the picture being judged: the new House is teal, the live one magenta, and the board's figure is drawn
  // from the cut alone (the card thumbnails use the whole picture), so a magenta pixel anywhere on the preview is the old House on the board.
  const NEW = png(S, (x, y) => (x > 50 && x < 110 && y > 30 && y < 150 ? [20, 170, 160] : null)), OLD = png(S, (x, y) => (x > 30 && x < 130 && y > 60 && y < 150 ? [220, 30, 200] : null));
  const r5 = renderPreviews({ items: [{ id: "S1", name: "House", kind: "structure", scale: "large", size: { w: 4, h: 4 }, file: put("S1-new.png", NEW) }], house: { id: "S1", name: "House", kind: "structure", size: { w: 4, h: 4 }, scale: "large", file: put("S1-old.png", OLD) }, out: join(dir, "out5"), slug: "game" });
  const near = (f, [r, g, b]) => { const im = decodeImage(readFileSync(f)); let n = 0; for (let i = 0; i < im.data.length; i += 4) if (Math.abs(im.data[i] - r) < 16 && Math.abs(im.data[i + 1] - g) < 16 && Math.abs(im.data[i + 2] - b) < 16) n++; return n; };
  const light = r5.S1.files.find((f) => f.endsWith("-1280-light.png")), counts = { teal: near(light, [20, 170, 160]), magenta: near(light, [220, 30, 200]) };
  check("a redraw of the House itself is previewed on the board through the NEW drawing's cut, not the live House's (both are S1): no pixel of the old House anywhere on the preview", counts.teal > 2000 && counts.magenta === 0, J(counts));
}
check("the page numbers a player's piece beside it (the reference for a creature)", res.C2.lines.some((l) => /a player's piece is 37 units tall/.test(l)) && h("C2", "Cat") !== null, J(res.C2.lines));
check("an item is shown at the catalog card's sizes only (it is not placed on the board), so it has no picture line but still gets its four files", res.I2.lines.every((l) => !/^Cloak:/.test(l)) && res.I2.files.length === 4);
check("a drawing with no size class is still previewed (sized as the board sizes it today)", h("S5", "Gate") !== null);
{
  let threw = null;
  try { renderPreviews({ items: [{ ...items[0], id: "../x" }], out: join(dir, "out2") }); } catch (e) { threw = e.message; }
  check("an id that is not letters, digits, _ or - is refused before anything is written (it becomes a file name)", /preview id/.test(threw ?? "") && !existsSync(join(dir, "out2")) && !existsSync(join(dir, "x-390-light.png")), String(threw));
}
{
  // the comparison sheet (--classify): every entry side by side at its class, ONE file
  const out3 = join(dir, "out3"), sheetItems = [items[0], items[1], items[4], items[3], { id: "C3", name: "Dog", kind: "creature", scale: "medium", size: { w: 1, h: 1 }, file: put("C3.png", CAT) }];
  const r3 = renderPreviews({ items: sheetItems, house: { id: "S1", name: "House", kind: "structure", size: { w: 2, h: 2 }, scale: "medium", file: put("house3.png", HOUSE) }, out: out3, slug: "game", sheet: true });
  const sh = r3.__sheet, line = (label) => { const l = sh.lines.find((x) => x.startsWith(label + ":")); const m = l && /picture ([\d.]+) x ([\d.]+) units/.exec(l); return m ? Number(m[2]) : null; };
  check("with `sheet` it writes ONE comparison sheet beside the per-entry files (at least 1700 px wide), and nothing else new: four files for each entry plus the sheet", sh && sh.file === join(out3, "comparison-sheet.png") && readFileSync(sh.file).slice(1, 4).toString() === "PNG" && wide(sh.file) >= 1700 && readdirSync(out3).length === 5 * 4 + 1 && Object.keys(r3).length === 6, J(readdirSync(out3)));
  const [fl, ch, mo, ca, dg, ho] = [line("Flower (tiny)"), line("Chest (small)"), line("Mote (tiny)"), line("Cat (small)"), line("Dog (medium)"), line("House (medium)")];
  check("on the sheet every entry stands at the size its class gives it, in one scale: a tiny flower is smaller than a small chest, smaller than the House; a small cat is smaller than a medium dog; two tiny things are as tall as each other", [fl, ch, mo, ca, dg, ho].every((n) => n !== null) && fl < ch && ch < ho && ca < dg && Math.abs(fl - mo) < 1 && sh.lines.some((l) => /a player's piece is 37 units tall/.test(l)), J(sh.lines));
  check("an entry is drawn on the sheet as tall as in its own preview (the sheet is not a different render): the flower, the chest and the cat match", Math.abs(fl - h("S3", "Flower")) < 0.2 && Math.abs(ch - h("S4", "Chest")) < 0.2 && Math.abs(ca - h("C2", "Cat")) < 0.2, J({ fl, ch, ca }));
  const noSheet = renderPreviews({ items: [items[0]], out: join(dir, "out4"), slug: "game" });
  check("without `sheet` there is no sheet", !("__sheet" in noSheet) && !existsSync(join(dir, "out4", "comparison-sheet.png")));
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
