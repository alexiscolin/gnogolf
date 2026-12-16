// lib/gnomes/tx.ts, the gnomes' signatures (r/gnogolf/gnomes): each one
// call alone (Buy, Equip), the exact coins with it, the gas the
// chain was measured to take with room; and the same call as a gnokey line,
// built from it, never written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Adena } from "../lib/adena.ts";
import { GNOME_TX, capOf, gnomeCall, sendGnome, gnokeyGnome, maxDeposit, paidOf, aboutCost, refusalSaid } from "../lib/gnomes/tx.ts";
import { simAsk } from "../lib/adena.ts";
import { bill } from "../lib/gnomes/shop.ts";

const ADDR = "g1" + "a".repeat(38), RPC = "http://127.0.0.1:26657", CHAIN = "dev", GN = "gno.land/r/nym-x/gnogolf/gnomes";
type Tx = { messages: { type: string; value: Record<string, unknown> }[]; gasFee: number; gasWanted: number; memo: string };
function adena(reply: { status: string; code?: number; data?: unknown } = { status: "success", data: { hash: "aGFzaA==", height: 9 } }) {
  const sent: Tx[] = [];
  const a = {
    GetNetwork: () => Promise.resolve({ status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }),
    SwitchNetwork: () => Promise.resolve({ status: "success" }),
    AddNetwork: () => Promise.resolve({ status: "success" }),
    DoContract: (tx: Tx) => (sent.push(tx), Promise.resolve(reply)),
  };
  (globalThis as unknown as { window?: { adena?: Adena } }).window = { adena: a as unknown as Adena };
  return sent;
}
const at = { address: ADDR, realm: GN, price: 0.001, chainId: CHAIN, rpc: RPC };

test("gnome calls: each the realm's own function, its arguments checked, the coins exact", () => {
  assert.deepEqual(gnomeCall.buy([94], 336_000_000), { func: "Buy", args: ["94"], send: 336_000_000, gas: GNOME_TX.buy.gas(1), bytes: GNOME_TX.buy.bytes(1, true), cap: capOf(GNOME_TX.buy.bytes(1, true)) });
  assert.deepEqual(gnomeCall.earned("king").args, ["king"]);
  assert.throws(() => gnomeCall.earned("dragon"), /Nothing to sign/, "a kind the realm does not know");
  assert.deepEqual(gnomeCall.buy([6, 7], 60_000_000).args, ["6,7"]);
  assert.deepEqual(gnomeCall.buy([104], 1_296_000_000).args, ["104"], "a Legendary is bought as any gnome");
  assert.deepEqual(gnomeCall.equip(5).args, ["5"]);
  assert.deepEqual(gnomeCall.equip(null).args, [""], "taken off: everyone sees the best again");
  for (const bad of [() => gnomeCall.buy([], 1), () => gnomeCall.buy([1, 2, 3, 4, 5, 6], 1), () => gnomeCall.buy([1.5], 1), () => gnomeCall.buy([1], 0),
    () => gnomeCall.buy([1, 1], 2), () => gnomeCall.buy([1], 1.5), () => gnomeCall.equip(0), () => gnomeCall.equip(Number.NaN)])
    assert.throws(bad, /Nothing to sign/);
});

test("gnome calls: with no simulation, the gas and bytes asked are over what each took on a v1.8.1 chain (sellout-gas.tsv, e2e-txs.tsv)", () => {
  // gas measured: a Buy of one 27.4M to 39.0M, of two 47.1M, of five 47.2M to 74.0M (series 1 to 3); an Equip 10.8M; MintEarned 24.3M
  for (const [n, took] of [[1, 39.05e6], [2, 48.5e6], [5, 74.0e6]] as const) assert.ok(gnomeCall.buy(Array.from({ length: n }, (_, i) => i + 1), 1).gas >= took, `Buy of ${n}`);
  assert.ok(gnomeCall.equip(5).gas >= 10.8e6 * 1.25);
  assert.ok(gnomeCall.earned("king").gas >= 24.3e6 + 44.3e6, "the King's proof, the heaviest");
  // a full chain (vB: 64 series, 90 holes, 54,360 bests): the Golden Gnome 236.4M, the King 218.6M, the others up to 73.7M, a refused proof 174.9M
  for (const k of ["wizard", "viking", "golden", "pirate", "diver", "baker", "mayor", "king", "miner"]) assert.ok(gnomeCall.earned(k).gas >= 236_418_838 * 1.25, k);
  // bytes: what the deposit is capped at holds the most measured, a wallet's first gnome and a later one, 1 to 5 ids
  const cases: [n: number, first: boolean, stored: number][] = [[1, true, 6_351], [1, false, 2_590], [2, false, 10_062], [5, true, 15_542], [5, false, 27_268]];
  for (const [n, first, stored] of cases) assert.ok(gnomeCall.buy(Array.from({ length: n }, (_, i) => i + 1), 1, { first }).cap >= stored, `Buy of ${n}, first ${first}: ${stored} bytes`);
  assert.ok(gnomeCall.equip(5).cap >= 477, "an Equip's 449 to 477");
  assert.ok(gnomeCall.earned("wizard").cap >= 3_555, "an earned gnome's 3,555 (z_storage_earned)");
});

test("gnome calls: a simulation sizes the call (gas used + a tenth + 10M, its bytes), the deposit capped over them", () => {
  const c = gnomeCall.buy([8], 36e6, { first: true, sim: { gas: 27_282_725, bytes: 2_490 } });
  assert.equal(c.gas, simAsk(27_282_725));
  assert.equal(c.bytes, 2_490);
  assert.equal(c.cap, capOf(2_490));
  assert.ok(capOf(2_490) >= 2_490 * 1.1 + 15_000, "room for a node of a shared tree split before it lands");
});

test("gnome calls: the order's \"at most\" holds what the buyer really pays, within a tenth, first gnome and later, 1 to 5 ids", () => {
  // measured on a local v1.8.1 chain: ids, price each, first, gas used, bytes stored; the fee paid is the gas wanted at 0.001, the deposit 100 a byte
  const runs: [n: number, each: number, first: boolean, stored: number][] = [[1, 36e6, true, 6_351], [1, 36e6, true, 4_776], [1, 36e6, false, 2_492], [1, 1296e6, false, 2_575],
    [2, 336e6, false, 4_980], [2, 336e6, false, 10_062], [5, 36e6, true, 15_363], [5, 36e6, false, 12_384], [5, 72e6, false, 27_268]];
  for (const [n, each, first, stored] of runs) {
    const c = gnomeCall.buy(Array.from({ length: n }, (_, i) => i + 1), n * each, { first });
    const b = bill({ price: n * each, bytes: c.bytes, cap: c.cap, storagePrice: 100, gas: c.gas, gasPrice: 0.001, balance: null });
    const paid = n * each + b.fee + stored * 100;
    assert.ok(b.total >= paid, `never under what is paid (${n}, first ${first})`);
    assert.ok(b.total <= paid * 1.1, `within a tenth of it (${n}, first ${first}): ${b.total} for ${paid}`);
  }
});

test("sendGnome: one message to Adena, the realm's path, the send in ugnot, nothing else", async () => {
  const sent = adena();
  const r = await sendGnome(gnomeCall.buy([94], 336_000_000), at);
  assert.deepEqual(r, { hash: "aGFzaA==", height: 9 });
  assert.equal(sent.length, 1);
  const buy = gnomeCall.buy([94], 336_000_000);
  assert.deepEqual(sent[0].messages, [{ type: "/vm.m_call", value: { caller: ADDR, send: "336000000ugnot", pkg_path: GN, func: "Buy", args: ["94"], max_deposit: `${buy.cap * 100}ugnot` } }],
    "the deposit capped at the bill's \"at most\": the chain refuses rather than lock more");
  assert.equal(sent[0].gasWanted, GNOME_TX.buy.gas(1));
  await sendGnome(gnomeCall.equip(5), at);
  assert.equal(sent[1].messages[0].value.send, "", "Equip sends no coin");
});

test("sendGnome: cancelled in Adena says nothing was sent; a refusal carries the realm's words", async () => {
  adena({ status: "failure", code: 4000 });
  await assert.rejects(sendGnome(gnomeCall.equip(5), at), (e: Error & { cancelled?: boolean }) => !!e.cancelled && /nothing was sent/i.test(e.message));
  adena({ status: "failure", code: 0, data: { error: { message: "gnomes: this gnome is already sold" } } });
  await assert.rejects(sendGnome(gnomeCall.buy([94], 336e6), at), /already sold/);
  await assert.rejects(sendGnome(gnomeCall.buy([94], 336e6), { ...at, realm: "gno.land/r/x; rm -rf" }), /Nothing to sign/);
});

test("gnokeyGnome: the very call, as one gnokey line at its gas and fee, for this chain", () => {
  assert.equal(gnokeyGnome(gnomeCall.buy([94], 336_000_000), at),
    `gnokey maketx call -pkgpath ${GN} -func Buy -args 94 -send 336000000ugnot -gas-fee ${Math.ceil(GNOME_TX.buy.gas(1) * 0.001)}ugnot -gas-wanted ${GNOME_TX.buy.gas(1)} -max-deposit ${maxDeposit(gnomeCall.buy([94], 1))}ugnot -broadcast -chainid dev -remote ${RPC} <your-key-name>`);
  assert.match(gnokeyGnome(gnomeCall.earned("wizard"), { ...at, storage: 200 }), / -func MintEarned -args wizard -gas-fee \d+ugnot -gas-wanted \d+ -max-deposit \d+ugnot /);
  assert.match(gnokeyGnome(gnomeCall.equip(null), at), / -func Equip -args '' -gas-fee /);
  assert.doesNotMatch(gnokeyGnome(gnomeCall.equip(5), at), /-send/);
  assert.equal(gnokeyGnome(gnomeCall.buy([104], 1296e6), { ...at, realm: "not a realm" }), "");
});


test("paidOf: what a transaction really cost, from the node's /tx: its signed fee and its deposit events", () => {
  // a Buy of gnome 4 by a test key on a local v1.8.1 chain, as the node returns it (gnokey: GAS WANTED 44000000, STORAGE FEE 250200ugnot)
  const fee = "CokBCgovdm0ubV9jYWxsEnsKKGcxOXNzcXZoazk4MzM5dHprMmdxeXR3Y2h5Y2NubjN0ZzNscGhsc3QSDTM2MDAwMDAwdWdub3QaDDE3ODAwMDB1Z25vdCIqZ25vLmxhbmQvci9ueW0tZ25vbWV0ZXN0MDAwL2dub2dvbGYvZ25vbWVzKgNCdXkyATQSEQiAjPspEgo0NDAwMHVnbm90Gn4KOgoTL3RtLlB1YktleVNlY3AyNTZrMRIjCiEDD0qD9Y6I2hLMx2phhFidsBDIOBXeLPFJBcGM1b0Lu1sSQPD3EfaGKh+1jD5cZ0uQOU/PmiG2YAgTujY9E2bzx7r4CfJYWDp6XZVJ6u5FKI+cUaCIAFnXzkT0ddTFzY4qOVM=";
  const result = { tx: fee, tx_result: { ResponseBase: { Events: [{ "@type": "/bank.TransferEvent", coins: "36000000ugnot" },
    { "@type": "/tm.StorageDepositEvent", bytes_delta: "2502", fee_delta: "250200ugnot", pkg_path: GN }] } } };
  assert.deepEqual(paidOf(result), { fee: 44_000, deposit: 250_200 });
  assert.equal(paidOf({ tx_result: {} }), null, "no transaction: nothing said");
  assert.equal(paidOf(null), null);
});

test("aboutCost: an Equip's hint from its own figures (fee and deposit), no more the constant price alone", () => {
  // a first Equip cost 0.0699 GNOT (449 bytes and a 0.025 fee): the hint says it, not "about 0.04"
  assert.ok(aboutCost(gnomeCall.equip(5)) >= 69_900);
  assert.equal(aboutCost(gnomeCall.equip(5, { sim: { gas: 10.8e6, bytes: 449 } })), 70_000);
});

test("refusalSaid: a refusal in plain words, and what left the wallet as the chain says it, never from a hash alone", async () => {
  const fee = "CokBCgovdm0ubV9jYWxsEnsKKGcxOXNzcXZoazk4MzM5dHprMmdxeXR3Y2h5Y2NubjN0ZzNscGhsc3QSDTM2MDAwMDAwdWdub3QaDDE3ODAwMDB1Z25vdCIqZ25vLmxhbmQvci9ueW0tZ25vbWV0ZXN0MDAwL2dub2dvbGYvZ25vbWVzKgNCdXkyATQSEQiAjPspEgo0NDAwMHVnbm90Gn4KOgoTL3RtLlB1YktleVNlY3AyNTZrMRIjCiEDD0qD9Y6I2hLMx2phhFidsBDIOBXeLPFJBcGM1b0Lu1sSQPD3EfaGKh+1jD5cZ0uQOU/PmiG2YAgTujY9E2bzx7r4CfJYWDp6XZVJ6u5FKI+cUaCIAFnXzkT0ddTFzY4qOVM=";
  const real = globalThis.fetch;
  try {
    // the node holds the transaction: it was in a block and failed there, its fee kept
    globalThis.fetch = (() => Promise.resolve({ ok: true, json: () => Promise.resolve({ result: { tx: fee, tx_result: { ResponseBase: { Events: [] } } } }) } as Response));
    assert.equal(await refusalSaid(RPC, { message: "--= Error =--\nData: gnomes: the sale is closed", hash: "ab".repeat(32) }),
      "Paused for a moment: buying picks up where it stopped. Nothing was bought or changed, and the price stayed in your wallet; the network fee (0.044 GNOT) was paid.");
    // sold under the buyer: his Buy was in a block too, and paid its fee (the sheet's "taken" says this, not "nothing was sent")
    assert.equal(await refusalSaid(RPC, { message: "--= Error =--\nData: gnomes: this gnome is already sold", hash: "ab".repeat(32) }),
      "Someone bought this gnome a moment before you. Nothing was bought or changed, and the price stayed in your wallet; the network fee (0.044 GNOT) was paid.");
    // a hash the node never saw (refused at the wallet's or the node's check): nothing was sent
    globalThis.fetch = (() => Promise.resolve({ ok: true, json: () => Promise.resolve({ result: null }) } as Response));
    assert.equal(await refusalSaid(RPC, { message: "gnomes: the sale is closed", hash: "ab".repeat(32) }), "Paused for a moment: buying picks up where it stopped. Nothing was sent.");
    assert.equal(await refusalSaid(RPC, { message: "Adena is locked. Unlock it and try again." }), "Adena is locked. Unlock it and try again. Nothing was sent.");
  } finally {
    globalThis.fetch = real;
  }
});

test("the gnome sheet's \"taken\" says what left the wallet as the other refusals do (refusalSaid), never a fixed \"nothing was sent\"", () => {
  const src = fs.readFileSync(new URL("../components/gnomes/GnomeSheet.tsx", import.meta.url), "utf8");
  const taken = /async function taken\([^)]*\) \{[\s\S]*?\n  \}/.exec(src)?.[0] ?? "";
  assert.match(taken, /refusalSaid\(chain\.rpc, e\)/, "taken reads the cost from the node");
  assert.match(src, /void taken\(err\)/, "a Buy refused as sold passes its error (its hash)");
  assert.match(src, /taken\(\{ message: messageOf\(e\), hash \}\)/, "the block's refusal passes its hash");
  assert.doesNotMatch(src.slice(src.indexOf('case "taken":'), src.indexOf('case "unsure":')), /Nothing was sent/);
});
