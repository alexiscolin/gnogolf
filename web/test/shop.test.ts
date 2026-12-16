// lib/gnomes/shop.ts: the gnomes' shop as the screens read it. The realm's
// answers in the shapes r/gnogolf/gnomes writes them (read.gno, buy.gno,
// equip.gno), and every state a screen shows decided from them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  makeShop, soldSet, gnot, landing, utcDate, nowRow, promoOf, promoWords, canBuyCard, earnedState, refusalWords, refusedCost, showsClosing, closingSlot, theirTitle, whyNot, saleWhyNot, bill, shelf, teamOrder, shareWords, PAGE, onSale, cardFact, saleLine,
  type Collection, type CanBuy, type SeriesRow,
} from "../lib/gnomes/shop.ts";
import type { Catalogue } from "../lib/gnomes/catalogue.ts";
import { feeFor } from "../lib/adena.ts";

const catalogue = JSON.parse(fs.readFileSync(new URL("../../data/gnomes.json", import.meta.url), "utf8")) as Catalogue;
const entries = catalogue.gnomes;
const A = "g1" + "a".repeat(38);
const T0 = Date.UTC(2026, 9, 9, 18) / 1000; // Fri 9 Oct 2026, 18:00 UTC

const SALE = { start: T0, playersUntil: T0 + 48 * 3600, prices: [36e6, 72e6, 336e6, 1296e6] };
/** The genesis as Collection() writes it: on sale from T0, its players' window two days. */
const genesis = (o: Partial<SeriesRow> = {}): SeriesRow => ({ name: "genesis", first: 1, last: 720, sold: 0, closed: false, sale: SALE, ...o });
const CLOSED = [genesis({ sold: 486, closed: true })];
const collection = (o: Partial<Collection> = {}): Collection => ({
  version: 1, open: true, earnedOpen: true, closesAt: Date.UTC(2026, 11, 14, 18) / 1000, owner: A, treasury: A, pendingTreasury: "", site: "", royaltyBps: 500,
  tiers: [
    { name: "common", price: 36e6, cap: 10, playerCap: 3, sold: 0 },
    { name: "rare", price: 72e6, cap: 5, playerCap: 2, sold: 0 },
    { name: "epic", price: 336e6, cap: 2, playerCap: 1, sold: 0 },
    { name: "legendary", price: 1296e6, cap: 1, playerCap: 1, sold: 0 },
  ],
  series: [genesis()],
  ...o,
});
const can = (o: Partial<CanBuy> = {}): CanBuy => ({ version: 1, ok: false, reason: "", said: "", total: 0, left: { common: 10, rare: 5, epic: 2, legendary: 1 }, window: { until: 0, left: { common: 0, rare: 0, epic: 0, legendary: 0 } }, ...o });

type Asked = { realm: string; expr: string };
function fakeChain(answers: Record<string, unknown>) {
  const asked: Asked[] = [];
  const answer = (realm: string, expr: string) => {
    asked.push({ realm, expr });
    const fn = expr.slice(0, expr.indexOf("("));
    if (!(fn in answers)) throw new Error("not answered: " + expr);
    return answers[fn];
  };
  return {
    asked,
    chain: {
      qjson: <T>(realm: string, expr: string, ok: (v: unknown) => v is T) => {
        const v = answer(realm, expr);
        return ok(v) ? Promise.resolve(v) : Promise.reject(Object.assign(new Error(`The chain's answer to ${expr} is not one this page can read.`), { kind: "chain" }));
      },
      qstr: (realm: string, expr: string) => Promise.resolve(String(answer(realm, expr))),
    },
  };
}

test("shop: each read asks the gnomes' realm once, its arguments quoted, its answer checked", async () => {
  const { chain, asked } = fakeChain({
    Collection: collection(),
    Gnome: { version: 1, id: "94", series: "genesis", name: "Tansy", tier: "epic", traits: "01", owner: "", price: 336e6, sold: false, closed: false },
    Sold: "05",
    GnomesOf: { version: 1, owner: A, total: 1, next: -1, rows: [{ id: "3", tier: "common", traits: "01" }] },
    Worn: "",
    WornMany: { version: 1, rows: [{ player: A, id: "3", name: "Thistle", tier: "common", traits: "01", equipped: false }] },
    CanBuy: can({ ok: true, total: 36e6 }),
  });
  const shop = makeShop(chain, "gno.land/r/x/gnogolf/gnomes");
  assert.equal((await shop.collection()).tiers.length, 4);
  assert.equal((await shop.gnome(94))?.name, "Tansy");
  const sold = await shop.sold();
  assert.deepEqual([1, 2, 3, 4].map(sold), [true, false, true, false]);
  assert.equal((await shop.gnomesOf(A)).rows[0].id, "3");
  assert.equal(await shop.worn(A), null);
  assert.equal((await shop.wornMany([A, "nobody", A])).get(A)?.name, "Thistle");
  assert.equal((await shop.canBuy(A, [7])).total, 36e6);
  assert.ok(asked.every((a) => a.realm === "gno.land/r/x/gnogolf/gnomes"));
  assert.deepEqual(asked.map((a) => a.expr), [
    "Collection()", 'Gnome("94")', "Sold()", `GnomesOf(address("${A}"), 0)`, `Worn(address("${A}"))`,
    `WornMany("${A}")`, `CanBuy(address("${A}"), "7")`,
  ]);
});

test("shop: nothing is asked for what is not an address or a gnome, and 'none' answers are null", async () => {
  const { chain, asked } = fakeChain({ Gnome: { version: 1, id: "" }, Worn: JSON.stringify({ version: 1, player: A, id: "9", name: "Moss", tier: "common", traits: "01", equipped: true }) });
  const shop = makeShop(chain);
  assert.equal(await shop.gnome(99999), null);
  assert.equal((await shop.worn(A))?.id, "9");
  assert.equal((await shop.gnomesOf("not-an-address")).total, 0);
  assert.equal((await shop.wornMany(["x", "y"])).size, 0);
  await assert.rejects(shop.canBuy("x", [1]), /address/);
  await assert.rejects(shop.gnome(0), /number/);
  assert.equal(asked.length, 2);
});

test("shop: a whole collection is read page by page, until the realm says there is no next", async () => {
  const asked: string[] = [];
  const chain = {
    qjson: <T>(_: string, expr: string, ok: (v: unknown) => v is T) => {
      asked.push(expr);
      const at = Number(/, (\d+)\)$/.exec(expr)![1]);
      const v = { version: 1, owner: A, total: 150, next: at === 0 ? 100 : -1, rows: Array.from({ length: at === 0 ? 100 : 50 }, (_, i) => ({ id: String(at + i + 1), tier: "common", traits: "01" })) };
      return ok(v) ? Promise.resolve(v) : Promise.reject(new Error("shape"));
    },
    qstr: () => Promise.resolve(""),
  };
  const rows = await makeShop(chain).allOf(A);
  assert.equal(rows.length, 150);
  assert.deepEqual(asked, [`GnomesOf(address("${A}"), 0)`, `GnomesOf(address("${A}"), 100)`]);
  assert.deepEqual(await makeShop(chain).allOf("nope"), []);
});

test("shop: an answer of another shape is refused, as the chain's", async () => {
  const { chain } = fakeChain({ Collection: { version: 1, open: "yes" }, GnomesOf: { version: 1, rows: [{ id: 3 }] } });
  const shop = makeShop(chain);
  await assert.rejects(shop.collection(), /not one this page can read/);
  await assert.rejects(shop.gnomesOf(A), /not one this page can read/);
  // the earned gnomes' switch is read too (read.gno Collection's "earnedOpen")
  const { earnedOpen: _, ...noSwitch } = collection();
  await assert.rejects(makeShop(fakeChain({ Collection: noSwitch }).chain).collection(), /not one this page can read/);
});

test("shop: the sold bitmap reads a bit an id, id 1 the lowest bit of the first byte", () => {
  const s = soldSet("8101");
  assert.deepEqual([1, 2, 7, 8, 9, 16, 17].map(s), [true, false, false, true, true, false, false]);
  assert.equal(soldSet("zz")(1), false); // not hex: nothing sold rather than nonsense
});

test("shop: GNOT exact, thousands apart; typed amounts back to ugnot", () => {
  assert.equal(gnot(30e6), "30");
  assert.equal(gnot(333_330_000), "333.33");
  assert.equal(gnot(1_240e6), "1,240");
  assert.equal(gnot(385_000), "0.385");
  assert.equal(gnot(1), "0.000001");
});

test("shop: a date is a date in UTC, today said as today; never a countdown", () => {
  const closes = Date.UTC(2026, 11, 14, 18) / 1000;
  assert.equal(utcDate(closes, T0), "Mon 14 Dec, 18:00 UTC");
  assert.equal(utcDate(closes, closes - 3600), "today, 18:00 UTC");
  assert.equal(utcDate(T0 + 86400, T0, true), "Sat 18:00 UTC"); // short: within the week
  assert.equal(utcDate(Date.UTC(2027, 9, 18, 11, 46) / 1000, T0), "Mon 18 Oct 2027, 11:46 UTC", "another year's: its year");
});

const isSold = (ids: number[]) => (id: number) => ids.includes(id);
test("shop: the now row follows the sale's life: teaser, players first, open, sold out, paused, closed", () => {
  const c = collection();
  assert.equal(nowRow(c, isSold([]), entries, T0 - 60).at, "teaser");
  const players = nowRow(c, isSold([1, 2]), entries, T0 + 60);
  assert.equal(players.at, "players");
  assert.ok(players.sale.size === 720 && players.sale.sold === 2 && players.sale.series === "genesis" && players.sale.name === "Genesis");
  assert.equal(nowRow(c, isSold([]), entries, T0 + 49 * 3600).at, "open");
  const all = Array.from({ length: 720 }, (_, i) => i + 1);
  assert.equal(nowRow(c, isSold(all), entries, T0 + 49 * 3600).at, "soldout");
  assert.equal(nowRow(collection({ open: false }), isSold([]), entries, T0 + 60).at, "paused");
  const closed = nowRow(collection({ series: CLOSED }), isSold([]), entries, T0);
  assert.deepEqual(closed, { at: "closed", closesAt: Date.UTC(2026, 11, 14, 18) / 1000, made: 486, never: 234 });
  assert.equal(nowRow(collection({ series: [genesis({ sale: null })] }), isSold([]), entries, T0).at, "none");
  // its name for people: the catalogue's, when given
  const named = nowRow(c, isSold([]), entries, T0 + 60, [{ id: "genesis", name: "The First" }]);
  assert.ok(named.at === "players" && named.sale.name === "The First");
});

test("shop: the genesis closing closes the genesis alone: a later series' sale sells on (close.gno isClosed)", () => {
  const later = [721, 722, 723].map((id, i) => ({ ...entries[0], id, series: "winter-2027", tier: i === 2 ? ("legendary" as const) : ("common" as const), home: "mountain" as const }));
  const all = [...entries, ...later];
  const winter = (start: number): SeriesRow => ({ name: "winter-2027", first: 721, last: 723, sold: 0, closed: false, sale: { start, playersUntil: start, prices: SALE.prices } });
  const c = collection({ series: [...CLOSED, winter(T0)] });
  const now = T0 + 60, none = isSold([]);
  assert.equal(onSale(all.find((e) => e.id === 721)!, c, none, now), true, "the later series' sale: on sale");
  assert.equal(onSale(entries[4], c, none, now), false, "a genesis gnome never sold: never made");
  const row = nowRow(c, none, all, now);
  assert.ok(row.at === "open" && row.sale.series === "winter-2027" && row.sale.name === "Winter-2027" && row.sale.size === 3, `the head shows the later series' sale, not "closed": ${row.at}`);
  assert.equal(nowRow(collection({ series: [...CLOSED, winter(T0 + 86400 * 30)] }), none, all, now).at, "teaser", "its sale to come");
  // no later sale at all: the sale is closed
  assert.equal(nowRow(collection({ series: [...CLOSED, { ...winter(T0), sale: null }] }), none, all, now).at, "closed");
  // two sales: the latest started still selling; the genesis sold out, the next to come (never a dead end)
  const both = (w: SeriesRow) => collection({ series: [genesis(), w] }), every = isSold(Array.from({ length: 720 }, (_, i) => i + 1));
  const pick = (r: ReturnType<typeof nowRow>) => (r.at === "closed" || r.at === "none" ? r.at : `${r.at} ${r.sale.series}`);
  assert.equal(pick(nowRow(both({ ...winter(T0 + 30), sold: 3 }), isSold([721, 722, 723]), all, now)), "players genesis", "winter sold out: the genesis sells on");
  assert.equal(pick(nowRow(both(winter(T0 + 30)), every, all, now)), "open winter-2027");
  assert.equal(pick(nowRow(both(winter(T0 + 86400 * 30)), every, all, now)), "teaser winter-2027");
  assert.equal(pick(nowRow(collection(), every, entries, now)), "soldout genesis");
});

test("shop: the promo is the sale to see, its lowest price, its Legendary and three faces; none once sold out or closed", () => {
  const c = collection(), open = promoOf(nowRow(c, isSold([1, 2, 3, 4]), entries, T0 + 49 * 3600), c, entries)!;
  assert.equal(open.at, "open");
  assert.deepEqual([open.name, open.size, open.sold, open.from], ["Genesis", 720, 4, 36e6]);
  assert.ok(open.legendary && open.legendary.id === 104 && open.legendary.price === 1296e6);
  // each face with its own tier, the catalogue's: an Epic, a Rare, a Common of the sale
  assert.deepEqual(open.faces.map((f) => f.tier), ["epic", "rare", "common"]);
  for (const f of open.faces) assert.equal(entries.find((e) => e.id === f.id)?.tier, f.tier);
  assert.deepEqual(promoWords(open, T0 + 49 * 3600), { title: "Genesis", line: "720 gnomes, from 36 GNOT", state: "4 of 720 found a player" });
  assert.match(promoWords(promoOf(nowRow(c, isSold([]), entries, T0 + 60), c, entries)!, T0 + 60).state, /^Players first until /);
  assert.match(promoWords(promoOf(nowRow(c, isSold([]), entries, T0 - 60), c, entries)!, T0 - 60).state, /^Opens /);
  assert.equal(promoOf(nowRow(collection({ open: false }), isSold([]), entries, T0 + 60), c, entries)!.at, "paused");
  const all = Array.from({ length: 720 }, (_, i) => i + 1);
  assert.equal(promoOf(nowRow(c, isSold(all), entries, T0 + 49 * 3600), c, entries), null, "sold out: nothing to promote");
  assert.equal(promoOf(nowRow(collection({ series: CLOSED }), isSold([]), entries, T0), c, entries), null);
  // a sale without some tiers: its faces are what it holds, each named with its tier (never by its place)
  const commons = entries.filter((e) => e.tier === "common"), onlyCommons = collection({ series: [genesis({ sale: { ...SALE, playersUntil: T0 } })] });
  const thin = promoOf(nowRow(onlyCommons, isSold([]), commons, T0 + 60), onlyCommons, commons)!;
  assert.deepEqual(thin.faces.map((f) => f.tier), ["common"]);
  assert.equal(thin.legendary, null);
  assert.equal(thin.from, 36e6, "from: the tiers the sale holds, not the others' prices");
  // no price above 0 in what it holds: no "from" at all (never "from Infinity GNOT", never "from 0")
  const free = collection({ series: [genesis({ sale: { start: T0, playersUntil: T0, prices: [0, 0, 0, 0] } })] });
  const none = promoOf(nowRow(free, isSold([]), entries, T0 + 60), free, entries)!;
  assert.equal(none.from, 0);
  assert.equal(promoWords(none, T0 + 60).line, "720 gnomes");
  // the words never press: no countdown, no "only", no "last"
  for (const p of [open]) for (const w of Object.values(promoWords(p, T0))) assert.doesNotMatch(w, /only|last|hurry|left|invest|value/i);
});

test("shop: no closing line when no closing date is set (a launch may leave it unset), nor once closed", () => {
  assert.equal(showsClosing(collection({ closesAt: 0 })), false);
  assert.equal(showsClosing(collection()), true);
  assert.equal(showsClosing(collection({ series: CLOSED })), false, "closed: the sale's card says it");
});
test("shop: the closing line's room: the line with a date, none without, kept while the sale is not read yet", () => {
  assert.equal(closingSlot(collection()), "line");
  assert.equal(closingSlot(collection({ closesAt: 0 })), "none");
  assert.equal(closingSlot(null), "room", "unknown: the room kept, the line may come");
});
test("shop: a genesis with no closing date (closesAt 0) sells on: no closing, nothing never made, years on", () => {
  const c = collection({ closesAt: 0 }), later = T0 + 400 * 86400, seen = { c, sold: isSold([]), mine: new Set<number>(), now: later };
  assert.equal(nowRow(c, isSold([1]), entries, later).at, "open");
  const line = saleLine(nowRow(c, isSold([1]), entries, later), c, entries, isSold([1]), later);
  assert.ok(line && line.at === "open" && !/never|close/i.test(JSON.stringify(line)), "the card says no closing");
  assert.match(cardFact(entries[1], seen), / GNOT$/, "its price, not \"Never made\"");
  assert.ok(canBuyCard(entries[1], seen));
  const unlisted = whyNot(can({ reason: "unlisted" }), collection({ closesAt: 0, series: [genesis({ sale: null })] }), { id: 94, tier: "epic", home: "garden" }, T0);
  assert.deepEqual(unlisted, { button: "Not on sale yet", note: "From the Garden." }, "no date: no \"or never\"");
});

test("shop: a player's gnomes titled by their name, else their short address, never \"Their's\"", () => {
  assert.equal(theirTitle("alice", "g1abcdefghijklmnopqrstuvwxyz0123456789cd"), "alice's gnomes");
  assert.equal(theirTitle("", "g1abcdefghijklmnopqrstuvwxyz0123456789cd"), "g1abcdef…89cd's gnomes");
});

test("shop: Buy on a card on sale only", () => {
  const c = collection();
  const seen = { c, sold: isSold([2]), mine: new Set([3]), now: T0 + 49 * 3600 };
  assert.equal(canBuyCard(entries[0], seen), true);
  assert.equal(canBuyCard(entries[1], seen), false, "found a player");
  assert.equal(canBuyCard(entries[2], seen), false, "yours");
  assert.equal(canBuyCard(entries[0], { ...seen, now: T0 - 60 }), false, "its sale not started yet");
  assert.equal(canBuyCard(entries[0], { ...seen, c: collection({ series: [genesis({ sale: null })] }) }), false, "no sale opened yet");
  assert.equal(canBuyCard(entries[0], { ...seen, c: collection({ open: false }) }), false, "the sale paused");
});

test("shop: every refusal CanBuy gives has its words: the button's and a note", () => {
  const c = collection(), until = T0 + 48 * 3600;
  const tansy = { id: 94, tier: "epic" as const, home: "garden" as const };
  const w = (r: CanBuy) => whyNot(r, c, tansy, T0 + 60);
  assert.equal(w(can({ ok: true })), null);
  assert.deepEqual(w(can({ reason: "paused" })), { button: "Paused for a moment", note: "The sale picks up where it stopped." });
  assert.deepEqual(w(can({ reason: "players-only", window: { until, left: { common: 3, rare: 2, epic: 1, legendary: 0 } } })), { button: "Players first until Sun 18:00 UTC", note: "Save one round on-chain to buy now.", play: true });
  assert.deepEqual(w(can({ reason: "window-cap", window: { until, left: { common: 3, rare: 2, epic: 0, legendary: 0 } } })), { button: "1 of 1 Epic this window", note: "Your share until Sun 18:00 UTC. Then open to everyone." });
  assert.deepEqual(w(can({ reason: "cap", left: { common: 10, rare: 5, epic: 0, legendary: 1 } })), { button: "2 of 2 Epics", note: "The most one wallet buys." });
  assert.deepEqual(w(can({ reason: "later" })), { button: "Opens today, 18:00 UTC", note: "From the Garden." });
  // two series' sales to come: the date is the gnome's own series'
  const two = collection({ series: [genesis({ sale: { ...SALE, start: T0 + 86400 } }), { name: "winter-2027", first: 721, last: 723, sold: 0, closed: false, sale: { ...SALE, start: T0 + 7 * 86400 } }] });
  assert.equal(whyNot(can({ reason: "later" }), two, { id: 722, tier: "common", home: "mountain" }, T0)?.button, "Opens Fri 16 Oct, 18:00 UTC");
  assert.equal(whyNot(can({ reason: "later" }), two, tansy, T0)?.button, "Opens Sat 18:00 UTC");
  assert.deepEqual(w(can({ reason: "unlisted" })), { button: "Not on sale yet", note: "From the Garden. Its sale opens before Mon 14 Dec, 18:00 UTC, or never." });
  assert.deepEqual(w(can({ reason: "taken" })), { button: "Already found a player", note: "" });
  assert.deepEqual(w(can({ reason: "closed" })), { button: "Never made", note: "The sale closed before this gnome found a player." });
  assert.deepEqual(w(can({ reason: "unknown" })), { button: "No gnome by that number", note: "" });
  // a code this page does not know: the realm's own sentence, never silence
  assert.deepEqual(w(can({ reason: "newer" as CanBuy["reason"], said: "the moon is full" })), { button: "Can't be bought now", note: "The chain says: the moon is full." });
});
test("shop: no buyer to ask CanBuy for (no wallet connected): what the sale alone says, in Buy's order and whyNot's words", () => {
  const tansy = { id: 94, tier: "epic" as const, home: "garden" as const };
  assert.equal(saleWhyNot(collection(), tansy, T0 + 48 * 3600 + 60), null, "on sale to everyone");
  // the players' window: only a wallet tells whether its holder saved a round, so it says so, and connecting may lift it
  assert.deepEqual(saleWhyNot(collection(), tansy, T0 + 60), { button: "Players first until Sun 18:00 UTC", note: "Save one round on-chain to buy now.", play: true, connect: true });
  assert.deepEqual(saleWhyNot(collection({ open: false }), tansy, T0 - 60), { button: "Paused for a moment", note: "The sale picks up where it stopped." }, "paused: Buy's first refusal");
  assert.deepEqual(saleWhyNot(collection(), tansy, T0 - 60), { button: "Opens today, 18:00 UTC", note: "From the Garden." });
  assert.deepEqual(saleWhyNot(collection({ series: [genesis({ sale: null })] }), tansy, T0), { button: "Not on sale yet", note: "From the Garden. Its sale opens before Mon 14 Dec, 18:00 UTC, or never." });
});

test("shop: a buy with no hash to read, by the gnome read again: landed (the buyer's), taken (another's), or not yet", () => {
  const me = "g1u6gljuvfjhfp6rzeud99567tmr5zncl6sa54vd", other = "g1f3chauez3mk9evmwczjwcwfy8pysfy9jn2p3m7";
  const g = { id: "5", series: "genesis", name: "Nell", tier: "common", traits: "", owner: "", price: 36e6, sold: false, closed: false };
  assert.equal(landing({ ...g, owner: me, sold: true }, me), "mine");
  assert.equal(landing({ ...g, owner: other, sold: true }, me), "taken");
  assert.equal(landing(g, me), null, "still unsold: nothing landed yet");
  assert.equal(landing(null, me), null);
});

test("shop: the bill: each cost, at most their sum, its total said up to the hundredth, short by what the balance lacks", () => {
  const b = bill({ price: 333_330_000, bytes: 3849, cap: 19_234, storagePrice: 100, gas: 50e6, gasPrice: 0.001, balance: 120e6 });
  assert.equal(b.price, 333_330_000);
  assert.equal(b.deposit, 384_900, "about: the bytes expected at 100 ugnot");
  assert.equal(b.depositCap, 1_923_400, "at most: the cap the call carries (max_deposit)");
  assert.equal(b.fee, 50_000); // 50M gas at 0.001
  // the wallet's own rule (adena.ts): never a copy that drifts from what Adena is asked
  assert.equal(b.fee, feeFor(50e6, 0.001));
  assert.equal(b.most, 333_330_000 + 1_923_400 + 50_000, "the most the chain can take: price, fee, the deposit's cap");
  assert.equal(b.total, 335_310_000, "the sum up to the hundredth: never under the most");
  assert.equal(b.short, b.most - 120e6);
  assert.equal(bill({ price: 0, bytes: 100, cap: 100, storagePrice: 100, gas: 1e6, gasPrice: 0.001, balance: null }).short, null);
  assert.equal(bill({ price: 0, bytes: 100, cap: 100, storagePrice: 100, gas: 1e6, gasPrice: 0.001, balance: 10e6 }).short, 0);
});

test("shop: the gallery's shelf: all, mine; tier counts; filters; a page of 48", () => {
  const c = collection();
  const sold = isSold([1, 2, 3]);
  const now = T0 + 49 * 3600;
  const all = shelf(entries, { view: "all" }, { c, sold, mine: new Set(), now });
  assert.equal(all.list.length, 720, "every gnome on the one shelf, the sold ones too (their card says it)");
  assert.deepEqual(all.tiers, { common: 504, rare: 144, epic: 65, legendary: 7 });
  assert.deepEqual(shelf(entries, { view: "mine" }, { c, sold, mine: new Set([94, 3]), now }).list.map((e) => e.id), [3, 94]);
  assert.deepEqual(shelf(entries, { view: "all", text: "#94" }, { c, sold, mine: new Set(), now }).list.map((e) => e.id), [94]);
  assert.deepEqual(shelf(entries, { view: "all", text: "94" }, { c, sold, mine: new Set(), now }).list.map((e) => e.id).slice(0, 1), [94]);
  assert.equal(shelf(entries, { view: "all", tier: "legendary" }, { c, sold, mine: new Set(), now }).list.length, 7);
  assert.equal(PAGE, 48);
});

test("shop: a card's one fact: the price, the player, Yours, Never made, when it opens, not on sale yet", () => {
  const c = collection(), now = T0 + 49 * 3600;
  const e = (id: number) => entries.find((x) => x.id === id)!;
  assert.equal(cardFact(e(5), { c, sold: isSold([]), mine: new Set(), now }), "36 GNOT");
  assert.equal(cardFact(e(5), { c, sold: isSold([5]), mine: new Set([5]), now }), "Yours");
  assert.equal(cardFact(e(5), { c, sold: isSold([5]), mine: new Set(), now }), "Found a player");
  assert.equal(cardFact(e(104), { c, sold: isSold([]), mine: new Set(), now }), "1,296 GNOT", "a Legendary at its price, as any gnome");
  assert.equal(cardFact(e(200), { c, sold: isSold([]), mine: new Set(), now: T0 - 60 }), "Opens today, 18:00 UTC");
  assert.equal(cardFact(e(200), { c: collection({ series: [genesis({ sale: null })] }), sold: isSold([]), mine: new Set(), now }), "Not on sale yet");
  const closedC = collection({ series: [genesis({ sold: 1, closed: true })] });
  assert.equal(cardFact(e(6), { c: closedC, sold: isSold([5]), mine: new Set(), now }), "Never made");
});

test("shop: a team, Legendary first, then Epic, Rare, Common, earned, then by number", () => {
  const rows = [{ id: "7", tier: "common" }, { id: "104", tier: "legendary" }, { id: "1000001", tier: "earned" }, { id: "94", tier: "epic" }, { id: "73", tier: "rare" }, { id: "2", tier: "common" }];
  assert.deepEqual(teamOrder(rows).map((r) => r.id), ["104", "94", "73", "2", "7", "1000001"]);
});

test("shop: the words of each share moment: about the game, never value", () => {
  const w = shareWords;
  assert.equal(w.bought("Tansy", 94), "I just adopted Tansy, gnome #94 of Gnogolf. Tansy rolls for me now");
  assert.equal(w.equipped("Tansy", "garden"), "My gnome for the boards: Tansy of the Garden. Race my ghost");
  assert.equal(w.equipped("Tansy", "town"), "My gnome for the boards: Tansy of Mushroom Town. Race my ghost", "the world as the game names it");
  assert.equal(w.equipped("Tansy", "mines"), "My gnome for the boards: Tansy of the Crystal Mines. Race my ghost");
  assert.equal(w.team(31, "The Miller"), "My Gnogolf team: 31 gnomes, The Miller up front. Race their ghosts");
  assert.equal(w.team(1, "Tansy"), "My Gnogolf team: Tansy. Race my ghost");
  for (const s of Object.values(w).map((f) => (f as (...a: string[]) => string)("X", "1")))
    assert.doesNotMatch(s, /\b(NFT|mint|token|floor|invest|value|limited)\b/i);
});

test("shop: the sale card: the series' name, the ball at the share that found a player, each tier's own, its Legendaries at the flag", () => {
  const c = collection(), at = T0 + 49 * 3600, sold = isSold([1, 2, 73, 104, 208]);
  const line = saleLine(nowRow(c, sold, entries, at), c, entries, sold, at)!;
  assert.ok(line.at === "open");
  // the card's two lines: its title, then its count (the Legendaries' words beside it)
  assert.equal(line.title, "Genesis");
  assert.equal(line.count, "5 of 720 found a player");
  assert.equal(line.label, "Genesis: 5 of 720 gnomes found a player");
  assert.equal(line.share, 5 / 720);
  assert.deepEqual(line.tiers.map((t) => [t.tier, t.found, t.total, t.price]), [["common", 2, 504, 36e6], ["rare", 1, 144, 72e6], ["epic", 0, 65, 336e6], ["legendary", 2, 7, 1296e6]]);
  assert.equal(line.tiers[0].label, "Common, 36 GNOT: 2 of 504 found a player");
  // the first Legendary still waiting stands for them (104 and 208 found a player: 311, the Town's)
  assert.deepEqual(line.legend, { id: 311, name: "5 of 7 Legendaries", words: "5 of 7 Legendaries wait at the flag" });
  assert.equal(line.chip, null, "open to everyone: nothing to say but the count");
  const fresh = saleLine(nowRow(c, isSold([]), entries, at), c, entries, isSold([]), at)!;
  assert.ok(fresh.at === "open" && fresh.legend?.words === "7 Legendaries wait at the flag" && fresh.legend.id === 104);
  const legends = entries.filter((e) => e.tier === "legendary").map((e) => e.id), oneLeft = isSold(legends.slice(0, 6));
  const last = saleLine(nowRow(c, oneLeft, entries, at), c, entries, oneLeft, at)!;
  assert.ok(last.at === "open" && last.legend?.words === "1 of 7 Legendaries waits at the flag");
  const gone = isSold(legends), won = saleLine(nowRow(c, gone, entries, at), c, entries, gone, at)!;
  assert.ok(won.at === "open" && won.legend?.words === "All 7 Legendaries found a player");
  // one Legendary in what it holds: his own name, waiting or taken
  const garden = entries.filter((e) => e.id <= 104);
  const waits = saleLine(nowRow(c, isSold([]), garden, at), c, garden, isSold([]), at)!;
  assert.ok(waits.at === "open" && waits.legend?.name === "The Miller" && waits.legend.words === "The Miller waits at the flag");
  const taken = saleLine(nowRow(c, isSold([104]), garden, at), c, garden, isSold([104]), at)!;
  assert.ok(taken.at === "open" && taken.legend?.words === "The Miller found a player");
  // the menu's and the finish card's words, the same name
  const p = promoOf(nowRow(c, isSold([]), entries, at), c, entries)!;
  assert.equal(promoWords(p, at).title, "Genesis");
  assert.equal(promoWords(p, at).line, "720 gnomes, from 36 GNOT");
});

test("shop: the sale card's edges: none sold, all sold, not started, players first, paused, closed, no sale", () => {
  const c = collection(), all = Array.from({ length: 720 }, (_, i) => i + 1), none = isSold([]);
  const zero = saleLine(nowRow(c, none, entries, T0 + 49 * 3600), c, entries, none, T0 + 49 * 3600)!;
  assert.ok(zero.at === "open" && zero.share === 0 && zero.count === "0 of 720 found a player" && zero.tiers.every((t) => t.found === 0));
  const full = saleLine(nowRow(c, isSold(all), entries, T0 + 49 * 3600), c, entries, isSold(all), T0 + 49 * 3600)!;
  assert.ok(full.at === "soldout" && full.share === 1 && full.count === "All 720 found a player");
  assert.equal(full.label, "Genesis: all 720 gnomes found a player");
  assert.ok(full.tiers.every((t) => t.found === t.total));
  const teaser = saleLine(nowRow(c, none, entries, T0 - 60), c, entries, none, T0 - 60)!;
  assert.ok(teaser.at === "teaser" && teaser.share === 0);
  assert.deepEqual(teaser.chip, { text: "Opens today, 18:00 UTC", short: "Opens 18:00 UTC", full: "Genesis opens today, 18:00 UTC." });
  const players = saleLine(nowRow(c, none, entries, T0 + 60), c, entries, none, T0 + 60)!;
  assert.deepEqual(players.at !== "closed" && players.chip, { text: "Players first · until Sun 18:00 UTC", short: "Players first · Sun 18:00 UTC", full: "Players first until Sun 18:00 UTC: save one round on-chain to buy now." });
  const p = collection({ open: false }), paused = saleLine(nowRow(p, none, entries, T0 + 60), p, entries, none, T0 + 60)!;
  assert.deepEqual(paused.at !== "closed" && paused.chip, { text: "Paused for a moment", short: "Paused", full: "Paused for a moment: the sale picks up where it stopped." });
  const k = collection({ series: CLOSED });
  assert.deepEqual(saleLine(nowRow(k, none, entries, T0), k, entries, none, T0), { at: "closed", title: "The sale is closed", count: "486 made · 234 never made", label: "The sale is closed: 486 gnomes made, 234 never made" });
  const w = collection({ series: [genesis({ sale: null })] });
  assert.equal(saleLine(nowRow(w, none, entries, T0), w, entries, none, T0), null);
  // a tier the sale holds at no price: its count kept, no price said; a sale of one tier holds that tier alone
  const free = collection({ series: [genesis({ sale: { ...SALE, prices: [36e6, 0, 336e6, 1296e6] } })] }), at = T0 + 49 * 3600;
  const thin = saleLine(nowRow(free, none, entries, at), free, entries, none, at)!;
  assert.ok(thin.at === "open" && thin.tiers[1].price === 0 && thin.tiers[1].label === "Rare: 0 of 144 found a player");
  const commons = entries.filter((e) => e.tier === "common"), one = saleLine(nowRow(c, none, commons, at), c, commons, none, at)!;
  assert.ok(one.at === "open" && one.tiers.length === 1 && one.legend === null);
  // the words never press: no countdown, no "only", no "last"
  for (const l of [zero, full, teaser, players, paused]) for (const s of [l.label, l.title, l.count, l.at !== "closed" && l.chip ? l.chip.text + l.chip.full : ""]) assert.doesNotMatch(s, /only|last|hurry|left|invest|value/i);
});

test("shop: every refusal the realm can give a page's call has plain words (docs/specs/gui-design.md), never the raw panic", async () => {
  const { readFileSync } = await import("node:fs");
  const dir = new URL("../../gno.land/r/gnogolf/gnomes/", import.meta.url);
  // the files of the calls a page sends (Buy, Equip, MintEarned) and what they reach; the owner's own refusals are not a page's
  const owners = /^gnomes: (store has no rules to accept|the rules accepted are|only the owner)/;
  const said = ["gnomes: rules changed"]; // (MintEarned: "gnomes: " + prove's why)
  for (const f of ["buy.gno", "gnomes.gno", "equip.gno", "earned.gno", "token.gno", "holdings.gno", "close.gno"]) {
    const src = readFileSync(new URL(f, dir), "utf8");
    // each sentence as the realm builds it: its literals, a figure ("7") where it adds one
    for (const line of src.split("\n")) {
      const at = line.indexOf('"gnomes: ');
      if (at < 0) continue;
      const x = [...line.slice(at).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("7").replace(/ $/, " 7");
      if (!owners.test(x) && x !== "gnomes: 7") said.push(x); // ("gnomes: " + why: prove's, "rules changed" above)
    }
  }
  // close.gno: only the closing date reaches a Buy (errClosedOn); its other sentences are SetCloseAt's, the owner's
  const reached = said.filter((x) => !/^gnomes: (publish the genesis first|a closing date is announced|the closing date comes forward|the genesis sale starts on)/.test(x));
  assert.ok(reached.length >= 25, `the scan found the realm's sentences (${reached.length})`);
  for (const x of reached) {
    const w = refusalWords(`--= Error =--\nData: ${x}`);
    assert.ok(w && !w.includes("gnomes:"), `"${x}" has plain words (got ${w})`);
  }
  assert.equal(refusalWords("gnomes: the sale is closed"), "Paused for a moment: buying picks up where it stopped.");
  assert.equal(refusalWords("gnomes: players only until 2026-12-20 18:00 UTC: finish a hole first"), "Players first until 2026-12-20 18:00 UTC: save one round on-chain to buy now.");
  assert.equal(refusalWords("gnomes: wrong payment, send exactly 72000000ugnot"), "The price changed while this page was open: it is now 72 GNOT.");
  assert.equal(refusalWords("gnome 7 is not on sale yet"), null, "only the realm's own words are mapped");
});

test("shop: what left the wallet after a refusal: nothing before a block, the fee alone once in one", () => {
  assert.equal(refusedCost(false), "Nothing was sent.");
  assert.equal(refusedCost(true, 44_000), "Nothing was bought or changed, and the price stayed in your wallet; the network fee (0.044 GNOT) was paid.");
  assert.match(refusedCost(true), /the network fee was paid/);
});

test("shop: an earned gnome's sheet, from the player's Proof: claim, or why not", () => {
  const p = { kind: "wizard", player: "g1u6gljuvfjhfp6rzeud99567tmr5zncl6sa54vd", ok: true, minted: "", holes: 18, finished: 18, missing: [] };
  assert.deepEqual(earnedState(p, true), { claim: true, say: "The chain proves your feat: this gnome is yours to claim." });
  assert.equal(earnedState(p, false).claim, false, "earned gnomes switched off");
  assert.match(earnedState({ ...p, ok: false, reason: "paused" }, true).say, /paused for a moment/);
  assert.match(earnedState({ ...p, ok: false, reason: "rules changed" }, true).say, /paused for a rules update/);
  assert.match(earnedState({ ...p, minted: "1000001" }, true).say, /Yours already/);
  assert.equal(earnedState({ ...p, ok: false, finished: 16, missing: ["garden/1", "garden/4"] }, true).say, "Not earned yet: 16 of 18 holes finished (still to do: garden/1, garden/4).");
  assert.deepEqual(earnedState(null, true), { claim: false, say: "" }, "not read (no wallet): nothing claimed");
});
