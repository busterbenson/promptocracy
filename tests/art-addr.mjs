// The one way every view picks a drawing's picture (public/js/art-addr.js, rule 801.2): the stored cut-out when the drawing has one, else the original.
// Pure checks, plus a pin that no view builds a cut address, or its own rule, on the side. Run: node tests/art-addr.mjs
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ART_ADDR, artSrc, isCut, storedCut } from "../public/js/art-addr.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const H = "a".repeat(64), addr = `/rickshaw-1/art/${H}`, stance = { w: 400, h: 380, cx: 200, cy: 340, rx: 150, top: 20, front: 360 };

check("a drawing with no cut is shown as drawn (undefined, false, null, a cut with no address)", [undefined, false, null, {}, { art: null }].every((c) => artSrc(addr, c) === addr && !isCut(addr, c)));
check("a drawing with a stored cut (true, as catalog and ticket drawings say it) is shown by its /cut address", artSrc(addr, true) === `${addr}/cut` && isCut(addr, true));
check("the board's {art, stance} gives the address the API sent", artSrc(addr, { art: `${addr}/cut`, stance }) === `${addr}/cut`);
check("the same rule for every kind: nothing in it names a kind", artSrc.length === 2 && !/kind|creature|structure|item/.test(artSrc.toString()));
check("an address that is not a drawing's is never rewritten, and a cut address that is not this drawing's own form is refused", artSrc("/x/y", true) === "/x/y" && artSrc(addr, { art: "https://evil.example/cut" }) === addr && artSrc(addr, { art: `/rickshaw-1/art/${H}/cut/../../x` }) === addr);
check("ART_ADDR matches a drawing's address and not its cut's", ART_ADDR.test(addr) && !ART_ADDR.test(`${addr}/cut`));
check("storedCut: a board thing with a cut and a whole stance gives {href, stance}; no cut, a bad address or a partial stance gives null",
  storedCut({ art: addr, cut: { art: `${addr}/cut`, stance } })?.href === `${addr}/cut` && storedCut({ art: addr, cut: null }) === null && storedCut({ art: addr }) === null
  && storedCut({ art: addr, cut: { art: addr, stance } }) === null && storedCut({ art: addr, cut: { art: `${addr}/cut`, stance: { ...stance, rx: "9" } } }) === null && storedCut({ art: addr, cut: { art: `${addr}/cut` } }) === null);

// the pin: no view makes up a cut address or a second way to choose; every place a drawing is shown goes through artSrc
const dir = new URL("../public/js/", import.meta.url).pathname;
const files = readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "art-addr.js" && f !== "cutout.js").map((f) => [f, readFileSync(join(dir, f), "utf8")]);
files.push(["board.html", readFileSync(new URL("../public/board.html", import.meta.url), "utf8")]);
const stray = files.filter(([, s]) => /\/cut["'`]/.test(s) || /\+\s*["'`]\/cut/.test(s) || /\/art\/\$\{[^}]*\}\/cut/.test(s)).map(([f]) => f);
check("no view builds a /cut address itself (only art-addr.js does)", stray.length === 0, stray.join(", "));
for (const [f, needs] of [["workshop.js", "artSrc"], ["chat.js", "artSrc"], ["pieces.js", "storedCut"], ["board.html", "artSrc"]]) check(`${f} shows drawings through art-addr.js (${needs})`, new RegExp(`import \\{[^}]*\\b${needs}\\b[^}]*\\} from "[^"]*art-addr.js"`).test(files.find(([n]) => n === f)[1]));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
