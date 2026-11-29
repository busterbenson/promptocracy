// New rule numbers are reserved across open proposals (rule 103.1): two adds to one block must not take the same number, and a lock-in whose
// number was taken meanwhile takes the next free one. Pure functions over the starter rulebook. Run: npm test.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";
import { draftOf, nextRuleNum, parseBook, renumbered } from "../src/lib/proposals.js";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok    ${name}`); } else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); } };
const B = parseBook(readFileSync(join(ROOT, "templates/RULES.md"), "utf8"));
const add = (reserved, words = "A tie goes to the older player.") => draftOf(B, { kind: "add", target: "400", words }, null, reserved);

console.log("nextRuleNum: the book plus the numbers other open proposals hold");
check("with nothing reserved it is the book's next number (405)", nextRuleNum(B, "400") === "405");
check("a held number is skipped: 405 held gives 406", nextRuleNum(B, "400", ["405"]) === "406");
check("held numbers in a row are all skipped (405, 406 held gives 407); numbers may be strings or iterables", nextRuleNum(B, "400", new Set(["405", "406"])) === "407");
check("a number held in another block changes nothing", nextRuleNum(B, "400", ["506"]) === "405");
check("a full block still gives null", nextRuleNum(B, "400", Array.from({ length: 100 }, (_, i) => String(400 + i))) === null);

console.log("two adds to one block");
const first = add([]);
const second = add([first.new_num], "Players may swap places.");
check("the second draft takes the next number, and its head and text say so", first.new_num === "405" && second.new_num === "406" && /rule 406 to block/.test(second.head) && second.after_text.startsWith("406.1 "), JSON.stringify(second));

console.log("renumbered (the recheck at lock-in)");
const row = { kind: "add", target: "400", words: "Players may swap places.", mark: null, new_num: "405", to_block: null };
const again = renumbered(B, row, ["405"]);
check("a row whose number was taken is made again under the next free one, words as drafted", again?.new_num === "406" && again.after_text === "406.1 Players may swap places." && /rule 406/.test(again.head), JSON.stringify(again));
check("a unanimous mark is kept in the head", /marked unanimous/.test(renumbered(B, { ...row, mark: "unanimous" }, ["405"])?.head ?? ""));
check("its own number, held by nobody, is left alone", renumbered(B, row, []) === null && renumbered(B, row, ["406"]) === null);
check("a clause or an amendment has no rule number to take", renumbered(B, { ...row, kind: "addclause", new_num: "401.2" }, ["401.2"]) === null && renumbered(B, { ...row, kind: "amend", new_num: null }, ["405"]) === null);
check("a move takes the next free number in the block it goes to", renumbered(B, { kind: "move", target: "403", to_block: "300", words: "", mark: null, new_num: "302" }, ["302"])?.new_num === "303");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
