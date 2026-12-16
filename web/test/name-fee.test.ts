// A name's fee is sized on the player's bests or a simulation of Register and Claim: asked before either answers,
// it would be a whole course's (nameGas(null): 1.9e9 gas, the fee kept whole). Nothing signs a name until one has.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../components/Leaderboard.tsx", import.meta.url), "utf8");
const save = fs.readFileSync(new URL("../components/game/useSave.ts", import.meta.url), "utf8");

void test("Get this name: no click, no Enter, while the fee is unsized (simulation running, or failed with the bests unread) or the name is not found free", () => {
  assert.match(board, /const unsized = used === undefined \|\| \(used === null && bests == null\);/, "unsized");
  assert.ok(board.indexOf("const bests = useBests(") < board.indexOf("const unsized ="), "bests read before unsized");
  assert.match(board, /<Button variant="chain" type="submit" disabled=\{busy \|\| !free \|\| unsized\}>/, "the button");
  assert.match(board, /const take = async \(e: FormEvent\) => \{\n    e\.preventDefault\(\);\n    if \(!account \|\| !free \|\| unsized\) return;/, "take itself");
});

void test("a save's card (typed): no rank read for a Claim it does not sign", () => {
  assert.match(board, /const bests = useBests\(chain, typed \? null : account \|\| keyAddr\);/);
});

void test("a name with a save: held until the player's standings are read (claimed), in the button and in saveRound", () => {
  assert.match(save, /const nameReady = !askName \|\| \(nameCheck\.ready && \(!saveName \|\| claimed != null\)\);/, "the button");
  assert.ok(save.indexOf("const claimed =") < save.indexOf("const nameReady ="), "claimed read before nameReady");
  assert.match(save, /if \(name && claimed == null\) return land\(\{ at: "refused",[^\n]*\n      const named = name \?/, "saveRound itself (the kept round's path has no name field)");
});

void test("gnokey's name and Claim pastes: the storage price read passed on", () => {
  assert.match(board, /gnokeyName\(\{ registrar: reg, realm: chain\.realm, name, pay, used, bests, storage,/);
  assert.match(board, /gnokeyClaim\(\{ realm: chain\.realm, used, bests, storage,/);
});
