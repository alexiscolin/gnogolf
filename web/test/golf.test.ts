// The game's screen, read as source (no DOM here; components/Golf.tsx, its parts in components/game, its screens'
// names in lib/screens.ts): the hole-finished card is said (finished_shown) once the
// player's best on the round on offer was asked, answered or not, and each round asks afresh; the community's holes
// are one of the game's screens (components/Title.tsx: no title scene behind their address); a link to the author's
// own unheld hole opens only while they are still on the cups.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const GAME = new URL("../components/game/", import.meta.url);
const golf = [new URL("../components/Golf.tsx", import.meta.url), ...fs.readdirSync(GAME).map((f) => new URL(f, GAME)), new URL("../lib/screens.ts", import.meta.url)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
const title = fs.readFileSync(new URL("../components/Title.tsx", import.meta.url), "utf8");

void test("finished_shown waits for this round's best: the hole played again in the same mode is not answered yet", () => {
  assert.ok(/setBest\(null\);\s*setBestAsked\(""\);/.test(golf), "the last ask forgotten as a new one starts");
  assert.ok(golf.includes("bestAsked !== `${saveId}#${saveMode}`"), "and the card's event waits for its own");
});

void test("the community's holes, a screen of the game's: its title focused as it comes, Escape and Back to the cups, its own address", () => {
  assert.ok(/const SCREENS = \[[^\]]*"community"/.test(golf) && golf.includes(`community: "worlds"`), "a screen, the cups before it");
  assert.ok(golf.includes(`<CommunityTile community={s.community} onOpen={() => (sound("select"), setScreen("community"))} />`), "the records row's last tile opens it");
  assert.ok(/\|\| screen === "community"\) q\.set\("screen", screen\)/.test(golf) && golf.includes(`p.get("screen") === "community" ? "community"`), "?screen=community: a step Back returns to it, a reload lands on it");
  assert.ok(title.includes("screen=(cups|rival|community)\\b"), "its address a link past the title, as the cups': the loader alone, no scene built behind it");
});

void test("a link to the author's own hole not holed yet opens once their account is known, only while they are on the cups it landed on", () => {
  assert.ok(/if \(screen !== "worlds"\) unheldLink\.current = "";\s*\}, \[screen\]\);\s*useEffect\(\(\) => \{\s*const link = unheldLink\.current/.test(golf), "forgotten as they leave, before the account's answer is looked at");
});

void test("what is fetched ahead: the Builder's code on a computer alone, nothing in a round or on a data saver, the title held for its three pictures only", () => {
  const builder = golf.split("\n").filter((l) => /import\("@\/(lib|components)\/builder\/|router\.prefetch\(buildLink/.test(l));
  assert.equal(builder.length, 2, "its wasm, and its page with its screens' code");
  for (const l of builder) assert.ok(/builderComputer\(\) (&&|\|\|)/.test(l), l.trim().slice(0, 90));
  assert.ok(golf.includes("const builderComputer = () => builderOn() && onComputer("), "the flag, and no phone (lib/builder/route.ts)");
  assert.ok(golf.includes(`const ahead = screen !== "play" && !leanLink();`));
  const idle = golf.split("\n").filter((l) => l.includes("whenIdle(["));
  assert.equal(idle.length, 3);
  for (const l of idle) assert.ok(/^\s*((if \(ahead && .*\) )?return|const stop =) whenIdle\(\[/.test(l), "each stopped as its effect is left: " + l.trim().slice(0, 60));
  assert.ok(golf.includes("return () => ((on = false), stop());"), "the rival's warm-up stopped, its started reads told to stop too");
  assert.ok(golf.includes(`void warmPortraits([gnomeById(gnome), "ghost", gnomeById("miner")]).then(() => live && setWarm(true));`), "no other file holds the title");
});

void test("a win card reads no more of the chain than main for a player who opens nothing: the name with gnokey mounts once opened, no gas price forced", () => {
  const src = (f: string) => fs.readFileSync(new URL(f, import.meta.url), "utf8");
  const gnokey = src("../components/Gnokey.tsx"), board = src("../components/Leaderboard.tsx"), save = src("../components/game/useSave.ts");
  // closed, the fold holds no NameForm (its registrar, price and gas reads, and its GnokeyTx's)
  assert.ok(golf.includes("{seen && children}") && golf.includes("onToggle={(e) => e.currentTarget.open && setSeen(true)}"), "Fold mounts its content once opened");
  assert.ok(/<Fold summary="Rank it: take your gno\.land name with gnokey">\s*<NameForm [^\n]*folded \/>\s*<\/Fold>/.test(golf), "the folded NameForm is in it");
  // a hole won: no fresh gas price (an account's effect reads the kept one; a paste reads fresh as it opens; a save after "insufficient fee")
  assert.deepEqual(save.match(/gasPrice\(true\)/g), ["gasPrice(true)"]);
  assert.ok(/insufficient fee[^\n]*chain\.gasPrice\(true\)/.test(save), "the one fresh read: after an insufficient fee");
  // GnokeyTx: the kept price as it mounts, fresh as it opens (with no fold of its own, it opens as it mounts)
  assert.ok(gnokey.includes("void chain.gasPrice(folded).then(") && gnokey.includes("folded = summary === null"));
  // the name's price: kept for the cards, read fresh as it is signed
  assert.ok(save.includes("pay: await within(chain.namePrice(true))") && board.includes("const due = await chain.namePrice(true);"));
});

void test("the Builder's Back skips the loader: the Builder's start fetches the menu's page and the game's code in an idle moment", () => {
  const start = fs.readFileSync(new URL("../components/builder/Start.tsx", import.meta.url), "utf8");
  assert.ok(start.includes(`whenIdle([() => router.prefetch(menuLink(keep)), () => import("@/components/Golf").catch(() => {})])`));
});

void test("the title waits for its pictures 2 s past the game at most, then its loader goes", () => {
  assert.ok(golf.includes("const WARM_MS = 2000;") && golf.includes("setTimeout(() => setWarm(true), WARM_MS)"), "the cap");
  assert.ok(golf.includes("<Title loading={!s || !warm}"), "the loader held by the game and the pictures only");
});
