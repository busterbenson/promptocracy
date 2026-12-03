#!/usr/bin/env node
// The game's checks and the simulated night, run by ANOTHER checkout of the platform (moderator/night-platform.mjs platformSim): a clone of the platform's main, as it is
// or with a night fix in it. This file belongs to the supervisor's own checkout; everything it calls is imported from the checkout it is given, so the answer is what
// THAT platform's bundler and night engine say about the game. Writes {check: {ok, out}, sim} to <outFile>.
//   node platform-sim-child.mjs <platformDir> <gameDir> <stateFile> <seeds> <outFile>
/** @rule 107.4 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [platformDir, gameDir, stateFile, seeds, outFile] = process.argv.slice(2);
const from = (f) => import(pathToFileURL(join(platformDir, f)).href);
const { simNight } = await from("moderator/night-sim.mjs");
const { checkGame } = await from("moderator/process-day.mjs");
const check = checkGame(gameDir, "platform-fix");
const sim = simNight({ gameDir, state: JSON.parse(readFileSync(stateFile, "utf8")), seeds: Number(seeds) });
writeFileSync(outFile, JSON.stringify({ check: { ok: check.ok, out: String(check.out).slice(-3000) }, sim }));
