// lib/adena.ts: the Adena wallet layer. Adena is faked by setting
// globalThis.window = { adena: <fake> }, which adena.ts's wallet() reads.
// Every fake call is logged (name and args), so a test can assert on what
// was asked of Adena, not only on the result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RULES } from "../lib/chain.ts";
import {
  type Adena,
  type SendError,
  hasAdena,
  connect,
  onOurNode,
  current,
  onWalletChange,
  boardWork,
  commitsOf,
  gasOf,
  roundGas,
  chainSplit,
  recordRound,
  registerName,
  claimRounds,
  gnokeyPlan,
  gnokeyPaste,
  gnokeyLate,
  gnokeyName,
  gnokeyClaim,
  gnokeyTip,
  claimGas,
  claimDeposit,
  nameBytes,
  nameGas,
  holedIn,
  readBack,
  depositBytes,
  sendTip,
  shortOf,
  costOf,
  publishHole,
  publishArgs,
  gnokeyCall,
  simTx,
  simResult,
  simGas,
  simAsk,
  claimAsk,
  saveCalls,
  saveSims,
  outOfGas,
  adenaName,
} from "../lib/adena.ts";
import type { HoleState, SimulateRound, Vec2 } from "../lib/types.ts";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// a well-formed gno.land address (g1 + 38 [0-9a-z]): the one real check
// connect()/current() run on Adena's answer
const ADDR = "g1" + "a".repeat(38);
const REALM = "gno.land/r/x/golf";
const RPC = "http://127.0.0.1:26657";
const CHAIN = "chain-a";

function setWindow(win: { adena?: Adena } | undefined) {
  (globalThis as unknown as { window?: { adena?: Adena } }).window = win;
}

type Res = { status: string; type?: string; code?: number; message?: string; data?: unknown };
type Call = { name: string; args: unknown[] };

/** A fake Adena. `script[Method]`, if given, replies for that method's call
 *  number i (0-based, thrown values reject); otherwise a plain success. Every
 *  call, scripted or not, is pushed to `calls`. */
function fakeAdena(script: {
  AddEstablish?: (i: number) => Res;
  GetAccount?: (i: number) => Res;
  GetNetwork?: (i: number) => Res;
  SwitchNetwork?: (i: number) => Res;
  AddNetwork?: (i: number) => Res;
  DoContract?: (i: number) => Res;
  hasGetNetwork?: boolean;
  hasOn?: boolean;
} = {}) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const call = (name: string, args: unknown[], fn: ((i: number) => Res) | undefined, fallback: Res): Promise<Res> => {
    calls.push({ name, args });
    const i = counts[name] || 0;
    counts[name] = i + 1;
    return Promise.resolve(fn ? fn(i) : fallback);
  };
  const raw = {
    AddEstablish: (name: string) => call("AddEstablish", [name], script.AddEstablish, { status: "success" }),
    GetAccount: () => call("GetAccount", [], script.GetAccount, { status: "success", data: { address: ADDR, chainId: CHAIN } }),
    SwitchNetwork: (chainId: string) => call("SwitchNetwork", [chainId], script.SwitchNetwork, { status: "success" }),
    AddNetwork: (n: { chainId: string; chainName: string; rpcUrl: string }) => call("AddNetwork", [n], script.AddNetwork, { status: "success" }),
    DoContract: (tx: { messages: unknown[]; gasFee: number; gasWanted: number; memo: string; networkInfo?: unknown }) =>
      call("DoContract", [tx], script.DoContract, { status: "success", data: { hash: "0xabc", height: 1 } }),
    ...(script.GetNetwork || script.hasGetNetwork ? { GetNetwork: () => call("GetNetwork", [], script.GetNetwork, { status: "success" }) } : {}),
    ...(script.hasOn
      ? { On: (event: "changedAccount" | "changedNetwork", fn: (...x: unknown[]) => void) => void calls.push({ name: "On", args: [event, fn] }) }
      : {}),
  };
  return { a: raw as unknown as Adena, calls };
}

test("adenaName: a chain as Adena lists it, by its network name; another network by its id", () => {
  assert.equal(adenaName("gnoland-1"), "Mainnet (gnoland-1)");
  assert.equal(adenaName("onyx-1"), "Onyx (onyx-1)");
  assert.equal(adenaName("dev"), "dev");
});

test("hasAdena: true only with a window.adena", () => {
  setWindow(undefined);
  assert.equal(hasAdena(), false);
  setWindow({});
  assert.equal(hasAdena(), false);
  setWindow({ adena: fakeAdena().a });
  assert.equal(hasAdena(), true);
});

test("current: null with no wallet, no account, or a throw; the account otherwise", async () => {
  setWindow(undefined);
  assert.equal(await current(), null);

  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "failure" }) }).a });
  assert.equal(await current(), null);

  setWindow({
    adena: fakeAdena({
      GetAccount: () => {
        throw new Error("boom");
      },
    }).a,
  });
  assert.equal(await current(), null);

  // a success with no address (or an empty one) is no account either
  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "success", data: { address: "", chainId: CHAIN } }) }).a });
  assert.equal(await current(), null);

  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "success", data: { address: ADDR, chainId: CHAIN } }) }).a });
  assert.deepEqual(await current(), { address: ADDR, chainId: CHAIN });
});

test("onWalletChange: a no-op unsub with no wallet or no On; otherwise dispatches to every subscriber until unsubscribed", () => {
  setWindow(undefined);
  assert.equal(typeof onWalletChange(() => {}), "function");
  onWalletChange(() => {})(); // does not throw

  setWindow({ adena: fakeAdena().a }); // no On on this one
  assert.equal(typeof onWalletChange(() => {}), "function");

  const { a, calls } = fakeAdena({ hasOn: true });
  setWindow({ adena: a });
  const seen1: unknown[] = [];
  const seen2: unknown[] = [];
  const un1 = onWalletChange((...x) => seen1.push(x));
  onWalletChange((...x) => seen2.push(x));
  // Adena is told of exactly the two events this page follows
  assert.deepEqual(
    calls.map((c) => c.name),
    ["On", "On"],
  );
  assert.deepEqual(
    calls.map((c) => c.args[0]),
    ["changedAccount", "changedNetwork"],
  );
  const dispatch = calls[0].args[1] as (...x: unknown[]) => void;
  dispatch("acct-1");
  assert.equal(seen1.length, 1);
  assert.equal(seen2.length, 1);
  un1();
  dispatch("acct-2");
  assert.equal(seen1.length, 1); // unsubscribed: not called again
  assert.equal(seen2.length, 2);
});

test("onOurNode: null with no wallet, no GetNetwork or no rpc; true/false by port (localhost normalised)", async () => {
  setWindow(undefined);
  assert.equal(await onOurNode(RPC), null);

  setWindow({ adena: fakeAdena().a }); // no GetNetwork
  assert.equal(await onOurNode(RPC), null);

  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }) }).a });
  assert.equal(await onOurNode(null), null);
  assert.equal(await onOurNode(RPC), true);

  // "localhost" and its default port both normalise the same as "127.0.0.1:26657"
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: "http://localhost:26657" } }) }).a });
  assert.equal(await onOurNode(RPC), true);

  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: "http://127.0.0.1:9999" } }) }).a });
  assert.equal(await onOurNode(RPC), false);

  // a URL port() cannot parse falls back to the raw string (never matches a real rpc)
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: "not a url" } }) }).a });
  assert.equal(await onOurNode(RPC), false);

  setWindow({
    adena: fakeAdena({
      hasGetNetwork: true,
      GetNetwork: () => {
        throw new Error("down");
      },
    }).a,
  });
  assert.equal(await onOurNode(RPC), null);
});

// ensureNetwork is not exported; recordRound always runs it first, so every
// SwitchNetwork/AddNetwork/GetNetwork path and message is reachable through it.
const roundArgs = (over: Record<string, unknown> = {}) => ({
  address: ADDR, realm: REALM, hole: "garden/7", shots: ["1,1"], chainId: CHAIN, rpc: RPC, ...over,
});

test("ensureNetwork: no chainId, no signature (Adena would sign on its own network)", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await assert.rejects(recordRound(roundArgs({ chainId: null })), /chain's id is not known/);
  assert.deepEqual(calls.map((c) => c.name), []);
});

test("ensureNetwork: already on the right network (with or without an rpc in the reply) never switches", async () => {
  for (const data of [{ chainId: CHAIN, rpcUrl: RPC }, { chainId: CHAIN }]) {
    const { a, calls } = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data }) });
    setWindow({ adena: a });
    await recordRound(roundArgs());
    assert.equal(calls.filter((c) => c.name === "GetNetwork").length, 1);
    assert.equal(calls.filter((c) => c.name === "SwitchNetwork").length, 0);
    assert.equal(calls.filter((c) => c.name === "AddNetwork").length, 0);
  }
});

test("ensureNetwork: GetNetwork throwing is treated as 'cannot say', not a match — proceeds to switch", async () => {
  const { a, calls } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: (i) => {
      if (i === 0) throw new Error("no network yet");
      return { status: "success", data: { chainId: CHAIN, rpcUrl: RPC } };
    },
    SwitchNetwork: () => ({ status: "success" }),
  });
  setWindow({ adena: a });
  await recordRound(roundArgs());
  assert.deepEqual(calls.map((c) => c.name), ["GetNetwork", "SwitchNetwork", "GetNetwork", "DoContract"]);
});

test("ensureNetwork: switch fails, AddNetwork answers NETWORK_ALREADY_EXISTS, the retried switch succeeds", async () => {
  const { a, calls } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: (i) => (i === 0 ? { status: "success", data: { chainId: "other", rpcUrl: RPC } } : { status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }),
    SwitchNetwork: (i) => (i === 0 ? { status: "failure" } : { status: "success" }),
    AddNetwork: () => ({ status: "failure", type: "NETWORK_ALREADY_EXISTS" }),
  });
  setWindow({ adena: a });
  await recordRound(roundArgs());
  assert.deepEqual(calls.map((c) => c.name), ["GetNetwork", "SwitchNetwork", "AddNetwork", "SwitchNetwork", "GetNetwork", "DoContract"]);
});

test("ensureNetwork: AddNetwork refused for another reason throws its own message", async () => {
  const { a } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: RPC } }),
    SwitchNetwork: () => ({ status: "failure" }),
    AddNetwork: () => ({ status: "failure", message: "disk full" }),
  });
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs()), /disk full/);
});

test("ensureNetwork: the retried switch still failing names the RPC to remove in Adena", async () => {
  const { a } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: RPC } }),
    SwitchNetwork: () => ({ status: "failure" }),
    AddNetwork: () => ({ status: "success" }),
  });
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs()), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, /already has a network on/);
    assert.match(e.message, new RegExp(RPC.replace(/[/.]/g, "\\$&")));
    assert.match(e.message, /chain-a/);
    return true;
  });
});

// Adena's own gnoland-1 and onyx-1 networks are on onbloc's RPCs (adena-wallet resources/chains/chains.json), not the page's
const ONBLOC = "https://rpc.onbloc.xyz:443";
// a page on a public chain (any node of it is ours); a loopback page RPC holds Adena to that very node
const PUBLIC = "https://rpc.gno.land:443";
/** Runs f as the local playground (scripts/try-local.sh) builds it. */
async function playground(f: () => Promise<void>) {
  process.env.NEXT_PUBLIC_PLAYGROUND = "1";
  try {
    await f();
  } finally {
    delete process.env.NEXT_PUBLIC_PLAYGROUND;
  }
}

test("ensureNetwork: this chain on another node (Adena's built-in mainnet) is taken as it is: no switch, no AddNetwork", async () => {
  const { a, calls } = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: ONBLOC } }) });
  setWindow({ adena: a });
  await recordRound(roundArgs({ rpc: PUBLIC }));
  assert.deepEqual(calls.map((c) => c.name), ["GetNetwork", "DoContract"]);
});

test("ensureNetwork: switched onto this chain on another node: signed there", async () => {
  const { a, calls } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: (i) => ({ status: "success", data: i === 0 ? { chainId: "other", rpcUrl: RPC } : { chainId: CHAIN, rpcUrl: ONBLOC } }),
  });
  setWindow({ adena: a });
  await recordRound(roundArgs({ rpc: PUBLIC }));
  assert.deepEqual(calls.map((c) => c.name), ["GetNetwork", "SwitchNetwork", "GetNetwork", "DoContract"]);
});

test("ensureNetwork: a switch Adena calls redundant (it is on this chain already) adds nothing", async () => {
  const { a, calls } = fakeAdena({ SwitchNetwork: () => ({ status: "failure", type: "REDUNDANT_CHANGE_REQUEST" }) });
  setWindow({ adena: a });
  await recordRound(roundArgs());
  assert.deepEqual(calls.map((c) => c.name), ["SwitchNetwork", "DoContract"]);
});

test("ensureNetwork: a switch the player refused says so, and adds no network", async () => {
  const { a, calls } = fakeAdena({
    hasGetNetwork: true,
    GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: RPC } }),
    SwitchNetwork: () => ({ status: "failure", type: "SWITCH_NETWORK_REJECTED", code: 4000 }),
  });
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs()), /Cancelled in Adena/);
  assert.deepEqual(calls.map((c) => c.name), ["GetNetwork", "SwitchNetwork"]);
});

test("ensureNetwork: still on another chain after the switch: says which", async () => {
  const { a } = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: RPC } }) });
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs()), /still on “other”/);
});

test("ensureNetwork: in the playground, switched but to the wrong RPC under the right chain id (Adena's own dev node)", async () => {
  await playground(async () => {
    const { a } = fakeAdena({
      hasGetNetwork: true,
      GetNetwork: (i) => (i === 0 ? { status: "success", data: { chainId: "other", rpcUrl: RPC } } : { status: "success", data: { chainId: CHAIN, rpcUrl: "http://elsewhere:9999" } }),
      SwitchNetwork: () => ({ status: "success" }),
    });
    setWindow({ adena: a });
    await assert.rejects(() => recordRound(roundArgs()), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.match(e.message, /Adena switched to/);
      assert.match(e.message, /http:\/\/elsewhere:9999/);
      return true;
    });
  });
});

test("onOurNode: with the chain id, any node of this chain is ours (the playground's excepted); another chain is not", async () => {
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: ONBLOC } }) }).a });
  assert.equal(await onOurNode(PUBLIC, CHAIN), true);
  assert.equal(await onOurNode(PUBLIC, "chain-b"), false);
  // a local node (gnodev on :36657, chain id "dev") is not Adena's built-in "dev" on :26657
  assert.equal(await onOurNode("http://127.0.0.1:36657", CHAIN), false);
  assert.equal(await onOurNode("http://localhost:26657", CHAIN), false);
  await playground(async () => assert.equal(await onOurNode(RPC, CHAIN), false));
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }) }).a });
  await playground(async () => assert.equal(await onOurNode(RPC, CHAIN), true));
});

test("send: the transaction is pinned to this chain on Adena's own RPC for it, as Adena reported it (Adena 1.24 signs on the network active when the popup shows)", async () => {
  const info = (calls: { name: string; args: unknown[] }[]) => (calls.find((c) => c.name === "DoContract")!.args[0] as { networkInfo?: unknown }).networkInfo;
  // on Adena's own node of this chain: pinned there, the RPC string untouched, so Adena does not move
  let f = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: ONBLOC + "/" } }) });
  setWindow({ adena: f.a });
  await recordRound(roundArgs({ rpc: PUBLIC }));
  assert.deepEqual(info(f.calls), { chainId: CHAIN, rpcUrl: ONBLOC + "/" });
  // switched there first: pinned on where it landed
  f = fakeAdena({ hasGetNetwork: true, GetNetwork: (i) => ({ status: "success", data: i === 0 ? { chainId: "other", rpcUrl: RPC } : { chainId: CHAIN, rpcUrl: ONBLOC } }) });
  setWindow({ adena: f.a });
  await sendTip({ from: ADDR, to: ADDR, gnot: 1, price: 0.001, chainId: CHAIN, rpc: PUBLIC });
  assert.deepEqual(info(f.calls), { chainId: CHAIN, rpcUrl: ONBLOC });
  // the playground: the page's own node, Adena's "dev" being another
  await playground(async () => {
    f = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: RPC + "/" } }) });
    setWindow({ adena: f.a });
    await recordRound(roundArgs());
    assert.deepEqual(info(f.calls), { chainId: CHAIN, rpcUrl: RPC });
  });
  // Adena gives no RPC: nothing to pin on without moving it
  f = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN } }) });
  setWindow({ adena: f.a });
  await recordRound(roundArgs());
  assert.equal(info(f.calls), undefined);
});

test("connect/onOurNode: with the page's chain id unknown, Adena's own chain id is not taken as ours: only the page's very node is", async () => {
  const { a } = fakeAdena({
    GetAccount: () => ({ status: "success", data: { address: ADDR, chainId: "other" } }),
    hasGetNetwork: true,
    GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: ONBLOC } }),
  });
  setWindow({ adena: a });
  assert.equal((await connect({ chainId: null, rpc: RPC })).rpcOk, false);
  // no RPC from Adena either: closed, not "cannot say"
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: "other" } }) }).a });
  assert.equal(await onOurNode(RPC, null), false);
  setWindow({ adena: fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: "other", rpcUrl: RPC } }) }).a });
  assert.equal(await onOurNode(RPC, null), true);
});

test("connect: not installed", async () => {
  setWindow(undefined);
  await assert.rejects(() => connect({ chainId: CHAIN, rpc: RPC }), /not installed/);
});

test("connect: AddEstablish refused (and ALREADY_CONNECTED is not a refusal)", async () => {
  setWindow({ adena: fakeAdena({ AddEstablish: () => ({ status: "failure", code: 4000 }) }).a });
  await assert.rejects(() => connect({ chainId: CHAIN, rpc: RPC }), /Cancelled in Adena/);

  const { a } = fakeAdena({ AddEstablish: () => ({ status: "failure", type: "ALREADY_CONNECTED" }) });
  setWindow({ adena: a });
  const r = await connect({ chainId: CHAIN, rpc: RPC });
  assert.equal(r.address, ADDR);
});

test("connect: GetAccount refused, or a success with no usable address", async () => {
  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "failure", message: "nope" }) }).a });
  await assert.rejects(() => connect({ chainId: CHAIN, rpc: RPC }), /nope/);

  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "success" }) }).a });
  await assert.rejects(() => connect({ chainId: CHAIN, rpc: RPC }), /did not share an account/);

  setWindow({ adena: fakeAdena({ GetAccount: () => ({ status: "success", data: { address: "not-an-address", chainId: CHAIN } }) }).a });
  await assert.rejects(() => connect({ chainId: CHAIN, rpc: RPC }), /did not share an account/);
});

test("connect: already on the requested chain skips ensureNetwork entirely", async () => {
  const { a, calls } = fakeAdena({ GetAccount: () => ({ status: "success", data: { address: ADDR, chainId: CHAIN } }) });
  setWindow({ adena: a });
  const r = await connect({ chainId: CHAIN, rpc: RPC });
  assert.deepEqual(r, { address: ADDR, chainId: CHAIN, rpcOk: null }); // no GetNetwork on this fake: rpcOk unknown
  assert.deepEqual(calls.map((c) => c.name), ["AddEstablish", "GetAccount"]);
});

test("connect: a different chain runs ensureNetwork and reports the switched-to id, plus rpcOk", async () => {
  const { a, calls } = fakeAdena({
    GetAccount: () => ({ status: "success", data: { address: ADDR, chainId: "other" } }),
    hasGetNetwork: true,
    GetNetwork: (i) => (i === 0 ? { status: "success", data: { chainId: "other", rpcUrl: RPC } } : { status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }),
    SwitchNetwork: () => ({ status: "success" }),
  });
  setWindow({ adena: a });
  const r = await connect({ chainId: CHAIN, rpc: RPC });
  assert.equal(r.chainId, CHAIN);
  assert.equal(r.rpcOk, true);
  assert.ok(calls.some((c) => c.name === "SwitchNetwork"));
});

test("commitsOf: a light round fits in one commit", () => {
  assert.deepEqual(commitsOf({ pts: [10, 10, 10], walls: 0, pieces: 0 }), [[0, 3]]);
});

test("commitsOf: the pulses' set-up counts on every shot, as the realm's newWork", () => {
  const pts = Array(12).fill(10);
  assert.equal(commitsOf({ pts }).length, 1);
  assert.ok(commitsOf({ pts, setup: 120e6 }).length > 1);
});

test("boardWork: the realm's count when HoleState says it (every pulse), else the pulses seen; the forecast's zones on top", () => {
  const wall = { a: [0, 0], b: [1, 0] }, poly = { kind: "hazard", min: [0, 0], max: [1, 1], poly: [[0, 0], [1, 0], [1, 1]] };
  const s = { walls: [wall, wall], posts: [{}], zones: [poly] } as unknown as HoleState;
  const seen = { walls: 1, posts: 2, pieces: 3 }, rain = [poly] as unknown as HoleState["zones"];
  assert.deepEqual(boardWork(null, seen), { walls: 0, pieces: 0, setup: 0 });
  assert.deepEqual(boardWork(s, seen, rain), { walls: 3, pieces: 2 + 1 + 4 + 3 + 4, setup: RULES.work.pulseWall + 2 * RULES.work.pulsePost });
  assert.deepEqual(boardWork({ ...s, work: { walls: 9, pieces: 20, setup: 5e6 } }, seen, rain), { walls: 9, pieces: 24, setup: 5e6 });
});

test("commitsOf: no commit the chain's own sums (golf.gno add, next) would refuse", () => {
  const work = (c: { walls: number; pieces: number; pts: number[] }, i: number) => RULES.work.shot + c.walls * RULES.work.wall + c.pts[i] * (RULES.work.point + c.pieces * RULES.work.piece);
  const refused = (c: { walls: number; pieces: number; pts: number[] }, [a, b]: [number, number]) => {
    let spent = 0, most = 0;
    for (let i = a; i < b; i++) {
      if (i > a && spent + most > RULES.work.budget) return true;
      const w = work(c, i);
      spent += w;
      most = Math.max(most, w);
    }
    return b - a > RULES.maxShots;
  };
  const heavy = { walls: 100, pieces: 100, pts: Array<number>(12).fill(190) }; // 5.4e8 a shot: two a commit
  assert.deepEqual(commitsOf(heavy), [[0, 2], [2, 4], [4, 6], [6, 8], [8, 10], [10, 12]]);
  const mixed = { walls: 100, pieces: 100, pts: [10, 10, 10, 512, 512, 512, 512] };
  assert.ok(!commitsOf(mixed).some((part) => refused(mixed, part)));
});

test("commitsOf: no shots is no commits", () => {
  assert.deepEqual(commitsOf({}), []);
});

test("commitsOf: a `start` picks up mid-round", () => {
  assert.deepEqual(commitsOf({ pts: [10, 10, 10, 10, 10] }, 5, 3), [[3, 5]]);
});

test("commitsOf: 12 shots is the most one commit holds, however light", () => {
  // work per shot here (pts: 1) is ~11.2M, far under the 1.4e9 budget: only
  // RULES.maxShots forces the cut
  const c = { pts: Array.from({ length: 13 }, () => 1) };
  assert.deepEqual(commitsOf(c), [[0, 12], [12, 13]]);
});

test("commitsOf: the work budget cuts sooner than maxShots for heavy (unknown-length) strokes", () => {
  // pts omitted: each stroke counts as RULES.maxPath (512), the heaviest a
  // stroke can be: 10M + 512*1.2M = 624.4M per shot, so a third shot always
  // pushes spent+most past the 1.4e9 budget
  assert.deepEqual(commitsOf({}, 5), [[0, 2], [2, 4], [4, 5]]);
});

test("gasOf: PER_CALL alone for an empty range; the forecast and the shots add on top, capped at MAX_GAS", () => {
  assert.equal(gasOf({}), 30_000_000);
  // without the realm's own figure, the forecast's most (adena.ts FORECAST: rain 200M, a storm 210M)
  assert.equal(gasOf({ kind: "rain", pts: [100] }, 0, 1), 30_000_000 + 200_000_000 + 10_000_000 + 100 * 1_200_000 + 40_000_000); // (the last commit: its finish too)
  assert.equal(gasOf({ kind: "storm", pts: [100] }, 0, 1), 30_000_000 + 210_000_000 + 10_000_000 + 100 * 1_200_000 + 40_000_000);
  // with it (Weather() "gas"), that figure, whatever the kind
  assert.equal(gasOf({ kind: "storm", fixed: 15_728_000, pts: [100] }, 0, 1), 30_000_000 + 15_728_000 + 10_000_000 + 100 * 1_200_000 + 40_000_000);
  assert.equal(gasOf({ walls: 1000, pieces: 1000, pts: [2000] }, 0, 1), 1_900_000_000);
});

test("gasOf: a shot is counted by its path or by its physics' work (Shot.Work), the larger, as the realm does", () => {
  const path = 10_000_000 + 100 * 1_200_000;
  assert.equal(gasOf({ pts: [100], works: [50_000] }, 0, 1), 30_000_000 + path + 40_000_000); // the path's is larger (and the finish)
  assert.equal(gasOf({ pts: [100], works: [637_500] }, 0, 1), 30_000_000 + 10_000_000 + 637_500 * RULES.work.unit + 40_000_000); // the work's
});

test("roundGas: a round in several commits pays each commit's call and fixed gas, past one commit's cap", () => {
  const c = { fixed: 100_000_000 }; // pts unknown: each stroke the heaviest, so two per commit
  assert.equal(roundGas(c, 1), gasOf(c, 0, 1));
  assert.deepEqual(commitsOf(c, 5), [[0, 2], [2, 4], [4, 5]]);
  assert.equal(roundGas(c, 5), gasOf(c, 0, 2) + gasOf(c, 2, 4) + gasOf(c, 4, 5));
  assert.ok(roundGas(c, 5) > gasOf(c, 0, 5)); // one sum over the round counts the call once, and is capped
  assert.equal(roundGas(c, 0), 0);
});

const simRes = (rest: Vec2, strokes: number, period: number, holed = false): SimulateRound => ({
  version: 1, path: [rest], air: "", cause: "", rest, holed, bounces: 0, strokes, period,
});

function fakeChain(script: {
  simulateRound?: (i: number, shots: readonly string[]) => SimulateRound;
  simulateCommit?: (i: number, shots: readonly string[], from: number, ball: Vec2) => SimulateRound;
}) {
  const calls: Call[] = [];
  let rI = 0, cI = 0;
  return {
    calls,
    simulateRound: (hole: string, shots: readonly string[], period: number | null | undefined, ms?: number): Promise<SimulateRound> => {
      calls.push({ name: "simulateRound", args: [hole, shots, period, ms] });
      if (!script.simulateRound) return Promise.reject(new Error("simulateRound not stubbed"));
      return Promise.resolve(script.simulateRound(rI++, shots));
    },
    simulateCommit: (hole: string, ball: Vec2, stroke: number, shots: readonly string[], period: number, ms?: number): Promise<SimulateRound> => {
      calls.push({ name: "simulateCommit", args: [hole, ball, stroke, shots, period, ms] });
      if (!script.simulateCommit) return Promise.reject(new Error("simulateCommit not stubbed"));
      return Promise.resolve(script.simulateCommit(cI++, shots, stroke, ball));
    },
  };
}

test("chainSplit: a chain refusal ('commit the first N') retries smaller, then continues by SimulateCommit", async () => {
  const chain = fakeChain({
    simulateRound: (i, shots) => {
      if (i === 0) throw new Error("golf: commit the first 2 shots only");
      return simRes([1, 1], shots.length, 7);
    },
    simulateCommit: (_i, shots, from) => simRes([2, 2], from + shots.length, 7, true),
  });
  const parts = await chainSplit(chain, { id: "garden/7", shots: ["1,1", "2,2", "3,3"], pts: [10, 10, 10] }, 7);
  assert.deepEqual(parts, [[0, 2], [2, 3]]);
  assert.deepEqual(chain.calls.map((c) => c.name), ["simulateRound", "simulateRound", "simulateCommit"]);
  // the tee read goes in s.period (here: unset), the continuing SimulateCommit
  // in chainSplit's own `period` argument
  assert.equal(chain.calls[0].args[2], undefined);
  assert.equal(chain.calls[2].args[4], 7);
});

test("chainSplit: a refusal naming fewer than one shot cannot be honoured", async () => {
  const chain = fakeChain({
    simulateRound: () => {
      throw new Error("golf: commit the first 0");
    },
  });
  await assert.rejects(
    () => chainSplit(chain, { id: "beach/2", shots: ["1,1", "2,2", "3,3"], pts: [10, 10, 10] }, 1),
    /Even one shot of this round is more than one transaction can replay/,
  );
});

test("chainSplit: a round the chain holes before its last shot, or not at all, is refused before anything is sent", async () => {
  const shots = ["1,1", "2,2", "3,3"], s = { id: "garden/7", shots, pts: [10, 10, 10] };
  // part 1 of 2 holes on the chain: part 2 would start a new round from the tee
  const cut = fakeChain({ simulateRound: (i) => { if (i === 0) throw new Error("golf: commit the first 2"); return simRes([5, 5], 2, 7, true); } });
  await assert.rejects(chainSplit(cut, s, 7), /replay ended differently \(2 strokes, holed\)/);
  assert.deepEqual(cut.calls.map((c) => c.name), ["simulateRound", "simulateRound"], "no SimulateCommit after a part that holes");
  // one commit holed before its last shot, and one that never holes
  await assert.rejects(chainSplit(fakeChain({ simulateRound: () => simRes([5, 5], 2, 7, true) }), s, 7), /\(2 strokes, holed\)/);
  await assert.rejects(chainSplit(fakeChain({ simulateRound: () => simRes([5, 5], 3, 7) }), s, 7), /\(3 strokes, not holed\)/);
  // holed on its last shot: one commit
  assert.deepEqual(await chainSplit(fakeChain({ simulateRound: () => simRes([5, 5], 3, 7, true) }), s, 7), [[0, 3]]);
});

test("chainSplit: any other refusal is not retried", async () => {
  const chain = fakeChain({
    simulateRound: () => {
      throw new Error("RPC down");
    },
  });
  await assert.rejects(() => chainSplit(chain, { id: "beach/2", shots: ["1,1"], pts: [10] }, 1), /RPC down$/);
});

test("recordRound: not installed", async () => {
  setWindow(undefined);
  await assert.rejects(() => recordRound(roundArgs()), /not installed/);
});

test("recordRound: PlayRound alone for a fresh, period-less, assisted round (a holed round is not kept: nothing to Reset)", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ shots: ["1,1", "2,2"] }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { func: string; args: string[] } }[]; gasFee: number; gasWanted: number; networkInfo?: unknown };
  assert.deepEqual(
    tx.messages.map((m) => m.value.func),
    ["PlayRound"],
  );
  assert.deepEqual(tx.messages[0].value.args, ["garden/7", "1,1;2,2"]);
  assert.equal(tx.networkInfo, undefined); // Adena signs on its own node of this chain (ensureNetwork put it there)
  assert.equal(tx.gasWanted, 1_900_000_000); // no gas given: MAX_GAS
  assert.equal(tx.gasFee, Math.ceil(1_900_000_000 * 0.001));
});

test("publishHole: one PublishMine of slug, data and note as given (no shell: the note untouched), its deposit capped at the bill's", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  const note = "Let's go; $(x)";
  await publishHole({ address: ADDR, realm: REALM, slug: "mole-run", hex: "00ff", note, gas: 50_000_000, deposit: 600_000, price: 0.001, chainId: CHAIN, rpc: RPC });
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { pkg_path: string; func: string; args: string[]; max_deposit?: string; caller: string } }[]; gasWanted: number };
  assert.deepEqual(tx.messages.map((m) => [m.value.pkg_path, m.value.func, m.value.args, m.value.max_deposit, m.value.caller]), [[REALM, "PublishMine", ["mole-run", "00ff", note], "600000ugnot", ADDR]]);
  assert.equal(tx.gasWanted, 50_000_000);
  for (const bad of [{ slug: "A b" }, { hex: "0g" }, { realm: "gno.land/r/x;y" }, { deposit: -1 }]) {
    await assert.rejects(() => publishHole({ address: ADDR, realm: REALM, slug: "mole-run", hex: "00ff", note, gas: 50_000_000, deposit: 600_000, price: 0.001, chainId: CHAIN, rpc: RPC, ...bad }), /not publish/, JSON.stringify(bad));
  }
});

test("publishArgs: PublishMine's slug, data, realm and deposit as the chain takes them; what both the Adena and the gnokey publish check", () => {
  const ok = { realm: REALM, slug: "mole-run", hex: "00ff", deposit: 600_000 };
  assert.equal(publishArgs(ok), true);
  for (const bad of [{ slug: "A b" }, { slug: "" }, { hex: "0g" }, { hex: "0" }, { hex: "" }, { realm: "gno.land/r/x;y" }, { deposit: -1 }, { deposit: 1.5 }]) assert.equal(publishArgs({ ...ok, ...bad }), false, JSON.stringify(bad));
});

test("gnokeyCall: a storage deposit capped when one is given, none otherwise", () => {
  assert.match(gnokeyCall(REALM, "F", ["a"], 1000, 0.001, "ON", 0, 600_000), / -gas-wanted 1000 -max-deposit 600000ugnot ON$/);
  assert.doesNotMatch(gnokeyCall(REALM, "F", ["a"], 1000, 0.001, "ON"), /max-deposit/);
});

test("recordRound: a name taken in the same signature, Register first and Claim last, their gas added", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ shots: ["1,1"], gas: 100_000_000, named: { registrar: "gno.land/r/sys/namereg/v0", name: "nym-golfer482", bests: 3 } }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { pkg_path: string; func: string; args: string[] } }[]; gasWanted: number };
  assert.deepEqual(tx.messages.map((m) => [m.value.pkg_path, m.value.func]), [["gno.land/r/sys/namereg/v0", "Register"], [REALM, "PlayRound"], [REALM, "Claim"]]);
  assert.deepEqual(tx.messages[0].value.args, ["nym-golfer482"]);
  assert.equal(tx.gasWanted, 100_000_000 + 70_000_000 + 230_000_000, "Register's, and Claim's for 3 bests");
  assert.equal((tx.messages[2].value as { max_deposit?: string }).max_deposit, `${claimDeposit(3)}ugnot`, "the Claim's deposit capped");
});

test("recordRound: reset abandons a round left under way, Reset then PlayRound in one transaction", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ reset: true }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { func: string; args: string[] } }[] };
  assert.deepEqual(tx.messages.map((m) => [m.value.func, m.value.args]), [["Reset", ["garden/7"]], ["PlayRound", ["garden/7", "1,1"]]]);
});

test("recordRound: a period sends PlayRoundAt", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ period: 5 }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { func: string; args: string[] } }[] };
  assert.deepEqual(tx.messages[0].value, { caller: ADDR, send: "", pkg_path: REALM, func: "PlayRoundAt", args: ["garden/7", "1,1", "5"] });
});

test("recordRound: mode=pro sends PlayRoundPro; networkInfo is pinned in the playground alone", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ mode: "pro", period: 3 }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { func: string; args: string[] } }[]; networkInfo?: { chainId: string; rpcUrl: string } };
  assert.deepEqual(tx.messages[0].value.args, ["garden/7", "1,1", "3"]);
  assert.equal(tx.messages[0].value.func, "PlayRoundPro");
  assert.equal(tx.networkInfo, undefined);

  await playground(async () => {
    const { a, calls } = fakeAdena();
    setWindow({ adena: a });
    await recordRound(roundArgs({ mode: "pro", period: 3 }));
    const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { networkInfo?: unknown };
    assert.deepEqual(tx.networkInfo, { chainId: CHAIN, rpcUrl: RPC });
  });
});

test("recordRound: a pro round without a period cannot be saved, and nothing is sent", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs({ mode: "pro", period: null })), /no weather period/);
  assert.equal(calls.some((c) => c.name === "DoContract"), false);
});

test("recordRound: gas is capped at MAX_GAS, and the fee follows it", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ gas: 5_000_000_000 }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { gasWanted: number; gasFee: number };
  assert.equal(tx.gasWanted, 1_900_000_000);
  assert.equal(tx.gasFee, Math.ceil(1_900_000_000 * 0.001));
});

test("recordRound: an ordinary gas figure and price set the fee (gas * price, rounded up)", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await recordRound(roundArgs({ gas: 1000, price: 0.001 }));
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { gasWanted: number; gasFee: number };
  assert.equal(tx.gasWanted, 1000);
  assert.equal(tx.gasFee, 1); // ceil(1000 * 0.001), no margin: the chain keeps the whole fee
});

test("recordRound: cancelled in Adena is flagged; a refused (chain) error is not", async () => {
  const cancelled = fakeAdena({ DoContract: () => ({ status: "failure", code: 4000 }) });
  setWindow({ adena: cancelled.a });
  await assert.rejects(() => recordRound(roundArgs()), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, /Cancelled in Adena — nothing was sent\./);
    assert.equal((e as SendError).cancelled, true);
    return true;
  });

  const refused = fakeAdena({ DoContract: () => ({ status: "failure", data: { error: { message: "golf: hole not found" } } }) });
  setWindow({ adena: refused.a });
  await assert.rejects(() => recordRound(roundArgs()), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, /golf: hole not found/);
    assert.equal((e as SendError).cancelled, false);
    assert.equal((e as SendError).maybe, false, "the chain's refusal: nothing was kept");
    return true;
  });
});

test("recordRound: an Adena failure that does not say nothing went may have landed, with its hash when Adena gives one", async () => {
  const cases: { res: Res; maybe: boolean; hash?: string }[] = [
    { res: { status: "failure", code: 4001, type: "TRANSACTION_FAILED", message: "Adena could not execute the transaction", data: { hash: "aGFzaA==" } }, maybe: true, hash: "aGFzaA==" },
    { res: { status: "failure", message: "timeout" }, maybe: true },
    { res: { status: "failure", code: 4000 }, maybe: false },
    { res: { status: "failure", code: 2000 }, maybe: false },
    { res: { status: "failure", code: 1001 }, maybe: false },
    { res: { status: "failure", code: 1000 }, maybe: false },
    { res: { status: "failure", data: { log: "panic: golf: bad hole", hash: "aGFzaA==" } }, maybe: false, hash: "aGFzaA==" },
  ];
  for (const { res, maybe, hash } of cases) {
    const { a } = fakeAdena({ DoContract: () => res });
    setWindow({ adena: a });
    await assert.rejects(() => recordRound(roundArgs()), (e: unknown) => {
      assert.equal((e as SendError).maybe, maybe, JSON.stringify(res));
      assert.equal((e as SendError).hash, hash, JSON.stringify(res));
      return true;
    });
  }
});

// why() is not exported; every one of its branches is reachable through a
// failed DoContract (recordRound is used as the vehicle here).
test("why(): every status code and refusal shape reads out in words", async () => {
  const cases: { res: Res; expect: RegExp }[] = [
    { res: { status: "failure", code: 2000 }, expect: /Adena is locked\. Unlock it and try again\./ },
    { res: { status: "failure", code: 1001 }, expect: /already open/ },
    { res: { status: "failure", code: 1000 }, expect: /not connected to this page yet/ },
    { res: { status: "failure", data: { error: "golf: too far" } }, expect: /golf: too far$/ },
    { res: { status: "failure", data: { log: "panic: golf: bad hole" } }, expect: /panic: golf: bad hole$/ },
    { res: { status: "failure", message: "custom message" }, expect: /custom message$/ },
    { res: { status: "failure" }, expect: /The transaction was not sent\.$/ },
  ];
  for (const { res, expect } of cases) {
    const { a } = fakeAdena({ DoContract: () => res });
    setWindow({ adena: a });
    await assert.rejects(() => recordRound(roundArgs()), expect, JSON.stringify(res));
  }
});

test("why(): an error of null falls back to the chain's log, not a TypeError", async () => {
  // typeof null is "object": why() must not read .message on it
  const { a } = fakeAdena({ DoContract: () => ({ status: "failure", data: { error: null, log: "chain boom" } }) });
  setWindow({ adena: a });
  await assert.rejects(() => recordRound(roundArgs()), (e: Error) => e.message === "chain boom");
});

test("registerName: Register then Claim in one transaction, gas = Register's + Claim's for the bests it seats", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await registerName({ address: ADDR, registrar: "gno.land/r/sys/namereg/v0", realm: REALM, name: "nym", rpc: RPC, chainId: CHAIN });
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { pkg_path: string; func: string; args: string[] } }[]; gasWanted: number };
  assert.deepEqual(
    tx.messages.map((m) => [m.value.pkg_path, m.value.func, m.value.args]),
    [["gno.land/r/sys/namereg/v0", "Register", ["nym"]], [REALM, "Claim", []]],
  );
  assert.equal(tx.gasWanted, 1_900_000_000, "the bests not known: a whole course's, at most what Adena simulates");
  calls.length = 0;
  await registerName({ address: ADDR, registrar: "gno.land/r/sys/namereg/v0", realm: REALM, name: "nym", used: 131_637_460, bests: 1, rpc: RPC, chainId: CHAIN });
  assert.equal((calls.find((c) => c.name === "DoContract")!.args[0] as { gasWanted: number }).gasWanted, 155_000_000, "simulated: simAsk of the two calls'");
  await registerName({ address: ADDR, registrar: "gno.land/r/sys/namereg/v0", realm: REALM, name: "nym", bests: 1, rpc: RPC, chainId: CHAIN });
  assert.equal((calls.filter((c) => c.name === "DoContract")[1].args[0] as { gasWanted: number }).gasWanted, 70_000_000 + 210_000_000);
});

test("registerName: refused names the default failure", async () => {
  const { a } = fakeAdena({ DoContract: () => ({ status: "failure" }) });
  setWindow({ adena: a });
  await assert.rejects(
    () => registerName({ address: ADDR, registrar: "gno.land/r/sys/namereg/v0", realm: REALM, name: "nym", rpc: RPC, chainId: CHAIN }),
    /The name was not registered\./,
  );
});

test("claimRounds: Claim alone, gas = claimGas, and runs ensureNetwork like any other call()", async () => {
  const { a, calls } = fakeAdena({ hasGetNetwork: true, GetNetwork: () => ({ status: "success", data: { chainId: CHAIN, rpcUrl: RPC } }) });
  setWindow({ adena: a });
  await claimRounds({ address: ADDR, realm: REALM, bests: 10, rpc: RPC, chainId: CHAIN });
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { pkg_path: string; func: string; args: string[] } }[]; gasWanted: number };
  assert.deepEqual(tx.messages.map((m) => [m.value.pkg_path, m.value.func, m.value.args]), [[REALM, "Claim", []]]);
  assert.equal(tx.gasWanted, 300_000_000);
  assert.ok(calls.some((c) => c.name === "GetNetwork"));
});

test("claimRounds: refused names its own default failure, and cancellation is flagged", async () => {
  const { a } = fakeAdena({ DoContract: () => ({ status: "failure" }) });
  setWindow({ adena: a });
  await assert.rejects(() => claimRounds({ address: ADDR, realm: REALM, rpc: RPC, chainId: CHAIN }), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, /Your rounds were not ranked\./);
    assert.equal((e as SendError).cancelled, false);
    return true;
  });

  const cancelled = fakeAdena({ DoContract: () => ({ status: "failure", code: 4000 }) });
  setWindow({ adena: cancelled.a });
  await assert.rejects(() => claimRounds({ address: ADDR, realm: REALM, rpc: RPC, chainId: CHAIN }), (e: unknown) => {
    assert.equal((e as SendError).cancelled, true);
    return true;
  });
});

test("gnokeyPlan: an empty, period-less-pro, or badly-shaped round is nothing to run", () => {
  assert.deepEqual(gnokeyPlan({ id: "garden/7", shots: [] }, { realm: REALM, rpc: RPC, chainId: CHAIN }), []);
  assert.deepEqual(gnokeyPlan({ id: "beach/2", shots: ["1,1"], period: null, roundMode: "pro" }, { realm: REALM, rpc: RPC, chainId: CHAIN }), []);
  assert.deepEqual(gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: 1.5 }, { realm: REALM, rpc: RPC, chainId: CHAIN }), []);
  assert.deepEqual(gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: Number.MAX_SAFE_INTEGER + 1 }, { realm: REALM, rpc: RPC, chainId: CHAIN }), []);
  assert.deepEqual(gnokeyPlan({ id: "bad id!", shots: ["1,1"], period: 1 }, { realm: REALM, rpc: RPC, chainId: CHAIN }), []);
});

test("gnokeyPlan: one commit is one plain call, PlayRoundAt with its shots quoted, after a Reset (a round left unfinished would go on otherwise)", () => {
  const plan = gnokeyPlan(
    { id: "garden/7", name: "My Round", shots: ["1,1", "2,2"], period: 5, roundMode: "assisted", pts: [10, 10], walls: 0, pieces: 0, official: true },
    { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC },
  );
  // gasOf: 30M PER_CALL + 2*22M shots + 40M its finish = 114M, official: no DECODE_MAX
  assert.deepEqual(plan, [
    `gnokey maketx call -pkgpath ${REALM} -func Reset -args garden/7 -gas-fee 26000ugnot -gas-wanted 26000000 -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`,
    `gnokey maketx call -pkgpath ${REALM} -func PlayRoundAt -args garden/7 -args '1,1;2,2' -args 5 -gas-fee 114000ugnot -gas-wanted 114000000 -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`,
  ]);
});

test("gnokeyPlan: several commits start with a Reset of their own, so a paste run again starts afresh", () => {
  const plan = gnokeyPlan(
    { id: "garden/7", shots: ["1,1", "2,2", "3,3"], period: 5, roundMode: "assisted" }, // pts omitted: heaviest possible, forces a 2-way split
    { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC },
  );
  assert.equal(plan.length, 3);
  assert.match(plan[0], /-func Reset -args garden\/7 -gas-fee 26000ugnot -gas-wanted 26000000 /);
  assert.match(plan[1], /-func PlayRoundAt -args garden\/7 -args '1,1;2,2' -args 5 .*-gas-wanted 1278800000 /);
  assert.match(plan[2], /-func PlayRoundAt -args garden\/7 -args '3,3' -args 5 .*-gas-wanted 654400000 /);
});

test("gnokeyPlan: always a Reset first, whatever the page read of the chain: a round started after it (another tab) would go on otherwise", () => {
  const s = { id: "garden/7", shots: ["1,1"], period: 5, roundMode: "assisted" as const, pts: [10], official: true };
  const plan = gnokeyPlan(s, { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC, ...({ reset: false } as object) });
  assert.deepEqual(plan.map((c) => (c.match(/-func (\w+)/) || [])[1]), ["Reset", "PlayRoundAt"]);
});

test("gnokeyPlan: an explicit `parts` overrides the natural commitsOf split", () => {
  const plan = gnokeyPlan(
    { id: "garden/7", shots: ["1,1", "2,2", "3,3"], period: 5, pts: [10, 10, 10] }, // would naturally be one commit
    { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC, parts: [[0, 1], [1, 3]] },
  );
  assert.deepEqual(plan.map((c) => (c.match(/-func (\w+)(?: -args (\S+))*/) || [])[0]), ["-func Reset -args garden/7", "-func PlayRoundAt -args garden/7 -args '1,1' -args 5", "-func PlayRoundAt -args garden/7 -args '2,2;3,3' -args 5"]);
});

test("gnokeyPlan: mode=pro with a period plays PlayRoundPro; period=null and mode=assisted plays PlayRound with no extra arg", () => {
  const pro = gnokeyPlan({ id: "beach/2", shots: ["1,1"], period: 9, roundMode: "pro", pts: [10] }, { realm: REALM, chainId: CHAIN, rpc: RPC });
  assert.match(pro[1], /-func PlayRoundPro -args beach\/2 -args '1,1' -args 9 -gas-fee/);

  const noPeriod = gnokeyPlan({ id: "beach/2", shots: ["1,1"], period: null, roundMode: "assisted", pts: [10] }, { realm: REALM, chainId: CHAIN, rpc: RPC });
  assert.match(noPeriod[1], /-func PlayRound -args beach\/2 -args '1,1' -gas-fee/);
});

test("gnokeyPlan: a community hole (official: false) asks DECODE_MAX more gas than the same round official", () => {
  const s = { id: "garden/7", shots: ["1,1", "2,2"], period: 5, pts: [10, 10] };
  const off = gnokeyPlan({ ...s, official: true }, { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC });
  const comm = gnokeyPlan({ ...s, official: false }, { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC });
  const gasOfCmd = (c: string) => Number(/-gas-wanted (\d+)/.exec(c)![1]);
  assert.equal(gasOfCmd(comm[1]) - gasOfCmd(off[1]), 115_000_000);
  // the realm's own figure said (Weather() "gas"): it holds the decoding already
  const said = gnokeyPlan({ ...s, official: false, fixed: 40_000_000 }, { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC });
  assert.equal(gasOfCmd(said[1]) - gasOfCmd(off[1]), 40_000_000);
});

test("gnokeyPlan: an invalid chain id or rpc falls back to a placeholder in the command", () => {
  const plan = gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: 1, pts: [10] }, { realm: REALM, chainId: "bad id!", rpc: "not-a-url" });
  assert.match(plan[0], /-chainid <chain-id> -remote <rpc-url>/);
});

test("gnokeyPlan: nothing a shell would read otherwise goes in (a shot, the realm)", () => {
  assert.deepEqual(gnokeyPlan({ id: "garden/7", shots: ["1,1'; rm -rf ~"], period: 1, pts: [10] }, { realm: REALM, chainId: CHAIN, rpc: RPC }), []);
  assert.deepEqual(gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: 1, pts: [10] }, { realm: "gno.land/r/x; ls", chainId: CHAIN, rpc: RPC }), []);
});

// gnokeyPaste run for real, in bash and zsh, with a fake gnokey (and sleep) on
// the PATH: a first try per call refused for a stale sequence, as a node does
// for a transaction signed before the one before landed, then taken
function runPaste(shell: string, gnokey: string, calls = 2, first = "") {
  const dir = mkdtempSync(join(tmpdir(), "paste-"));
  try {
    writeFileSync(join(dir, "gnokey"), `#!/bin/sh\necho "$*" >>"${dir}/log"\n${gnokey}\n`);
    writeFileSync(join(dir, "sleep"), "#!/bin/sh\n");
    chmodSync(join(dir, "gnokey"), 0o755), chmodSync(join(dir, "sleep"), 0o755);
    const plan = gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: 5, pts: [10] }, { realm: REALM, chainId: CHAIN, rpc: RPC }).slice(0, calls);
    let status = 0;
    try {
      execFileSync(shell, ["-c", gnokeyPaste(plan, "'my key'", first)], { env: { PATH: `${dir}:/usr/bin:/bin` }, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      status = (e as { status: number }).status;
    }
    return { status, log: readFileSync(join(dir, "log"), "utf8").trim().split("\n") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test("gnokeyPaste: the key name goes in as typed, a $ in it no replacement pattern", () => {
  const plan = gnokeyPlan({ id: "garden/7", shots: ["1,1"], period: 5, pts: [10] }, { realm: REALM, chainId: CHAIN, rpc: RPC });
  for (const key of ["'my$`key'", "'a$$b'", "'a$&b'"]) assert.ok(gnokeyPaste(plan, key).includes(key), key);
});

for (const shell of ["bash", "zsh"].filter((sh) => existsSync(`/bin/${sh}`))) {
  test(`gnokeyPaste (${shell}): a stale sequence is sent again a block later; any other failure stops the paste`, () => {
    // each call refused once ("signature verification failed"), then taken
    const stale = runPaste(shell, `n=$(grep -c . "$(dirname "$0")/log"); if [ $((n % 2)) = 1 ]; then echo "signature verification failed" >&2; exit 1; fi; echo "OK!"; echo "TX HASH: x"`);
    assert.equal(stale.status, 0);
    assert.equal(stale.log.length, 4);
    assert.match(stale.log[0], /-func Reset .* my key$/);
    assert.match(stale.log[3], /-func PlayRoundAt /);
    // a chain refusal: not sent again, and nothing after it
    const panic = runPaste(shell, `echo "panic: golf: no such hole" >&2; exit 1`);
    assert.notEqual(panic.status, 0);
    assert.equal(panic.log.length, 1);
    // a sequence still stale after three tries: the paste stops
    const stuck = runPaste(shell, `echo "signature verification failed" >&2; exit 1`);
    assert.notEqual(stuck.status, 0);
    assert.equal(stuck.log.length, 3);
  });

  test(`gnokeyLate (${shell}): a round whose weather is over stops the paste before anything is sent, its Reset neither`, () => {
    // the round is in period 5: the chain takes it in 5 and 6
    const late = gnokeyLate(5, { realm: REALM, rpc: RPC });
    const at = (now: string) => `if [ "$1" = query ]; then ${now}; exit 0; fi; echo "OK!"`;
    const over = runPaste(shell, at(`echo "height: 0"; echo "data: (7 int64)"`), 2, late);
    assert.notEqual(over.status, 0);
    assert.deepEqual(over.log, [`query vm/qeval -data ${REALM}.Period() -remote ${RPC}`]);
    const ok = runPaste(shell, at(`echo "height: 0"; echo "data: (6 int64)"`), 2, late);
    assert.equal(ok.status, 0);
    assert.equal(ok.log.length, 3);
    // a chain that does not answer: the paste goes on, the chain judges it
    const down = runPaste(shell, `if [ "$1" = query ]; then exit 1; fi; echo "OK!"`, 2, late);
    assert.equal(down.status, 0);
    assert.equal(down.log.length, 3);
  });
}

test("gnokeyLate: nothing to ask for a round with no period, or an RPC or realm a shell would read otherwise", () => {
  assert.equal(gnokeyLate(null, { realm: REALM, rpc: RPC }), "");
  assert.equal(gnokeyLate(1.5, { realm: REALM, rpc: RPC }), "");
  assert.equal(gnokeyLate(5, { realm: REALM, rpc: "$(id)" }), "");
  assert.equal(gnokeyLate(5, { realm: "gno.land/r/x; ls", rpc: RPC }), "");
});

const REG = "gno.land/r/sys/namereg/v0", OWNER = "g1" + "b".repeat(38);
test("gnokeyName: Register (the name quoted) then Claim, two calls at their own gas, to this chain", () => {
  const reg = `gnokey maketx call -pkgpath ${REG} -func Register -args 'nym-golfer123' -gas-fee 70000ugnot -gas-wanted 70000000 -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`;
  assert.deepEqual(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", bests: 0, price: 0.001, chainId: CHAIN, rpc: RPC }), [
    reg, `gnokey maketx call -pkgpath ${REALM} -func Claim -gas-fee 200000ugnot -gas-wanted 200000000 -max-deposit ${claimDeposit(0)}ugnot -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`,
  ]);
  assert.match(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", bests: 2, price: 0.001, chainId: CHAIN, rpc: RPC })[1], / -gas-fee 220000ugnot -gas-wanted 220000000 /, "sized on the key's bests");
  assert.match(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", used: 62e6, price: 0.001, chainId: CHAIN, rpc: RPC })[1], / -gas-wanted 79000000 /, "sized on the simulation");
  // no key's address (the verifier's paste: Claim asked 1.9e9, used 62M, charged 2.29 GNOT): neither simulated nor its bests read, the name alone
  for (const used of [undefined, null]) assert.deepEqual(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", used, bests: null, price: 0.001, chainId: CHAIN, rpc: RPC }), [reg]);
});

test("gnokeyName, gnokeyClaim: -max-deposit at the chain's storage price when read, BYTE_PRICE's otherwise", () => {
  const at = { realm: REALM, bests: 3, price: 0.001, chainId: CHAIN, rpc: RPC };
  assert.match(gnokeyName({ ...at, registrar: REG, name: "nym-golfer123", storage: 300 })[1], new RegExp(` -max-deposit ${claimDeposit(3, 300)}ugnot `));
  assert.match(gnokeyClaim({ ...at, storage: 300 })[0], new RegExp(` -max-deposit ${claimDeposit(3, 300)}ugnot `));
  assert.match(gnokeyClaim(at)[0], new RegExp(` -max-deposit ${claimDeposit(3)}ugnot `));
  assert.notEqual(claimDeposit(3, 300), claimDeposit(3));
});

// Claim sent alone on a local v1.8.1 chain, the 90 holes published, 58 played by 50 to 1,000 players a board (r4/claim.tsv):
// an out-of-gas Claim pays its whole fee, so the formula, asked when the page cannot simulate, is half again over each.
test("claimGas: at least 1.5x Claim's gas on populated boards at every size measured, a whole course's when the bests are not known", () => {
  for (const [bests, used] of [[1, 110_642_192], [4, 133_125_632], [6, 147_014_683], [10, 175_677_779], [29, 305_070_925], [115, 690_913_899]]) {
    assert.ok(claimGas(bests) >= used * 1.5, `${bests} bests: ${claimGas(bests)} for ${used}`);
  }
  assert.equal(claimGas(null), claimGas(180));
  assert.equal(claimGas(-1), claimGas(180));
  assert.equal(claimGas(1.5), claimGas(180));
  assert.equal(claimGas(180), 1_900_000_000, "a whole course in both modes: at most what Adena simulates");
  assert.ok(nameGas(1) - claimGas(1) >= 46_400_000 * 1.5, "Register: 46.4M at most over 1,000 names in a row");
  assert.ok(nameGas(null) <= 1_900_000_000);
});

// The full chain (vB: 64 series, 90 holes, 54,360 bests): a Claim with no best used 179.0M, with 180 bests 1,291M and 116,561 bytes.
test("claimGas and claimDeposit: over what Claim took on a full chain, 0 to 180 bests", () => {
  for (const bests of [0, 1, 2]) assert.ok(claimGas(bests) >= 179_030_334 * 1.1, `${bests} bests: ${claimGas(bests)}`);
  assert.ok(claimGas(180) >= 1_291_163_689 * 1.4 && claimGas(180) <= 1_900_000_000);
  assert.ok(nameBytes([90, 90]) * 100 >= (116_561 + 3_366) * 100 * 1.15, `Register and Claim of 180 bests: ${nameBytes([90, 90])} bytes`);
  assert.ok(claimDeposit(180) >= nameBytes([90, 90]) * 100 && claimDeposit(null) === claimDeposit(180));
  assert.equal(claimDeposit(180, 200), Math.ceil((Math.ceil(140_100 * 1.1) + 15_000) * 200));
});

test("gnokeyName: no registrar, or a name not of the registrar's shape, is nothing to run (nothing a shell would read)", () => {
  const at = { realm: REALM, chainId: CHAIN, rpc: RPC };
  assert.deepEqual(gnokeyName({ ...at, registrar: "", name: "nym-golfer123" }), []);
  assert.deepEqual(gnokeyName({ ...at, registrar: "gno.land/r/x; ls", name: "nym-golfer123" }), []);
  assert.deepEqual(gnokeyName({ ...at, realm: "gno.land/r/x $(id)", registrar: REG, name: "nym-golfer123" }), []);
  for (const name of ["", "nym-a'; rm -rf ~; '", "nym-$(id)", "nym-a b", "Nym-golfer123", "nym-`id`", "nym-a\nb", "x".repeat(65)])
    assert.deepEqual(gnokeyName({ ...at, registrar: REG, name }), [], name);
});

test("gnokeyClaim: Claim alone at claimGas; a bad realm is nothing; a bad chain id or rpc a placeholder", () => {
  assert.deepEqual(gnokeyClaim({ realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC + "/" }), [
    `gnokey maketx call -pkgpath ${REALM} -func Claim -gas-fee 1900000ugnot -gas-wanted 1900000000 -max-deposit ${claimDeposit(null)}ugnot -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`,
  ]);
  assert.match(gnokeyClaim({ realm: REALM, bests: 1, price: 0.001, chainId: CHAIN, rpc: RPC })[0], / -gas-fee 210000ugnot -gas-wanted 210000000 /);
  assert.deepEqual(gnokeyClaim({ realm: "gno.land/r/x;ls", chainId: CHAIN, rpc: RPC }), []);
  assert.match(gnokeyClaim({ realm: REALM, chainId: "a;b", rpc: "$(id)" })[0], /-chainid <chain-id> -remote <rpc-url> <your-key-name>$/);
});

test("gnokeyTip: one plain send of a TIPS amount in ugnot to the owner; any other amount or address is nothing", () => {
  assert.deepEqual(gnokeyTip({ to: OWNER, gnot: 5, price: 0.001, chainId: CHAIN, rpc: RPC }), [
    `gnokey maketx send -send 5000000ugnot -to ${OWNER} -gas-fee 2000ugnot -gas-wanted 2000000 -broadcast -chainid ${CHAIN} -remote ${RPC} <your-key-name>`,
  ]);
  for (const gnot of [0, 2, -5, 1.5, NaN, 1e9]) assert.deepEqual(gnokeyTip({ to: OWNER, gnot, chainId: CHAIN, rpc: RPC }), [], String(gnot));
  for (const to of ["", "g1short", `${OWNER}; ls`, `$(id)${OWNER}`, "g1" + "B".repeat(38)]) assert.deepEqual(gnokeyTip({ to, gnot: 1, chainId: CHAIN, rpc: RPC }), [], to);
});

test("gnokeyName, gnokeyClaim, gnokeyTip in a paste: the retry helper, and every command through it", () => {
  const plans = [
    gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", chainId: CHAIN, rpc: RPC }),
    gnokeyClaim({ realm: REALM, chainId: CHAIN, rpc: RPC }),
    gnokeyTip({ to: OWNER, gnot: 1, chainId: CHAIN, rpc: RPC }),
  ];
  for (const plan of plans) {
    const paste = gnokeyPaste(plan, "'my key'");
    assert.match(paste, /^\(\nset -e\nsend\(\) \{\n[\s\S]*signature verification failed[\s\S]*\n\)$/);
    assert.equal(paste.split("\nsend gnokey maketx ").length - 1, plan.length);
    assert.ok(!paste.includes("<your-key-name>") && paste.includes(" 'my key'\n"));
    assert.ok(paste.split("\n").every((line) => line.split("'").length % 2), "no line broken inside a quote: what is shown reads as it runs");
  }
});

for (const shell of ["bash", "zsh"].filter((sh) => existsSync(`/bin/${sh}`))) {
  test(`gnokeyName's paste (${shell}): gnokey gets the name as one argument, the key as typed, Register before Claim`, () => {
    const dir = mkdtempSync(join(tmpdir(), "paste-"));
    try {
      // each argument on its own line: what the shell really passed
      writeFileSync(join(dir, "gnokey"), `#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done >>"${dir}/log"\necho "OK!"\n`);
      chmodSync(join(dir, "gnokey"), 0o755);
      const plan = gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", bests: 0, chainId: CHAIN, rpc: RPC });
      execFileSync(shell, ["-c", gnokeyPaste(plan, "'my $key'")], { env: { PATH: `${dir}:/usr/bin:/bin` }, stdio: ["ignore", "pipe", "pipe"] });
      const log = readFileSync(join(dir, "log"), "utf8");
      assert.match(log, /\[-func\]\n\[Register\]\n\[-args\]\n\[nym-golfer123\]\n/);
      assert.ok(log.indexOf("[Register]") < log.indexOf("[Claim]"));
      assert.equal(log.split("[my $key]").length - 1, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("readBack: a save's last commit as the chain says it, never saved without evidence", async () => {
  const hash = "ab".repeat(32), base = { hole: "garden/7", player: ADDR, strokes: 3 };
  const chainOf = (tx: () => Promise<string | null>, round: () => Promise<{ strokes: number } | null>) =>
    ({ txResult: tx, round }) as unknown as Parameters<typeof readBack>[0];
  const down = () => Promise.reject(Object.assign(new Error("RPC down"), { kind: "down" }));
  // its result, by hash
  assert.deepEqual(await readBack(chainOf(() => Promise.resolve('("holed in 3 strokes" string)'), down), { ...base, hash, sent: true }), { holed: 3, left: null });
  assert.deepEqual(await readBack(chainOf(() => Promise.resolve('("2 shots replayed, ball at 1.0,2.0 after 5 strokes" string)'), down), { ...base, hash, sent: false }), { holed: null, left: 5 });
  // failed on the chain: its log, thrown
  await assert.rejects(readBack(chainOf(() => Promise.reject(Object.assign(new Error("golf: weather over"), { kind: "chain" })), down), { ...base, hash, sent: false }), /weather over/);
  // the RPC down for both reads: the chain cannot say (not "saved")
  assert.equal(await readBack(chainOf(down, down), { ...base, hash, sent: true }), undefined);
  // sent (Adena said so), no result: the round the chain shows
  assert.deepEqual(await readBack(chainOf(() => Promise.resolve(null), () => Promise.resolve(null)), { ...base, hash, sent: true }), { holed: 3, left: null });
  assert.deepEqual(await readBack(chainOf(() => Promise.resolve(null), () => Promise.resolve({ strokes: 4 })), { ...base, sent: true }), { holed: null, left: 4 });
  // not sent as far as Adena knows: no round there is no evidence
  assert.equal(await readBack(chainOf(() => Promise.resolve(null), () => Promise.resolve(null)), { ...base, hash, sent: false }), undefined);
  assert.equal(await readBack(chainOf(down, () => Promise.resolve(null)), { ...base, sent: false }), undefined);
});

test("holedIn: the strokes a save's result says, none when it did not hole", () => {
  assert.equal(holedIn('("holed in 3 strokes" string)\n\n'), 3);
  assert.equal(holedIn('("" string)\n\n("holed in 12 strokes" string)\n\n(1 int)\n\n'), 12); // a name and a Claim around it
  assert.equal(holedIn('("2 shots replayed, ball at 3.0,4.0 after 2 strokes" string)'), null);
  assert.equal(holedIn(null), null);
});

test("depositBytes: later saves are cheap; a first finish is dearer still on the whole course", () => {
  assert.equal(depositBytes(false), 300);
  assert.equal(depositBytes(true), 1030);
  assert.equal(depositBytes(true, true), 1530);
  assert.equal(depositBytes(true, false, 12), 1030 + 276, "a first best keeps its shots");
  // measured on a local v1.8.1 chain, an ace: never under what the chain stored
  assert.ok(depositBytes(true, false, 1) >= 509 + 512 && depositBytes(true, true, 1) >= 1029 + 512, "the hole's first finish ever included");
  assert.equal(depositBytes(false, false, 12), 300, "an improving best frees more than it writes");
});

test("shortOf: null balance is unknown; enough balance is 0 short; otherwise the gap in GNOT", () => {
  assert.equal(shortOf(1000, 0.001, 3600, null), null);
  assert.equal(shortOf(1000, 0.001, 3600, undefined), null);
  assert.equal(shortOf(1000, 0.001, 3600, 1_000_000), 0); // fee(1) + deposit(3600) well under a whole GNOT
  assert.equal(shortOf(1000, 0.001, 3600, 1000), (1 + 3600 - 1000) / 1e6);
  // a name's price, sent with the save, is lacked too
  assert.equal(shortOf(1000, 0.001, 3600, 1_000_000, 2_000_000), (1 + 3600 + 2_000_000 - 1_000_000) / 1e6);
});

test("costOf: gas at today's price, in GNOT to three decimals", () => {
  assert.equal(costOf(1_000_000_000, 0.001), "1.000");
  assert.equal(costOf(1_000_000_000), "1.000"); // default price 0.001
  assert.equal(costOf(500_000_000, 0.002), "1.000");
});

test("commitsOf: a shot heavier than what is left of the budget (less its fixed gas and MaxWorkStep) starts a commit, as golf's work.next refuses it", () => {
  // 11 light shots, then one of 606K work: the chain says "commit the first 11"
  const works: number[] = [...Array<number>(11).fill(40_000), 606_000];
  assert.deepEqual(commitsOf({ pts: works.map(() => 60), works, fixed: 150_000_000 }), [[0, 11], [11, 12]]);
  // heavy shots, ~600K each: one a commit, as the chain cut them
  const heavy = Array<number>(4).fill(600_000);
  assert.deepEqual(commitsOf({ pts: heavy.map(() => 200), works: heavy, fixed: 150_000_000 }), [[0, 1], [1, 2], [2, 3], [3, 4]]);
  // without the works (a round kept from before they were said): the path's model alone
  assert.deepEqual(commitsOf({ pts: [60, 60] }), [[0, 2]]);
});

test("sendTip: one bank send of the tip in ugnot, from the player to the owner, at a send's gas", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await sendTip({ from: ADDR, to: OWNER, gnot: 5, price: 0.001, chainId: CHAIN, rpc: RPC });
  const tx = calls.find((c) => c.name === "DoContract")!.args[0] as { messages: unknown[]; gasWanted: number; memo: string };
  assert.deepEqual(tx.messages, [{ type: "/bank.MsgSend", value: { from_address: ADDR, to_address: OWNER, amount: "5000000ugnot" } }]);
  assert.equal(tx.gasWanted, 2_000_000);
  assert.equal(tx.memo, "gnogolf tip");
});

test("sendTip: sends nothing without two addresses and a whole ugnot amount", async () => {
  const a = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
  await assert.rejects(sendTip({ from: a, to: "nope", gnot: 5, price: 0.001, rpc: "http://127.0.0.1:26657" }), /Nothing to send/);
  await assert.rejects(sendTip({ from: a, to: a, gnot: 0, price: 0.001, rpc: "http://127.0.0.1:26657" }), /Nothing to send/);
  await assert.rejects(sendTip({ from: a, to: a, gnot: 1e-7, price: 0.001, rpc: "http://127.0.0.1:26657" }), /Nothing to send/);
  await assert.rejects(sendTip({ from: a, to: a, gnot: 100, price: 0.001, rpc: "http://127.0.0.1:26657" }), /Nothing to send/, "only the tips offered");
});

test("names: Register sends what the registrar asks, in Adena and in gnokey; nothing when it asks nothing", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  await registerName({ address: ADDR, registrar: REG, realm: REALM, name: "nym-golfer123", pay: 1_000_000, chainId: CHAIN, rpc: RPC });
  await recordRound(roundArgs({ named: { registrar: REG, name: "nym-golfer123", pay: 1_000_000 } }));
  await registerName({ address: ADDR, registrar: REG, realm: REALM, name: "nym-golfer123", chainId: CHAIN, rpc: RPC });
  const sends = calls.filter((c) => c.name === "DoContract").map((c) => (c.args[0] as { messages: { value: { func: string; send: string } }[] }).messages.map((m) => `${m.value.func}:${m.value.send}`));
  assert.deepEqual(sends, [["Register:1000000ugnot", "Claim:"], ["Register:1000000ugnot", "PlayRound:", "Claim:"], ["Register:", "Claim:"]]);
  assert.match(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", pay: 1_000_000, chainId: CHAIN, rpc: RPC })[0], / -send 1000000ugnot /);
  assert.deepEqual(gnokeyName({ registrar: REG, realm: REALM, name: "nym-golfer123", pay: -1, chainId: CHAIN, rpc: RPC }), []);
});

// The simulation the gnokey commands are sized on: amino's own bytes, from tm2's Go encoder (v1.8.1, std.Tx of vm.MsgCall; sdk.Result).
const SIM_FROM = "g13p2at7k5g7n042mchy8y94l3ev3ctcj73hdvty", SIM_REALM = "gno.land/r/x/gnogolf/golf/v2";
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const GO_RESET = "0a6a0a0a2f766d2e6d5f63616c6c125c0a2867313370326174376b3567376e3034326d636879387939346c336576336374636a37336864767479221c676e6f2e6c616e642f722f782f676e6f676f6c662f676f6c662f76322a055265736574320b67617264656e2f332f7631120e0880ccfd930e12063175676e6f741a4212400000000000000000000000000000000000000000000000000000000000000000" + "0".repeat(64);
const GO_NAME = "0a7a0a0a2f766d2e6d5f63616c6c126c0a2867313370326174376b3567376e3034326d636879387939346c336576336374636a37336864767479120c3130303030303075676e6f742219676e6f2e6c616e642f722f7379732f6e616d657265672f76302a085265676973746572320d6e796d2d676f6c6665723132330a5d0a0a2f766d2e6d5f63616c6c124f0a2867313370326174376b3567376e3034326d636879387939346c336576336374636a37336864767479221c676e6f2e6c616e642f722f782f676e6f676f6c662f676f6c662f76322a05436c61696d0a7b0a0a2f766d2e6d5f63616c6c126d0a2867313370326174376b3567376e3034326d636879387939346c336576336374636a37336864767479221c676e6f2e6c616e642f722f782f676e6f676f6c662f676f6c662f76322a0b506c6179526f756e644174320b67617264656e2f332f76313200320735393931303531120e0880ccfd930e12063175676e6f741a4212400000000000000000000000000000000000000000000000000000000000000000" + "0".repeat(64);
const GO_BUY = "0a9006120e2822382220737472696e67290a0a1a7a0a132f62616e6b2e5472616e736665724576656e7412630a2867313973737176686b3938333339747a6b32677179747763687963636e6e337467336c70686c73741228673137786638786d326c676a357166307a743767343435666e366c736b377666616a776c61647a721a0d333630303030303075676e6f741aba010a092f746d2e4576656e7412ac010a085472616e7366657212410a05746f6b656e1238676e6f2e6c616e642f722f6e796d2d676e6f6d65746573743030302f676e6f676f6c662f676e6f6d65732e474e4f4d452e3030303030303012060a0466726f6d122e0a02746f122867313973737176686b3938333339747a6b32677179747763687963636e6e337467336c70686c7374120c0a07746f6b656e49641201381a17676e6f2e6c616e642f702f6e742f6772633732312f76301acc010a092f746d2e4576656e7412be010a0b476e6f6d65426f7567687412070a02696412013812310a056275796572122867313973737176686b3938333339747a6b32677179747763687963636e6e337467336c70686c737412110a0570726963651208333630303030303012340a087472656173757279122867316a67386d74757475396b6868667763346e786d756863706674663070616a64686676737166351a2a676e6f2e6c616e642f722f6e796d2d676e6f6d65746573743030302f676e6f676f6c662f676e6f6d65731a7a0a132f62616e6b2e5472616e736665724576656e7412630a28673137786638786d326c676a357166307a743767343435666e366c736b377666616a776c61647a72122867316a67386d74757475396b6868667763346e786d756863706674663070616a64686676737166351a0d333630303030303075676e6f741a570a172f746d2e53746f726167654465706f7369744576656e74123c08f426120b32343930303075676e6f741a2a676e6f2e6c616e642f722f6e796d2d676e6f6d65746573743030302f676e6f676f6c662f676e6f6d657322216d73673a302c737563636573733a747275652c6c6f673a2c6576656e74733a5b5d1080ccfd930e18cab4821a";
const GO_OK = "0a2322216d73673a302c737563636573733a747275652c6c6f673a2c6576656e74733a5b5d1080ccfd930e18f4a8820e";
const GO_BAD = "0a5b0a370a112f616263692e537472696e674572726f7212220a20676f6c663a2074616b65206120676e6f2e6c616e64206e616d652066697273742220676f6c663a2074616b65206120676e6f2e6c616e64206e616d652066697273741080ccfd930e18f6e597d012";

test("simTx: amino's canonical bytes, byte for byte (an int64 is a zigzag varint: gas wanted 1.9e9 is 3.8e9 on the wire), the chain refusing any other", () => {
  assert.equal(hex(simTx(SIM_FROM, [[SIM_REALM, "Reset", ["garden/3/v1"]]])), GO_RESET);
  // the ugnot a call sends, a call with no args, an empty arg kept (a repeated string's element)
  assert.equal(hex(simTx(SIM_FROM, [["gno.land/r/sys/namereg/v0", "Register", ["nym-golfer123"], 1_000_000], [SIM_REALM, "Claim", []], [SIM_REALM, "PlayRoundAt", ["garden/3/v1", "", "5991051"]]])), GO_NAME);
});

test("simResult: the gas a simulation used (zigzag), and the chain's log when it failed", () => {
  assert.deepEqual(simResult(Buffer.from(GO_OK, "hex")), { gas: 14_699_066, bytes: 0, failed: false, log: "msg:0,success:true,log:,events:[]" });
  assert.deepEqual(simResult(Buffer.from(GO_BAD, "hex")), { gas: 2_500_000_123, bytes: 0, failed: true, log: "golf: take a gno.land name first" });
  // a gnome's Buy simulated on a local v1.8.1 chain: its StorageDepositEvent says the bytes it locks (on that chain gnome 4's Buy simulated 2,502 and stored 2,502 once sent)
  assert.deepEqual(simResult(Buffer.from(GO_BUY, "hex")), { gas: 27_282_725, bytes: 2_490, failed: false, log: "msg:0,success:true,log:,events:[]" });
  assert.throws(() => simResult(Buffer.from("1080", "hex")), /cut short/);
  assert.throws(() => simResult(Buffer.from("0d00000000", "hex")), /not one this page reads/);
});

test("simGas: the transaction's bytes to the node, its gas back; a refusal throws the chain's log", async () => {
  const sent: string[] = [];
  const chain = { simulate: (tx: Uint8Array) => (sent.push(hex(tx)), Promise.resolve(Buffer.from(sent.length === 1 ? GO_OK : GO_BAD, "hex"))) };
  assert.equal(await simGas(chain, SIM_FROM, [[SIM_REALM, "Reset", ["garden/3/v1"]]]), 14_699_066);
  assert.equal(sent[0], GO_RESET);
  await assert.rejects(simGas(chain, SIM_FROM, [[SIM_REALM, "Claim", []]]), /take a gno.land name first/);
  await assert.rejects(simGas({ simulate: () => Promise.reject(new Error("down")) }, SIM_FROM, []), /down/);
});

test("simAsk: a tenth and 10M over the simulation, in whole millions, never past MAX_GAS", () => {
  assert.equal(simAsk(14_699_066), 27_000_000);
  assert.equal(simAsk(100e6), 120_000_000);
  assert.equal(simAsk(1.8e9), 1_900_000_000);
});

test("gnokeyClaim, gnokeyName: Claim's gas from its simulation when there is one, else claimGas(bests); Register's own", () => {
  const at = { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC };
  assert.match(gnokeyClaim({ ...at, used: 100e6, bests: 3 })[0], / -gas-fee 120000ugnot -gas-wanted 120000000 /);
  assert.equal(claimAsk(100e6, 3), 120e6);
  for (const used of [null, undefined, 0]) assert.equal(claimAsk(used, 3), claimGas(3));
  const [reg, claim] = gnokeyName({ ...at, registrar: REG, name: "nym-golfer123", used: 250e6, bests: 9 });
  assert.match(reg, / -gas-wanted 70000000 /);
  assert.match(claim, / -gas-wanted 285000000 /);
  assert.match(claim, new RegExp(` -max-deposit ${claimDeposit(9)}ugnot `), "its storage deposit capped");
  assert.match(gnokeyClaim({ ...at, bests: 3 })[0], new RegExp(` -max-deposit ${claimDeposit(3)}ugnot `));
  // past what a transaction holds: Register alone, no Claim
  assert.equal(claimAsk(Infinity, 3), Infinity);
  assert.deepEqual(gnokeyClaim({ ...at, used: Infinity, bests: 3 }), []);
  assert.deepEqual(gnokeyName({ ...at, registrar: REG, name: "nym-golfer123", used: Infinity, bests: 3 }), [reg]);
  assert.ok(outOfGas(new Error("gas used (5056649) exceeds tx's gas wanted (5000000) during operation: ReadFlat")) && !outOfGas(new Error("golf: take a gno.land name first")));
});

test("claimRounds: Adena asked simAsk of Claim's simulation, claimGas(bests) without one", async () => {
  const { a, calls } = fakeAdena();
  setWindow({ adena: a });
  const gas = async (used?: number | null) => {
    calls.length = 0;
    await claimRounds({ address: ADDR, realm: REALM, used, bests: 1, rpc: RPC, chainId: CHAIN });
    return (calls.find((c) => c.name === "DoContract")!.args[0] as { gasWanted: number }).gasWanted;
  };
  assert.equal(await gas(110_641_552), 132_000_000);
  assert.equal(await gas(null), claimGas(1));
  assert.equal(await gas(Infinity), claimGas(1));
  const deposit = () => (calls.find((c) => c.name === "DoContract")!.args[0] as { messages: { value: { max_deposit?: string } }[] }).messages.map((m) => m.value.max_deposit);
  assert.deepEqual(deposit(), [`${claimDeposit(1)}ugnot`], "its storage deposit capped, as the shop's");
  calls.length = 0;
  await registerName({ address: ADDR, registrar: REG, realm: REALM, name: "nym", bests: 4, storage: 200, rpc: RPC, chainId: CHAIN });
  assert.deepEqual(deposit(), [`${claimDeposit(4, 200)}ugnot`, `${claimDeposit(4, 200)}ugnot`]);
});

test("saveCalls and gnokeyPlan: the same calls simulated and sent; each commit asks the least of its model's gas and simAsk of its prefix's simulation, the Reset its own", async () => {
  const s = { id: "garden/7", shots: ["1,1", "2,2", "3,3"], period: 5, roundMode: "assisted" as const, pts: [10, 10, 10], official: true };
  const parts = [[0, 2], [2, 3]] as const;
  const plan = saveCalls(s, REALM, parts)!;
  assert.deepEqual(plan.calls, [[REALM, "Reset", ["garden/7"]], [REALM, "PlayRoundAt", ["garden/7", "1,1;2,2", "5"]], [REALM, "PlayRoundAt", ["garden/7", "3,3", "5"]]]);
  assert.deepEqual(plan.gas, [26e6, 74e6, 92e6]);
  // the simulation of the first k + 1 calls in one transaction, k = 1, 2 (the Reset alone never simulated)
  const asked: string[][] = [];
  const used = await saveSims({ simulate: (tx) => (asked.push([...hex(tx).matchAll(/2a0b506c6179526f756e644174|2a055265736574/g)].map((m) => m[0])), Promise.resolve(Buffer.from(GO_OK, "hex"))) }, SIM_FROM, plan.calls);
  assert.deepEqual(used, [0, 14_699_066, 14_699_066]);
  assert.deepEqual(asked.map((a) => a.length), [2, 3]);
  const at = { realm: REALM, price: 0.001, chainId: CHAIN, rpc: RPC, parts };
  const gas = (u?: readonly number[] | null) => gnokeyPlan(s, { ...at, used: u }).map((c) => Number((c.match(/-gas-wanted (\d+)/) || [])[1]));
  assert.deepEqual(gas(), [26e6, 74e6, 92e6], "no simulation: the model's");
  assert.deepEqual(gas([0, 40e6, 200e6]), [26e6, 54e6, 92e6], "simAsk(40M) under the model's 74M, 230M over its 92M");
  assert.deepEqual(gas([0, 40e6]), [26e6, 74e6, 92e6], "a simulation of other calls is not this plan's");
  assert.match(gnokeyPlan(s, { ...at, used: [0, 40e6, 50e6] })[1], /-args '1,1;2,2' -args 5 /, "the shots quoted for the shell, not in the simulation");
});
