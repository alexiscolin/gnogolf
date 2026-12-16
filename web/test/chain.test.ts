// lib/chain.ts talks to no real node here: every test answers its own
// fetch, in the shapes Tendermint's abci_query and /status actually send.
// See lib/chain.ts's own comments for what each reply must look like.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  makeChain, errorKind, undeclared, isAddress, isHoleId, isSlug, safeEndpoint, pullShot, shotOf, roundShots, RULES, REALM_PATH, pkgsPath, storePath, isRealmPath, DEFAULT_RPC, BYTE_PRICE, landed, bootRetrySecs, NAME_PRICE_UNREAD,
} from "../lib/chain.ts";

// What a Tendermint node answers, built by hand: no fixture files, since
// each reply's shape is a one-liner and the tests read better inline.

// an ABCI reply the VM answered cleanly: bytes as base64, UTF-8 underneath
const okReply = (data: string) => ({ result: { response: { ResponseBase: { Data: Buffer.from(data, "utf8").toString("base64") } } } });
// an ABCI reply the VM refused: Error set, Log carries the realm's own sentence (or a Go panic)
const refusedReply = (log: string) => ({ result: { response: { ResponseBase: { Error: {}, Log: log } } } });
// a reply with no ResponseBase at all: the node answered, but not usefully
const noResponseReply = () => ({ result: { response: {} } });
// a JSON-RPC-level error, distinct from a VM refusal
const rpcErrorReply = (message: string) => ({ error: { message } });
// /status's own shape (not an abci_query reply)
const statusReply = (network: string, latestBlockTime: string) => ({ result: { node_info: { network }, sync_info: { latest_block_time: latestBlockTime } } });
// the VM's own print of a typed string result: ("<text>" string)
const vmStr = (text: string) => `(${JSON.stringify(text)} string)`;
// qeval's reply: the realm's JSON object, wrapped as the VM prints a string
const qevalReply = (obj: unknown) => okReply(vmStr(JSON.stringify(obj)));
// qstr's reply: a plain string, wrapped once
const strReply = (text: string) => okReply(vmStr(text));
// a typed non-string print: Period()'s "(300 int64)", IsNameTaken's "(true bool)"
const rawReply = (text: string) => okReply(text);

// path=%22vm/qeval%22&data=0x… → the realm.expr that was actually asked, and
// the plain path for a raw abci() read (auth/gasprice, bank/balances/…)
function decoded(url: string) {
  const u = new URL(url);
  const path = (u.searchParams.get("path") || "").replace(/^"|"$/g, "");
  const hex = (u.searchParams.get("data") || "").replace(/^0x/, "");
  const expr = hex ? Buffer.from(hex, "hex").toString("utf8") : "";
  return { path, expr };
}

type Handler = (url: string, init: { signal?: AbortSignal }) => unknown;
// stands in for fetch: a handler returns the JSON-RPC body, or { __status }
// for a non-ok HTTP reply, or it can throw/reject to fake a dead node
function setFetch(handler: Handler) {
  globalThis.fetch = (async (input: unknown, init?: { signal?: AbortSignal }) => {
    const body = await handler(String(input), init ?? {});
    if (body && typeof body === "object" && "__status" in body) {
      return { ok: false, status: (body as { __status: number }).__status, json: () => Promise.resolve({}) };
    }
    return { ok: true, status: 200, json: () => Promise.resolve(body) };
  }) as typeof fetch;
}

// AbortSignal.reason is typed any; a test always aborts with an Error, but say so plainly
const reasonOf = (signal?: AbortSignal): Error => (signal?.reason instanceof Error ? signal.reason : new Error(String(signal?.reason)));

beforeEach(() => {
  sessionStorage.clear();
  // a test that forgets to mock fetch fails loudly instead of hanging
  setFetch(() => { throw new Error("test forgot to set up fetch"); });
});

const ADDR1 = "g1" + "a".repeat(38);
const ADDR2 = "g1" + "b".repeat(38);
const ADDR3 = "g1" + "c".repeat(38);

// replies, in the shapes checks.* expects
const HOLES_REPLY = { version: 1, play: "garden/1", successor: "", holes: [{ id: "garden/1" }, { id: "garden/2" }] };
const STATE_REPLY = { version: 1, hole: "garden/1", board: { w: 10, h: 10 }, start: [0, 0], cup: [5, 5], walls: [], posts: [], zones: [] };
const SIM_FROM_REPLY = { version: 1, path: [[0, 0], [1, 1]], rest: [1, 1], air: "n", cause: "x", holed: true, bounces: 1 };
const SIM_ROUND_REPLY = { version: 1, strokes: 3, period: 7, path: [[0, 0], [2, 2]], rest: [2, 2], air: "n", cause: "x", holed: false, bounces: 0 };
const WEATHER_REPLY = { version: 1, zones: [] };
const EXTRAS_REPLY = { version: 1, walls: [], posts: [], zones: [] };
const BOARD_REPLY = { mode: "assisted", holes: 4, rows: [{ player: ADDR1, strokes: 12, holes: 4, par: 11 }] };
const BESTS_REPLY = { hole: "garden/1", mode: "assisted", par: 3, rows: [{ player: ADDR1, strokes: 3 }] };
const HOLE_BOARD_REPLY = { hole: "garden/1", mode: "assisted", par: 3, players: 9, finished: 8, offset: 0, next: 0, rows: [{ player: ADDR1, strokes: 3 }] };
const RECORDS_REPLY = { rows: [{ player: ADDR1, strokes: 3 }], next: "" };
const PLAYERS_REPLY = { rows: [{ player: ADDR1, strokes: 3, holes: 1, par: 3, height: 7 }], next: "" };
const COURSE_BOARD_REPLY = { mode: "assisted", holes: 4, players: 20, offset: 0, next: 0, rows: [{ player: ADDR1, strokes: 12, holes: 4, par: 11 }] };
const HOLE_RANK_REPLY = { mode: "assisted", hole: "garden/1", player: ADDR1, rank: 1, of: 9, strokes: 3 };
const RANK_REPLY = { mode: "assisted", player: ADDR1, rank: 2, of: 20, holes: 4, strokes: 12, par: 11 };
const ROUND_REPLY = {
  version: 1, player: ADDR1, shots: "0.0000,1.0000", air: "n", cause: "x", mode: "assisted", strokes: 2, period: 7,
  path: [[0, 0]], rest: [0, 0], ball: [0, 0],
};

test("errorKind reads a ChainError's tag, undefined for anything else", () => {
  const tagged = Object.assign(new Error("x"), { kind: "down" as const });
  assert.equal(errorKind(tagged), "down");
  assert.equal(errorKind(new Error("plain")), undefined);
  assert.equal(errorKind("not an error"), undefined);
});

test("undeclared: the chain refusing a read for a function its realm lacks, nothing else", () => {
  const log = "gno.land/r/x/golf/v2:0:0: name DayCandidates not declared:\n--- preprocess stack ---";
  assert.equal(undeclared(Object.assign(new Error("x"), { kind: "chain" as const, log }), "DayCandidates"), true);
  assert.equal(undeclared(Object.assign(new Error("x"), { kind: "chain" as const, log }), "Holes"), false);
  assert.equal(undeclared(Object.assign(new Error("x"), { kind: "down" as const, log }), "DayCandidates"), false); // (the network: tried again)
  assert.equal(undeclared(new Error(log), "DayCandidates"), false);
});

test("isAddress accepts only a lowercase g1-bech32 address", () => {
  assert.equal(isAddress(ADDR1), true);
  assert.equal(isAddress(ADDR1.toUpperCase()), false);
  assert.equal(isAddress(ADDR1.slice(0, -1)), false); // one char short
  assert.equal(isAddress(123), false);
});

test("isSlug: golf's validSlug, 1 to 32 lower-case letters, digits and dashes; the one rule every caller reads", () => {
  for (const ok of ["a", "mole-run", "a1-", "x".repeat(32)]) assert.equal(isSlug(ok), true, ok);
  for (const bad of ["", "x".repeat(33), "Mole", "a b", "a_b", "$(x)", "a/b", 7, null]) assert.equal(isSlug(bad), false, String(bad));
  assert.equal(isHoleId(`${ADDR1}/${"x".repeat(32)}`), true, "a hole id's slug is the same rule");
  assert.equal(isHoleId(`${ADDR1}/${"x".repeat(33)}`), false);
});

test("isHoleId accepts a realm path, a course slot (and its version), a community hole", () => {
  assert.equal(isHoleId("gno.land/r/gnogolf/golf"), true); // a package path
  assert.equal(isHoleId("garden/1"), true); // a course slot
  assert.equal(isHoleId("garden/1/v2"), true); // an archived version of it
  assert.equal(isHoleId(`${ADDR1}/my-hole`), true); // a community hole
  assert.equal(isHoleId("garden/0"), false); // slots start at 1
  assert.equal(isHoleId("garden"), false); // no slot number at all
  assert.equal(isHoleId(""), false);
});

test("safeEndpoint keeps a local http(s) override, or gno.land's own https, and falls back otherwise", () => {
  assert.equal(safeEndpoint(null, DEFAULT_RPC), DEFAULT_RPC);
  assert.equal(safeEndpoint(undefined, DEFAULT_RPC), DEFAULT_RPC);
  assert.equal(safeEndpoint("http://127.0.0.1:36657", DEFAULT_RPC), "http://127.0.0.1:36657");
  assert.equal(safeEndpoint("https://rpc.gno.land/", DEFAULT_RPC), "https://rpc.gno.land"); // trailing slash stripped
  assert.equal(safeEndpoint("http://rpc.gno.land", DEFAULT_RPC), DEFAULT_RPC); // gno.land, but not https
  assert.equal(safeEndpoint("https://evil.example.com", DEFAULT_RPC), DEFAULT_RPC); // not allowlisted
  assert.equal(safeEndpoint("not a url", DEFAULT_RPC), DEFAULT_RPC);
  // a public build on a public address keeps its own chain, whatever the link says
  assert.equal(safeEndpoint("https://rpc.gno.land", DEFAULT_RPC, true), DEFAULT_RPC);
  assert.equal(safeEndpoint("http://127.0.0.1:36657", DEFAULT_RPC, true), DEFAULT_RPC);
});

test("safeEndpoint: a production build on a public address keeps its own node, whatever the link says; on this machine it takes it", () => {
  const env0 = process.env.NODE_ENV, g = globalThis as { location?: unknown };
  try {
    (process.env as Record<string, string>).NODE_ENV = "production";
    g.location = { hostname: "gnogolf.xyz" };
    assert.equal(safeEndpoint("https://rpc.gno.land", DEFAULT_RPC), DEFAULT_RPC);
    g.location = { hostname: "localhost" };
    assert.equal(safeEndpoint("https://rpc.gno.land", DEFAULT_RPC), "https://rpc.gno.land");
  } finally {
    if (env0 === undefined) delete process.env.NODE_ENV; else (process.env as Record<string, string>).NODE_ENV = env0;
    delete g.location;
  }
});

test("safeEndpoint: the build's own node and NEXT_PUBLIC_ALLOWED_HOSTS' hosts are taken over https, nothing that only starts like one", () => {
  try {
    process.env.NEXT_PUBLIC_ALLOWED_HOSTS = "rpc.example.org, web.example.org";
    process.env.NEXT_PUBLIC_RPC = "https://node.example.net";
    assert.equal(safeEndpoint("https://rpc.example.org", DEFAULT_RPC), "https://rpc.example.org");
    assert.equal(safeEndpoint("https://web.example.org", DEFAULT_RPC), "https://web.example.org");
    assert.equal(safeEndpoint("https://node.example.net", DEFAULT_RPC), "https://node.example.net");
    assert.equal(safeEndpoint("http://rpc.example.org", DEFAULT_RPC), DEFAULT_RPC);
    assert.equal(safeEndpoint("https://rpc.example.org.evil.com", DEFAULT_RPC), DEFAULT_RPC);
  } finally {
    delete process.env.NEXT_PUBLIC_ALLOWED_HOSTS;
    delete process.env.NEXT_PUBLIC_RPC;
  }
});

test("pullShot rounds power to maxPower and wraps the angle into [0, 360)", () => {
  const rest = pullShot(0, 800, 600, 0);
  assert.equal(rest.deg, 0);
  assert.equal(rest.power, 0);
  const full = pullShot(10000, 800, 600, 0); // any pull past the full-power radius clamps
  assert.equal(full.power, RULES.maxPower);
  const wrapped = pullShot(0, 800, 600, -Math.PI / 180); // -1 degree wraps to 359
  assert.equal(wrapped.deg, 359);
});

test("shotOf writes angle,power to four decimals, and an optional tick", () => {
  assert.equal(shotOf(45, 5), "45.0000,5.0000");
  assert.equal(shotOf(45, 5, 3), "45.0000,5.0000,3");
  assert.equal(shotOf(45, 5, null), "45.0000,5.0000"); // no tick when null
});

test("roundShots writes a round the realm's way: the page's shots with or without a tick equal the chain's", () => {
  const chain = "45.0000,5.0000,0;12.5000,3.2500,7";
  assert.equal(roundShots([shotOf(45, 5), shotOf(12.5, 3.25, 7)]), chain); // no tick: the realm's 0
  assert.equal(roundShots(chain), chain);
  assert.equal(roundShots(["45,5", "12.5,3.25,7"]), chain);
  assert.notEqual(roundShots([shotOf(45, 5, 1)]), roundShots("45.0000,5.0000,0"));
});

test("RULES mirrors golf.gno's own constants (a regression guard for scripts/selfcheck.ts's drift check)", () => {
  assert.equal(RULES.maxShots, 12);
  assert.equal(RULES.maxRoundStrokes, 60);
  assert.equal(RULES.work.budget, 1.4e9);
});

test("REALM_PATH is the hub's gnoweb path (NEXT_PUBLIC_REALM is unset here, so the default realm)", () => {
  assert.equal(REALM_PATH, "/r/gnogolf/golf/v2");
});

test("isRealmPath: a realm under a namespace, or under a game's sub-path, and nothing else", () => {
  for (const ok of ["gno.land/r/gnogolf/golf", "gno.land/r/nym-alexiscolin000/gnogolf/golf", "gno.land/r/gnogolf/golf/v2", "gno.land/r/nym-alexiscolin000/gnogolf/golf/v2"]) assert.equal(isRealmPath(ok), true, ok);
  for (const bad of ["", "gno.land/r/gnogolf", "gno.land/p/nym-alexiscolin000/gnogolf/golf", "gno.land/r/a/b/c/d", "gno.land/r/a/b/c/v2/v3", "gno.land/r/a/golf/v2/", "gno.land/r/a/golf/", "gno.land/r/a/Golf",
    "evil.land/r/a/golf", "gno.land/r/a/golf$source", "gno.land/r/a/../golf"]) assert.equal(isRealmPath(bad), false, bad);
});

test("pkgsPath: the packages beside the realm, in the repo tree and as stage.sh deploys them", () => {
  assert.equal(pkgsPath(REALM_PATH), "/p/gnogolf/");
  assert.equal(pkgsPath("/r/nym-alexiscolin000/gnogolf/golf"), "/p/nym-alexiscolin000/gnogolf/");
  assert.equal(pkgsPath("/r/nym-alexiscolin000/gnogolf/golf/v2"), "/p/nym-alexiscolin000/gnogolf/");
  assert.equal(storePath("/r/nym-alexiscolin000/gnogolf/golf/v2"), "/r/nym-alexiscolin000/gnogolf/store");
  assert.equal(storePath(REALM_PATH), "/r/gnogolf/store");
});

test("landed: yes as soon as the chain shows it; nothing read once the page waiting for it is gone", async () => {
  let asked = 0;
  assert.equal(await landed(() => (asked++, Promise.resolve(true)), () => true), true);
  assert.equal(await landed(() => (asked++, Promise.resolve(true)), () => false), false);
  assert.equal(asked, 1, "gone: never asked");
});

test("gasPrice divides price by gas", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.equal(decoded(url).path, "auth/gasprice");
    return okReply(JSON.stringify({ price: "1000ugnot", gas: 1000000 }));
  });
  assert.equal(await chain.gasPrice(), 0.001);
});

test("gasPrice: kept between reads, read again when asked fresh (a price risen since refuses a gnokey fee)", async () => {
  const chain = makeChain();
  let price = 1000, reads = 0;
  setFetch(() => (reads++, okReply(JSON.stringify({ price: `${price}ugnot`, gas: 1000000 }))));
  assert.equal(await chain.gasPrice(), 0.001);
  price = 3000;
  assert.equal(await chain.gasPrice(), 0.001);
  assert.equal(reads, 1);
  assert.equal(await chain.gasPrice(true), 0.003);
  assert.equal(await chain.gasPrice(), 0.003);
});

test("an unreadable gas price is the chain's answer refused, tagged like every other", async () => {
  const chain = makeChain();
  setFetch(() => okReply("not json"));
  await assert.rejects(chain.gasPrice(), (e) => {
    assert.equal(errorKind(e), "chain");
    assert.match((e as Error).message, /gas price could not be read/);
    return true;
  });
});

test("storagePrice parses the vm param", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.equal(decoded(url).path, "params/vm:p:storage_price");
    return okReply(JSON.stringify("100ugnot"));
  });
  assert.equal(await chain.storagePrice(), 100);
});

test("storagePrice defaults to the one fallback, BYTE_PRICE (100), when the reply doesn't match, instead of throwing", async () => {
  const chain = makeChain();
  setFetch(() => okReply(JSON.stringify("garbage")));
  assert.equal(BYTE_PRICE, 100);
  assert.equal(await chain.storagePrice(), BYTE_PRICE);
});

test("balance reads ugnot out of the coin string", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.equal(decoded(url).path, `bank/balances/${encodeURIComponent(ADDR1)}`);
    return okReply(JSON.stringify(["1000000ugnot"]));
  });
  assert.equal(await chain.balance(ADDR1), 1000000);
});

test("balance is 0 for an account the chain has never seen (an empty reply, not an error)", async () => {
  const chain = makeChain();
  setFetch(() => okReply(""));
  assert.equal(await chain.balance(ADDR1), 0);
});

test("balance is null, not a thrown error, when the reply can't be read", async () => {
  const chain = makeChain();
  setFetch(() => okReply("not json"));
  assert.equal(await chain.balance(ADDR1), null);
});

test("chainId, now and sync follow the node's clock skew", async () => {
  const chain = makeChain();
  const blockTime = new Date(Date.now() + 5000).toISOString(); // five seconds ahead of this device
  setFetch((url) => {
    assert.ok(url.endsWith("/status"));
    return statusReply("dev", blockTime);
  });
  assert.equal(await chain.chainId(), "dev");
  const before = Date.now();
  const skew = await chain.sync();
  assert.ok(skew > 4000 && skew < 6000, `skew ${skew} should be roughly 5000`);
  assert.ok(Math.abs(chain.now() - (before + 5000)) < 1000);
});

test("chainId: a node that does not answer /status, or answers without a result, is down; a failure asked again", async () => {
  const chain = makeChain();
  let reply: unknown = { __status: 502 };
  setFetch(() => reply);
  await assert.rejects(chain.chainId(), (e: unknown) => errorKind(e) === "down");
  reply = {};
  await assert.rejects(chain.chainId(), (e: unknown) => errorKind(e) === "down");
  reply = statusReply("dev", new Date().toISOString());
  assert.equal(await chain.chainId(), "dev");
});

test("roundURL links a named player's round on a hole, # for a bad hole id or address", () => {
  const chain = makeChain();
  assert.equal(chain.roundURL("garden/1", ADDR1), new URL(`${REALM_PATH}:garden/1/${ADDR1}`, chain.web + "/").href);
  assert.equal(chain.roundURL("not a hole!", ADDR1), "#");
  assert.equal(chain.userURL(ADDR1), new URL(`/u/${ADDR1}`, chain.web + "/").href);
  assert.equal(chain.userURL("javascript:alert(1)"), "#");
  assert.equal(chain.roundURL("garden/1", "not-an-address"), "#");
});

test("helpURL: a realm function's gnoweb form ($help&func=), # for anything else", () => {
  const chain = makeChain();
  assert.equal(chain.helpURL("gno.land/r/sys/namereg/v0", "Register"), new URL("/r/sys/namereg/v0$help&func=Register", chain.web + "/").href);
  assert.equal(chain.helpURL("gno.land/r/gnogolf/golf", "Claim"), new URL("/r/gnogolf/golf$help&func=Claim", chain.web + "/").href);
  assert.equal(chain.helpURL("", "Register"), "#"); // (no registrar)
  assert.equal(chain.helpURL("javascript:alert(1)", "Claim"), "#");
  assert.equal(chain.helpURL("gno.land/r/gnogolf/golf", "Claim&x=1"), "#");
});

test("sourceURL: a package hole's gnoweb source, a data hole's data page, # otherwise", () => {
  const chain = makeChain();
  assert.equal(chain.sourceURL("gno.land/r/gnogolf/golf"), new URL("/r/gnogolf/golf$source", chain.web + "/").href);
  assert.equal(chain.sourceURL("garden/1"), new URL(`${REALM_PATH}:garden/1/data`, chain.web + "/").href);
  assert.equal(chain.sourceURL("not a hole"), "#");
  assert.equal(chain.sourceURL(null), "#");
});

test("holes() fetches and caches the list under a per-rpc, per-realm key", async () => {
  const chain = makeChain();
  let calls = 0;
  setFetch(() => { calls++; return qevalReply(HOLES_REPLY); });
  const list = await chain.holes();
  assert.equal(calls, 1);
  assert.deepEqual(list.map((h) => h.id), ["garden/1", "garden/2"]);
  const key = `gnogolf.holes|${chain.rpc}|${chain.realm}`;
  const cached = JSON.parse(sessionStorage.getItem(key) as string) as { list: unknown[] };
  assert.equal(cached.list.length, 2);
});

test("holes() reuses a fresh cache without touching the network", async () => {
  const chain = makeChain();
  const key = `gnogolf.holes|${chain.rpc}|${chain.realm}`;
  sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), list: [{ id: "garden/1" }] }));
  setFetch(() => { throw new Error("should not be called"); });
  assert.deepEqual(await chain.holes(), [{ id: "garden/1" }]);
});

test("holes() ignores an expired cache and re-fetches", async () => {
  const chain = makeChain();
  const key = `gnogolf.holes|${chain.rpc}|${chain.realm}`;
  sessionStorage.setItem(key, JSON.stringify({ at: Date.now() - 11 * 60e3, list: [{ id: "stale" }] })); // past HOLES_TTL
  setFetch(() => qevalReply(HOLES_REPLY));
  assert.equal((await chain.holes()).length, 2);
});

test("holes() ignores a corrupted cache entry and re-fetches", async () => {
  const chain = makeChain();
  sessionStorage.setItem(`gnogolf.holes|${chain.rpc}|${chain.realm}`, "{not json");
  setFetch(() => qevalReply(HOLES_REPLY));
  assert.equal((await chain.holes()).length, 2);
});

test("holes() ignores a cached empty list — a hole registered meanwhile must still show", async () => {
  const chain = makeChain();
  sessionStorage.setItem(`gnogolf.holes|${chain.rpc}|${chain.realm}`, JSON.stringify({ at: Date.now(), list: [] }));
  setFetch(() => qevalReply(HOLES_REPLY));
  assert.equal((await chain.holes()).length, 2);
});

test("holes(true) bypasses a valid cache", async () => {
  const chain = makeChain();
  const key = `gnogolf.holes|${chain.rpc}|${chain.realm}`;
  sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), list: [{ id: "garden/1" }] }));
  let calls = 0;
  setFetch(() => { calls++; return qevalReply(HOLES_REPLY); });
  const list = await chain.holes(true);
  assert.equal(calls, 1);
  assert.equal(list.length, 2);
});

test("holes() reads a name the VM quoted the Go way (\\U…), a \\\\U left alone", async () => {
  const chain = makeChain();
  const reply = { ...HOLES_REPLY, holes: [{ id: "garden/1", name: "Hole \u{F0000} one" }, { id: "garden/2", name: "a\\U000f0000" }] };
  // Go writes a rune past U+FFFF it deems not printable as \U…, where JSON.stringify leaves it raw
  const raw = vmStr(JSON.stringify(reply)).replace("\u{F0000}", "\\U000f0000");
  assert.ok(raw.includes("Hole \\U000f0000 one"));
  setFetch(() => okReply(raw));
  const list = await chain.holes();
  assert.equal(list[0].name, "Hole \u{F0000} one");
  assert.equal(list[1].name, "a\\U000f0000"); // a backslash of the name's own, then a U: not an escape
});

test("state reads one hole's geometry", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes('HoleState("garden/1")'));
    return qevalReply(STATE_REPLY);
  });
  assert.equal((await chain.state("garden/1")).hole, "garden/1");
});

test("versions reads an alias's versions; a reply not shaped so is refused", async () => {
  const chain = makeChain(), alias = `${ADDR1}/mole-run`;
  const v = { id: `${alias}/v1`, v: 1, height: 9, by: ADDR1, sha: "ab", note: "", next: "" };
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes(`Versions("${alias}")`));
    return qevalReply({ version: 1, slot: alias, versions: [v] });
  });
  assert.deepEqual((await chain.versions(alias)).versions.map((x) => x.v), [1]);
  setFetch(() => qevalReply({ version: 1, slot: "", versions: [] }));
  assert.deepEqual((await chain.versions(alias)).versions, [], "none yet");
  setFetch(() => qevalReply({ version: 1, slot: alias, versions: [{ ...v, v: "1" }] }));
  await assert.rejects(chain.versions(alias), (e) => errorKind(e) === "chain");
});

test("state refuses a reply missing a required field", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply({ ...STATE_REPLY, cup: undefined }));
  await assert.rejects(chain.state("garden/1"), (e) => errorKind(e) === "chain");
});

test("simulateFrom returns one stroke's flight", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(SIM_FROM_REPLY));
  assert.equal((await chain.simulateFrom("garden/1", [0, 0], "0,1", 0, 1)).holed, true);
});

test("simulateFrom refuses an empty path with the engine's own sentence, not a generic one", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply({ ...SIM_FROM_REPLY, path: [] }));
  await assert.rejects(chain.simulateFrom("garden/1", [0, 0], "0,1", 0, 1), /answered without a path/);
});

test("simulateFrom rejects with the caller's own reason when its signal aborts first (not wrapped as 'down')", async () => {
  const chain = makeChain();
  setFetch((_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(reasonOf(init.signal)));
  }));
  const ac = new AbortController();
  const p = chain.simulateFrom("garden/1", [0, 0], "0,1", 0, 1, 5000, ac.signal);
  setTimeout(() => ac.abort(new Error("stale preview")), 10);
  await assert.rejects(p, (e) => {
    assert.equal((e as Error).message, "stale preview");
    assert.equal(errorKind(e), undefined); // the caller's own reason, not a ChainError
    return true;
  });
});

test("a stroke read that the node never answers times out and is tagged 'down'", async () => {
  const chain = makeChain();
  setFetch((_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(reasonOf(init.signal)));
  }));
  // ms is small; the node hangs, so the internal timeout fires it, twice: query() retries a "down" once
  await assert.rejects(chain.simulateFrom("garden/1", [0, 0], "0,1", 0, 1, 30), (e) => errorKind(e) === "down");
});

test("simulateRound: no period asks SimulateRound, a period asks SimulateRoundAt", async () => {
  const chain = makeChain();
  const seen: string[] = [];
  setFetch((url) => { seen.push(decoded(url).expr); return qevalReply(SIM_ROUND_REPLY); });
  await chain.simulateRound("garden/1", ["0,1"], null);
  await chain.simulateRound("garden/1", ["0,1"], 3);
  assert.ok(seen[0].includes("SimulateRound(") && !seen[0].includes("SimulateRoundAt("));
  assert.ok(seen[1].includes("SimulateRoundAt("));
});

test("replayRound reads a recorded round replayed in its own weather", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes("SimulateRoundIn("));
    return qevalReply(SIM_ROUND_REPLY);
  });
  assert.equal((await chain.replayRound("garden/1", ["0,1"], 3)).strokes, 3);
});

test("simulateCommit previews the next commit from an exact ball", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes("SimulateCommit("));
    return qevalReply(SIM_ROUND_REPLY);
  });
  assert.equal((await chain.simulateCommit("garden/1", [1, 1], 2, ["0,1"], 3)).period, 7);
});

test("period reads the chain's int64 clock tick, and rejects a reply that isn't one", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.equal(decoded(url).expr, "gno.land/r/gnogolf/golf/v2.Period()"); return rawReply("(42 int64)"); });
  assert.equal(await chain.period(), 42);

  setFetch(() => rawReply("(oops)"));
  await assert.rejects(chain.period(), (e) => {
    assert.match((e as Error).message, /period is not a number/);
    assert.equal(errorKind(e), "chain"); // refused, like the qeval family's shape failures
    return true;
  });
});

test("weather reads one hole's forecast for a period", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(WEATHER_REPLY));
  assert.deepEqual((await chain.weather("garden/1", 3)).zones, []);
});

test("extras clamps a negative stroke to 0 before asking", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes('Extras("garden/1", 0)'));
    return qevalReply(EXTRAS_REPLY);
  });
  await chain.extras("garden/1", -1);
});

test("extras: read once per hole version and stroke (the look-ahead and the next stroke ask the same), a failure asked again", async () => {
  const chain = makeChain();
  const asked: string[] = [];
  let down = false;
  setFetch((url) => {
    asked.push(decoded(url).expr.replace(/^.*Extras/, "Extras"));
    if (down) throw new Error("node down");
    return qevalReply(EXTRAS_REPLY);
  });
  // a timed hole's load (strokes 0..3), then three strokes each with its two ahead (as engine/extras.ts showExtras asks)
  await Promise.all([0, 1, 2, 3].map((k) => chain.extras("mines/8/v3", k)));
  for (const stroke of [0, 1, 2]) await Promise.all([stroke, stroke + 1, stroke + 2].map((k) => chain.extras("mines/8/v3", k)));
  assert.deepEqual(asked, [0, 1, 2, 3, 4].map((k) => `Extras("mines/8/v3", ${k})`), "each stroke once: 5 reads, not 13");
  // another version of the hole is another hole
  await chain.extras("mines/8/v4", 0);
  assert.equal(asked.length, 6);
  // a failed read is not kept: the next ask goes to the node again
  down = true;
  await assert.rejects(chain.extras("mines/8/v3", 9));
  const tried = asked.length;
  down = false;
  await chain.extras("mines/8/v3", 9);
  await chain.extras("mines/8/v3", 9);
  assert.equal(asked.length, tried + 1, "asked again once, then kept");
});

test("holeData: a version's data read once a visit (it never changes), an alias's each time, a failure asked again", async () => {
  const chain = makeChain();
  const asked: string[] = [];
  let down = false;
  setFetch((url) => {
    asked.push(decoded(url).expr.replace(/^.*HoleData/, "HoleData"));
    if (down) throw new Error("node down");
    return strReply("ab01");
  });
  const v1 = `${ADDR1}/lane/v1`, alias = `${ADDR1}/lane`;
  await Promise.all([chain.holeData(v1), chain.holeData(v1)]);
  assert.equal(await chain.holeData(v1), "ab01");
  assert.deepEqual(asked, [`HoleData("${v1}")`], "once, however many ask (the list, the meter, the load)");
  await chain.holeData(alias);
  await chain.holeData(alias);
  assert.equal(asked.length, 3, "an alias names the next version once one is published: read each time");
  await chain.holeData(`${ADDR1}/v3`);
  await chain.holeData(`${ADDR1}/v3`);
  assert.equal(asked.length, 3 + 2, "an alias whose slug looks like a version (\"v3\"): an alias, read each time");
  down = true;
  await assert.rejects(chain.holeData(`${ADDR1}/lane/v2`));
  const tried = asked.length;
  down = false;
  await chain.holeData(`${ADDR1}/lane/v2`);
  await chain.holeData(`${ADDR1}/lane/v2`);
  assert.equal(asked.length, tried + 1, "a failed read is not kept: asked again once, then kept");
});

test("blockTime: a block's time (ms) from its header; a node that does not have it, or does not answer, is down", async () => {
  const chain = makeChain();
  setFetch((url) => (assert.match(url, /\/blockchain\?minHeight=7&maxHeight=7$/), { result: { block_metas: [{ block_id: { hash: "h7" }, header: { height: "7", time: "2026-10-07T06:43:54.238331Z" } }] } }));
  assert.equal(await chain.blockTime(7), Date.parse("2026-10-07T06:43:54.238Z"));
  setFetch(() => ({ result: { block_metas: [] } }));
  await assert.rejects(chain.blockTime(7), (e: unknown) => errorKind(e) === "down");
  setFetch(() => { throw new Error("node down"); });
  await assert.rejects(chain.blockTime(7), (e: unknown) => errorKind(e) === "down");
});

test("genesis: the chain's first block's hash, read once (what tells a chain reseeded under the same id apart), a failure asked again", async () => {
  const chain = makeChain();
  let reads = 0, down = true;
  setFetch((url) => (reads++, assert.match(url, /\/blockchain\?minHeight=1&maxHeight=1$/), down ? { result: { block_metas: [] } } : { result: { block_metas: [{ block_id: { hash: "9oXA=" }, header: { height: "1", time: "2026-10-07T06:43:54Z" } }] } }));
  await assert.rejects(chain.genesis(), (e: unknown) => errorKind(e) === "down");
  down = false;
  assert.equal(await chain.genesis(), "9oXA=");
  assert.equal(await chain.genesis(), "9oXA=");
  assert.equal(reads, 2);
});

test("dayCandidates: DayCandidates' page as asked (after, limit), each row a hole with its alias and born; another shape refused", async () => {
  const chain = makeChain();
  const row = { id: `${ADDR1}/lane/v2`, name: "Lane", official: false, plays: 0, best: 0, proBest: 0, par: 3, world: "garden", order: 0, next: "", slot: `${ADDR1}/lane`, born: 7 };
  let reply: unknown = { version: 1, rows: [row], next: `${ADDR1}/lane` };
  setFetch((url) => (assert.equal(decoded(url).expr.replace(/^.*DayCandidates/, "DayCandidates"), `DayCandidates("g1x", 25)`), qevalReply(reply)));
  assert.deepEqual(await chain.dayCandidates("g1x", 25), reply);
  reply = { version: 1, rows: [{ ...row, born: "7" }], next: "" };
  await assert.rejects(chain.dayCandidates("g1x", 25), (e) => errorKind(e) === "chain");
});

test("courseLeaderboard defaults to assisted mode, and normalizes anything that isn't 'pro'", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes('CourseLeaderboard("assisted", 0, 10)')); return qevalReply(COURSE_BOARD_REPLY); });
  assert.equal((await chain.courseLeaderboard()).rows[0].player, ADDR1);
  await chain.courseLeaderboard(0, 10, "nonsense-mode"); // still "assisted": the handler above would throw on anything else
});

test("courseLeaderboard sends 'pro' through unchanged", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes('CourseLeaderboard("pro", 0, 10)')); return qevalReply({ ...COURSE_BOARD_REPLY, mode: "pro" }); });
  await chain.courseLeaderboard(0, 10, "pro");
});

test("bests truncates a player list to 50 names before sending it", async () => {
  const chain = makeChain();
  const many = Array.from({ length: 60 }, (_, i) => `p${i}`);
  setFetch((url) => {
    const m = decoded(url).expr.match(/Bests\("garden\/1", "assisted", "([^"]*)"\)/);
    assert.ok(m);
    const sent = m[1].split(",");
    assert.equal(sent.length, 50);
    assert.equal(sent[0], "p0");
    assert.ok(!sent.includes("p50")); // the 51st and on are dropped
    return qevalReply(BESTS_REPLY);
  });
  await chain.bests("garden/1", "assisted", many);
});

test("standings reads several players across the course", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes("Standings(")); return qevalReply(BOARD_REPLY); });
  assert.equal((await chain.standings("assisted", [ADDR1])).holes, 4);
});

test("rank reads one player's course placing", async () => {
  const chain = makeChain();
  setFetch((url) => {
    assert.ok(decoded(url).expr.includes(`Rank("assisted", address("${ADDR1}"))`));
    return qevalReply(RANK_REPLY);
  });
  assert.equal((await chain.rank("assisted", ADDR1)).rank, 2);
});

test("courseLeaderboard pages the whole course's ranking", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(COURSE_BOARD_REPLY));
  assert.equal((await chain.courseLeaderboard()).players, 20);
});

test("holeRank reads one player's place on a hole", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(HOLE_RANK_REPLY));
  assert.equal((await chain.holeRank("garden/1", "assisted", ADDR1)).rank, 1);
});

test("ghost reads a best with its round, null for none, and never asks for a bad address", async () => {
  const chain = makeChain();
  const asked: string[] = [];
  const GHOST = { version: 1, hole: "garden/1", mode: "pro", player: ADDR1, strokes: 2, period: 5912345, shots: "12.5000,6.2000,0;0.0000,1.0000,0" };
  let reply: unknown = GHOST;
  setFetch((url) => (asked.push(decoded(url).expr), qevalReply(reply)));
  assert.deepEqual(await chain.ghost("garden/1", "pro", ADDR1), GHOST);
  assert.match(asked[0], /Ghost\("garden\/1", "pro", address\("g1/);
  reply = null;
  assert.equal(await chain.ghost("garden/1", "pro", ADDR1), null);
  reply = { ...GHOST, strokes: 0 };
  await assert.rejects(chain.ghost("garden/1", "pro", ADDR1), (e) => errorKind(e) === "chain", "a best of 0 strokes is no best");
  reply = { ...GHOST, strokes: 1 };
  await assert.rejects(chain.ghost("garden/1", "pro", ADDR1), (e) => errorKind(e) === "chain", "one shot a stroke");
  reply = { ...GHOST, mode: "assisted" };
  assert.equal(await chain.ghost("garden/1", "pro", ADDR1), null, "not the mode asked for: none");
  assert.equal(await chain.ghost("garden/1", "pro", 'g1") + x'), null);
  assert.equal(asked.length, 5, "a bad address is never asked");
});

test("owner reads the realm's owner as an address, and refuses anything else", async () => {
  const chain = makeChain();
  setFetch(() => rawReply(`("${ADDR1}" .uverse.address)`));
  assert.equal(await chain.owner(), ADDR1);
  setFetch(() => rawReply(`("not an address" .uverse.address)`));
  await assert.rejects(chain.owner());
});

test("publishing and successor read the realm's state for a publish; anything else is refused", async () => {
  const chain = makeChain();
  setFetch((url) => (decoded(url).expr.includes("Publishing()") ? rawReply("(true bool)") : strReply("")));
  assert.equal(await chain.publishing(), true);
  assert.equal(await chain.successor(), "", "none set");
  setFetch(() => rawReply("(false bool)"));
  assert.equal(await chain.publishing(), false);
  setFetch(() => rawReply("(maybe bool)"));
  await assert.rejects(chain.publishing());
  setFetch(() => strReply("gno.land/r/x/golf/v3"));
  assert.equal(await chain.successor(), "gno.land/r/x/golf/v3");
  setFetch((url) => (assert.ok(decoded(url).expr.includes(`Current("${ADDR1}/lane")`)), strReply(`${ADDR1}/lane/v2`)));
  assert.equal(await chain.current(`${ADDR1}/lane`), `${ADDR1}/lane/v2`);
  // the records' realm beside the rules: who writes there now ("" paused), as render.gno's moved() reads it
  setFetch((url) => (assert.match(decoded(url).expr, /gno\.land\/r\/gnogolf\/store\.Writer\(\)/), strReply(chain.realm)));
  assert.equal(await chain.writer(), chain.realm);
});

test("holeLeaderboard pages one hole's board", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(HOLE_BOARD_REPLY));
  assert.equal((await chain.holeLeaderboard("garden/1")).finished, 8);
});

test("a board's rows carry the realm's names, and a name that is not a string is refused", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply({ ...HOLE_BOARD_REPLY, rows: [{ player: ADDR1, name: "ana", strokes: 3 }] }));
  assert.equal((await chain.holeLeaderboard("garden/1")).rows[0].name, "ana");
  setFetch(() => qevalReply({ ...COURSE_BOARD_REPLY, rows: [{ player: ADDR1, name: 7, strokes: 12, holes: 4, par: 11 }] }));
  await assert.rejects(chain.courseLeaderboard(), (e) => errorKind(e) === "chain");
});

test("a course standing says its par (its score against par ranks it): one without is refused", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply({ ...COURSE_BOARD_REPLY, rows: [{ player: ADDR1, strokes: 12, holes: 4 }] }));
  await assert.rejects(chain.courseLeaderboard(), (e) => errorKind(e) === "chain");
  setFetch(() => qevalReply({ mode: "assisted", player: ADDR1, rank: 2, of: 20, holes: 4, strokes: 12 }));
  await assert.rejects(chain.rank("assisted", ADDR1), (e) => errorKind(e) === "chain");
});

test("records pages one hole's best-by-player list", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes('Records("garden/1", "assisted", "", 100)')); return qevalReply(RECORDS_REPLY); });
  assert.equal((await chain.records("garden/1", "assisted")).rows[0].strokes, 3);
});

test("players pages the whole course's standings", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes('Players("assisted", "", 100)')); return qevalReply(PLAYERS_REPLY); });
  assert.equal((await chain.players("assisted")).rows[0].holes, 1);
});

test("round reads a player's round under way, is null when there is none, refuses a malformed one", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply(ROUND_REPLY));
  assert.equal((await chain.round("garden/1", ADDR1))!.strokes, 2);

  setFetch(() => qevalReply(null));
  assert.equal(await chain.round("garden/1", ADDR1), null); // none, holed (not kept) or Reset

  setFetch(() => qevalReply({ ...ROUND_REPLY, mode: undefined }));
  await assert.rejects(chain.round("garden/1", ADDR1), (e) => errorKind(e) === "chain");
});

test("resolveName short-circuits an invalid name, no network call", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.equal(await chain.resolveName("bad name!"), "");
});

test("resolveName resolves a registered name to its address, '' for none", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.includes("gno.land/r/sys/users.func()")); return strReply(ADDR1); });
  assert.equal(await chain.resolveName("nesquimo"), ADDR1);

  setFetch(() => strReply(""));
  assert.equal(await chain.resolveName("nobody"), "");
});

test("bestsOf: one read, each hole's bests (the hole read once for both modes); only the holes asked, strictly read; none for a bad address, no network call", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.equal((await chain.bestsOf(["garden/1/v1"], "not-an-address")).size, 0);
  setFetch((url) => { const x = decoded(url).expr; assert.ok(x.includes(`e := readHole(h); p, a := bestStrokes(bestOfPlayer(e, modeOf("pro"), "${ADDR1}")), bestStrokes(bestOfPlayer(e, modeOf("assisted"), "${ADDR1}"))`), x); return strReply("garden/1/v1 3 0\ngarden/2/v1 0 4\nnot/asked 2 2\n"); });
  assert.deepEqual([...(await chain.bestsOf(["garden/1/v1", "garden/2/v1"], ADDR1))], [["garden/1/v1", { pro: 3, assisted: 0 }], ["garden/2/v1", { pro: 0, assisted: 4 }]]);
  // a line not as written (no best, too many strokes, not a number, a field more) is dropped
  const odd = ["garden/1/v1 0 0", "garden/2/v1 61 0", "garden/3/v1 x 2", "garden/4/v1 -1 2", "garden/5/v1 02 2", "garden/6/v1 2 2 2", "garden/7/v1 2"];
  setFetch(() => strReply(odd.join("\n")));
  assert.equal((await chain.bestsOf(odd.map((l) => l.split(" ")[0]), ADDR1)).size, 0);
});

test("progressOf: one read of the whole course, a row a record, every field strictly read; none for a bad address, no network call", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.deepEqual(await chain.progressOf("not-an-address"), []);
  // two pages: the first ends with where the next starts, the second with none
  const asked: string[] = [];
  setFetch((url) => {
    const { expr } = decoded(url);
    asked.push(expr);
    assert.ok(expr.includes(`"${ADDR1}"`) && expr.includes("!copiesOf(id, m).Has(p)"), "the player, and never a copy");
    return strReply(asked.length === 1 ? "garden/1/v2 garden/1 garden 3 pro 2 65431 5969251 1\nnext garden/1/v2\n" : "island/3/v1 island/3 island 2 assisted 4 7 8 0\n");
  });
  assert.deepEqual(await chain.progressOf(ADDR1), [
    { id: "garden/1/v2", slot: "garden/1", world: "garden", par: 3, mode: "pro", strokes: 2, height: 65431, period: 5969251, top: true },
    { id: "island/3/v1", slot: "island/3", world: "island", par: 2, mode: "assisted", strokes: 4, height: 7, period: 8, top: false },
  ]);
  assert.equal(asked.length, 2);
  assert.ok(asked[1].includes('courseHoles.Iterate("garden/1/v2"'), "the next page from where the first stopped");
  // a row not as written (a mode, strokes past the rules, a slot, a world, a flag, a field less or more) is dropped
  const odd = ["garden/1/v1 garden/1 garden 3 fast 2 1 1 0", "garden/1/v1 garden/1 garden 3 pro 61 1 1 0", "garden/1/v1 Garden/1 garden 3 pro 2 1 1 0",
    "garden/1/v1 garden/1 gar-den 3 pro 2 1 1 0", "garden/1/v1 garden/1 garden 3 pro 2 1 1 2", "garden/1/v1 garden/1 garden 3 pro 2 1 1", "garden/1/v1 garden/1 garden 3 pro 2 1 1 0 x", "garden/1/v1 garden/1 garden 0 pro 2 1 1 0",
    "bad id garden/1 garden 3 pro 2 1 1 0", "garden/1/v1 garden/1 garden 3 pro 2 -1 1 0", "garden/1/v1 garden/1 garden 3 pro 2 1 x 0", "next not-an-id"];
  setFetch(() => strReply(odd.join("\n")));
  assert.deepEqual(await chain.progressOf(ADDR1), []);
});

test("recordsOf: one read, each record as the realm keeps it; only the players asked, every field strictly read", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.equal((await chain.recordsOf("garden/1/v1", "pro", ["nope"])).size, 0, "no address: no read");
  assert.equal((await chain.recordsOf("garden/1/v1", "pro", [])).size, 0);
  const sixty = Array.from({ length: 60 }, () => "1.0000,1.0000,0").join(";");
  const lines = [
    `${ADDR1} 2 84968 5969487 7.8750,9.5500,0;1.0000,2.0000,3`,
    `${ADDR2} 61 1 1 ${sixty};1.0000,1.0000,0`, // 61 strokes: past the rules
    `${ADDR3} 2 1 1 x`, // shots not as written
    `not-asked 2 1 1 0.0000,1.0000,0`,
  ];
  setFetch((url) => { const e = decoded(url).expr; assert.ok(e.includes(`e.bests(m).Get(p)`) && !e.includes("\n"), "one line"); return strReply(lines.join("\n") + "\n"); });
  assert.deepEqual([...(await chain.recordsOf("garden/1/v1", "pro", [ADDR1, ADDR2, ADDR3]))], [[ADDR1, { strokes: 2, height: 84968, period: 5969487, shots: "7.8750,9.5500,0;1.0000,2.0000,3" }]], "61 strokes, bad shots and a player not asked dropped");
});

test("recordsOf: the realm's own extremes read; anything else dropped", async () => {
  const chain = makeChain();
  const sixty = Array.from({ length: 60 }, (_, i) => `${i % 2 ? "-359.9999" : "359.9999"},10.0000,1023`).join(";");
  const ok = [`${ADDR1} 60 1 1 ${sixty}`, `${ADDR2} 1 7 -1 -0.0000,0.0001,0`];
  const bad = [
    `${ADDR3} 0 1 1 0.0000,1.0000,0`, // no strokes
    `${ADDR3} 060 1 1 0.0000,1.0000,0`, // a leading zero
    `${ADDR3} 2 1 1 0.0000,1.0000,0`, // fewer shots than strokes
    `${ADDR3} 1 1 1 +1.0000,1.0000,0`, // a sign the realm never writes
    `${ADDR3} 1 1 1 1.0000,1.0000,0 `, // a field more
    `${ADDR3} 1 x 1 1.0000,1.0000,0`, // a height not a number
  ];
  for (const line of bad) {
    setFetch(() => strReply(line + "\n"));
    assert.equal((await chain.recordsOf("garden/1/v1", "pro", [ADDR3])).size, 0, line);
  }
  setFetch(() => strReply(ok.join("\n") + "\n"));
  const got = await chain.recordsOf("garden/1/v1", "assisted", [ADDR1, ADDR2]);
  assert.equal(got.get(ADDR1)?.strokes, 60);
  assert.deepEqual(got.get(ADDR2), { strokes: 1, height: 7, period: -1, shots: "-0.0000,0.0001,0" });
  // 50 players a read: the 51st not asked
  const many = Array.from({ length: 51 }, (_, i) => "g1" + String(i).padStart(2, "0").replace(/\d/g, (d) => "acdefghjkl"[+d]) + "q".repeat(36));
  setFetch((url) => { assert.ok(!decoded(url).expr.includes(many[50]), "the 51st left out"); return strReply(""); });
  await chain.recordsOf("garden/1/v1", "pro", many);
});

test("boardRecords: a board's page with each row's record, in its order; next at a full page", async () => {
  const chain = makeChain();
  setFetch((url) => {
    const e = decoded(url).expr;
    assert.ok(e.includes("e.board(m).IterateByOffset(0, 3,") && !e.includes("\n"));
    return strReply(`${ADDR1} 2 10 5 1.0000,2.0000,0;3.0000,4.0000,0\n${ADDR2}\n${ADDR3} 1 11 5 5.0000,6.0000,0\n`);
  });
  const page = await chain.boardRecords("garden/1/v1", "pro", 0, 3);
  assert.deepEqual(page.rows.map(([p]) => p), [ADDR1, ADDR3], "a row with no record (none kept) is not a record");
  assert.equal(page.next, 3, "a full page: more may follow");
  setFetch(() => strReply(`${ADDR1} 1 1 1 1.0000,1.0000,0\n`));
  assert.equal((await chain.boardRecords("garden/1/v1", "pro", 3, 3)).next, 0, "a short page is the last");
  setFetch((url) => { assert.ok(decoded(url).expr.includes("IterateByOffset(0, 300,"), "300 a read at most"); return strReply(""); });
  await chain.boardRecords("garden/1/v1", "pro", -5, 9999);
});

test("nameOf short-circuits an invalid address, no network call; resolves a valid one", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.equal(await chain.nameOf("not-an-address"), "");

  setFetch(() => strReply("nesquimo"));
  assert.equal(await chain.nameOf(ADDR1), "nesquimo");
});

test("namesOf returns [] without a network call when every address is invalid", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.deepEqual(await chain.namesOf(["not-an-address"]), []);
});

test("namesOf resolves many addresses in one read, in order, '' for the unresolved", async () => {
  const chain = makeChain();
  setFetch((url) => {
    const { expr } = decoded(url);
    assert.ok(expr.includes(`address("${ADDR1}")`) && expr.includes(`address("${ADDR2}")`));
    return strReply("alice,,"); // ADDR1 resolves, ADDR2 doesn't; the invalid third address never went in
  });
  assert.deepEqual(await chain.namesOf([ADDR1, ADDR2, "not-an-address"]), [
    { player: ADDR1, name: "alice" },
    { player: ADDR2, name: "" },
  ]);
});

test("namesOf truncates to 100 addresses", async () => {
  const chain = makeChain();
  const many = Array.from({ length: 120 }, () => ADDR1);
  setFetch((url) => {
    const count = (decoded(url).expr.match(/address\(/g) || []).length;
    assert.equal(count, 100);
    return strReply("a,".repeat(100));
  });
  assert.equal((await chain.namesOf(many)).length, 100);
});

test("nameReg picks v0 when this chain runs it (onyx, mainnet)", async () => {
  const chain = makeChain();
  setFetch((url) => { assert.ok(decoded(url).expr.startsWith("gno.land/r/sys/namereg/v0.IsPaused()")); return rawReply("(false bool)"); });
  assert.equal(await chain.nameReg(), "gno.land/r/sys/namereg/v0");
});

test("nameReg falls back to v1 (pearl) when v0 isn't there, '' when neither is", async () => {
  const chain = makeChain();
  setFetch((url) => (decoded(url).expr.startsWith("gno.land/r/sys/namereg/v0") ? refusedReply("panic: unknown realm") : rawReply("(false bool)")));
  assert.equal(await chain.nameReg(), "gno.land/r/sys/namereg/v1");

  setFetch(() => refusedReply("panic: unknown realm"));
  assert.equal(await makeChain().nameReg(), "");
});

// one handler for every network call nameProblem makes, tunable per test
function nameProblemFetch({ reg = "gno.land/r/sys/namereg/v0", validate = "", taken = false, canonical = false } = {}): Handler {
  return (url) => {
    const { expr } = decoded(url);
    if (expr.includes(".IsPaused()")) return expr.startsWith(reg) ? rawReply("(false bool)") : refusedReply("panic: unknown realm");
    if (expr.includes("ValidateNymFormat")) return strReply(validate);
    if (expr.includes("IsNameTaken")) return rawReply(taken ? "(true bool)" : "(false bool)");
    if (expr.includes("IsCanonicalTaken")) return rawReply(canonical ? "(true bool)" : "(false bool)");
    throw new Error("unmocked nameProblem call: " + expr);
  };
}

test("nameProblem: no registrar on this chain", async () => {
  const chain = makeChain();
  setFetch(() => refusedReply("panic: unknown realm")); // both namereg candidates fail
  assert.equal(await chain.nameProblem("nesquimo"), "This chain has no name registrar.");
});

test("nameProblem: the page's own format guard, before the registrar's", async () => {
  const chain = makeChain();
  setFetch(nameProblemFetch());
  assert.equal(await chain.nameProblem("Bad Name!"), "Lowercase letters, digits and dashes only.");
});

test("nameProblem: the registrar's own format rule, its 'namereg: ' prefix stripped", async () => {
  const chain = makeChain();
  setFetch(nameProblemFetch({ validate: "namereg: too short" }));
  assert.equal(await chain.nameProblem("ab"), "too short");
});

test("nameProblem: a name already taken, or a lookalike of one, or free", async () => {
  const chain = makeChain();
  setFetch(nameProblemFetch({ taken: true }));
  assert.equal(await chain.nameProblem("nesquimo"), "That name is taken.");

  setFetch(nameProblemFetch({ canonical: true }));
  assert.equal(await chain.nameProblem("nesqu1mo"), "Too close to a name already taken.");

  setFetch(nameProblemFetch());
  assert.equal(await chain.nameProblem("nesquimo"), "");
});

test("a VM panic's own sentence is what the page shows, not the Go trace", async () => {
  const chain = makeChain();
  setFetch(() => refusedReply("panic: golf: too many shots in one commit\ngoroutine 1 [running]:\n..."));
  await assert.rejects(chain.state("garden/1"), (e) => {
    assert.equal(errorKind(e), "chain");
    assert.equal((e as Error).message, "golf: too many shots in one commit");
    return true;
  });
});

test("a refusal without the realm's own sentence falls back to the VM's raw Error", async () => {
  const chain = makeChain();
  setFetch(() => refusedReply("")); // no "panic:", no "golf:" sentence in the log
  await assert.rejects(chain.state("garden/1"), (e) => {
    assert.equal(errorKind(e), "chain");
    assert.equal((e as Error).message, "{}");
    return true;
  });
});

test("a reply with no ResponseBase at all is 'down', not 'chain'", async () => {
  const chain = makeChain();
  setFetch(() => noResponseReply());
  await assert.rejects(chain.state("garden/1"), (e) => errorKind(e) === "down");
});

test("a JSON-RPC-level error is the node refusing the request: tagged down", async () => {
  const chain = makeChain();
  setFetch(() => rpcErrorReply("bad request"));
  await assert.rejects(chain.state("garden/1"), (e) => {
    assert.equal(errorKind(e), "down");
    assert.equal((e as Error).message, "bad request");
    return true;
  });
});

test("unquote refuses a reply that isn't a quoted string", async () => {
  const chain = makeChain();
  setFetch(() => rawReply("(5 int64)")); // resolveName expects a string-typed print
  await assert.rejects(chain.resolveName("nesquimo"), (e) => errorKind(e) === "chain" && /is not a string/.test((e as Error).message));
});

test("an empty string, as the VM prints it — ( string) — reads as \"\"", async () => {
  const chain = makeChain();
  setFetch(() => rawReply("( string)"));
  assert.equal(await chain.resolveName("nobody"), "");
  assert.equal((await chain.bestsOf(["garden/1/v1"], ADDR1)).size, 0);
});

test("qeval refuses a string reply whose contents aren't JSON", async () => {
  const chain = makeChain();
  setFetch(() => strReply("not-json-at-all"));
  await assert.rejects(chain.state("garden/1"), (e) => errorKind(e) === "chain" && /is not JSON/.test((e as Error).message));
});

test("a not-ok HTTP reply is retried once, then succeeds", async () => {
  const chain = makeChain();
  let calls = 0;
  setFetch(() => { calls++; return calls === 1 ? { __status: 500 } : qevalReply(HOLES_REPLY); });
  const list = await chain.holes(true);
  assert.equal(calls, 2);
  assert.equal(list.length, 2);
});

test("a chain refusal is never retried, only 'down' is", async () => {
  const chain = makeChain();
  let calls = 0;
  setFetch(() => { calls++; return refusedReply("panic: golf: nope"); });
  await assert.rejects(chain.state("garden/1"));
  assert.equal(calls, 1);
});

test("a newer realm version warns once, then stays quiet", async () => {
  const chain = makeChain();
  setFetch(() => qevalReply({ ...WEATHER_REPLY, version: 2 }));
  const seen: unknown[][] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => { seen.push(a); };
  try {
    await chain.weather("garden/1", 1);
    await chain.weather("garden/1", 1);
  } finally {
    console.warn = orig;
  }
  assert.equal(seen.length, 1);
  assert.match(String(seen[0][0]), /version 2/);
});

test("txResult: what a transaction's calls returned, by its hash in base64 or hex; null for none; a failed one and a bad hash refused", async () => {
  const chain = makeChain();
  const hex = "ab".repeat(32), b64 = Buffer.from(hex, "hex").toString("base64");
  const data = Buffer.from('("holed in 3 strokes" string)\n\n').toString("base64");
  for (const hash of [b64, hex, "0x" + hex]) {
    setFetch((url) => { assert.ok(url.endsWith(`/tx?hash=0x${hex}`), url); return { result: { tx_result: { ResponseBase: { Data: data } } } }; });
    assert.equal(await chain.txResult(hash), '("holed in 3 strokes" string)\n\n');
  }
  setFetch(() => ({ error: { message: "tx not found" } }));
  assert.equal(await chain.txResult(hex), null);
  // a transaction that failed on the chain: its log, refused (nothing of it was kept)
  setFetch(() => ({ result: { tx_result: { ResponseBase: { Error: { "@type": "/std.InternalError" }, Log: "golf: this round's weather is over", Data: null } } } }));
  await assert.rejects(chain.txResult(hex), (e: unknown) => errorKind(e) === "chain" && /weather is over/.test((e as Error).message));
  // onyx's whole VM dump: the player reads the realm's sentence, the log stays on the error
  const dump = "msg:0,success:false,log:--= Error =--\nData: &errors.errorString{s:\"x\"}\nMsg Traces:\n    0  panic: golf: this round's weather is over\n--= /Error =--\n,events:[]";
  setFetch(() => ({ result: { tx_result: { ResponseBase: { Error: { "@type": "/vm.VMError" }, Log: dump } } } }));
  await assert.rejects(chain.txResult(hex), (e: unknown) => (e as Error).message === "golf: this round's weather is over" && (e as { log?: string }).log === dump);
  await assert.rejects(chain.txResult("nope"), /Not a transaction hash/);
  setFetch(() => ({ __status: 500 }));
  await assert.rejects(chain.txResult(hex), (e: unknown) => errorKind(e) === "down");
});

test("holesOf: one read of an author's own holes, newest first, each row strictly read; none for a bad address, no network call", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.deepEqual(await chain.holesOf("not-an-address"), []);
  const row = (slug: string, o: Record<string, unknown> = {}) => JSON.stringify({ id: `${ADDR1}/${slug}/v1`, name: "Dogleg", official: false, plays: 4, best: 2, proBest: 0, par: 3, world: "garden", order: 0, next: "", slot: `${ADDR1}/${slug}`, ...o });
  const lines = [
    row("dogleg"),
    row("odd", { id: `${ADDR2}/odd/v1` }), // another author's: never theirs
    row("odd", { plays: "4" }), // a number not a number
    row("odd", { official: true }), // a course hole is no author's
    row("odd", { name: 3 }),
    row("odd", { slot: `${ADDR1}/other` }), // a slot not its id's
    "{not json",
  ];
  setFetch((url) => {
    const e = decoded(url).expr;
    assert.ok(e.includes(`byAuthor.ReverseIterate("${ADDR1} ", "${ADDR1}!"`) && e.includes("holeRow(e)") && !e.includes("\n"), "the author's rows, one line");
    return strReply(lines.join("\n") + "\n");
  });
  assert.deepEqual(await chain.holesOf(ADDR1), [JSON.parse(row("dogleg"))]);
});

test("savedOn: one read of the rounds saved on holes (each player's best a mode, never a copy), every field strictly read; the holes with more said", async () => {
  const chain = makeChain();
  setFetch(() => { throw new Error("should not be called"); });
  assert.deepEqual(await chain.savedOn([]), { rows: [], more: new Set() });
  const id = `${ADDR1}/dogleg/v1`;
  const lines = [
    `${id} assisted ${ADDR2} 3 5969251`,
    `${id} pro ${ADDR3} 2 7`,
    `${id} fast ${ADDR2} 3 1`, // no such mode
    `${id} pro not-an-address 2 1`,
    `${id} pro ${ADDR2} 61 1`, // past the rules
    `${id} pro ${ADDR2} 02 1`,
    `${id} pro ${ADDR2} 2 x`,
    `${id} pro ${ADDR2} 2 1 x`, // a field more
    `${ADDR2}/not-asked/v1 pro ${ADDR2} 2 1`,
    `more ${id}`,
    `more ${ADDR2}/not-asked/v1`,
  ];
  setFetch((url) => {
    const e = decoded(url).expr;
    assert.ok(e.includes(`[]string{"${id}"}`) && e.includes("!e.copies(m).Has(p)") && !e.includes("\n"), "the holes asked, never a copy, one line");
    return strReply(lines.join("\n") + "\n");
  });
  assert.deepEqual(await chain.savedOn([id]), {
    rows: [{ id, mode: "assisted", player: ADDR2, strokes: 3, period: 5969251 }, { id, mode: "pro", player: ADDR3, strokes: 2, period: 7 }],
    more: new Set([id]),
  });
});

test("namePrice reads the registrar's registerPrice; unread it throws (never a 0 Register would refuse, fee paid); 0 with no registrar", async () => {
  setFetch((url) => (decoded(url).expr === "gno.land/r/sys/namereg/v0.registerPrice" ? rawReply("(1000000 int64)") : rawReply("(false bool)")));
  assert.equal(await makeChain().namePrice(), 1_000_000);
  setFetch((url) => (decoded(url).expr.endsWith(".registerPrice") ? refusedReply("name not declared: registerPrice") : rawReply("(false bool)")));
  await assert.rejects(makeChain().namePrice(), { message: NAME_PRICE_UNREAD });
  setFetch((url) => (decoded(url).expr.endsWith(".registerPrice") ? rawReply("(12 int)") : rawReply("(false bool)")));
  await assert.rejects(makeChain().namePrice(), { message: NAME_PRICE_UNREAD });
  setFetch(() => refusedReply("panic: unknown realm"));
  assert.equal(await makeChain().namePrice(), 0);
});

test("namePrice: kept as the params are (a win card reads it every hole), read again when asked fresh (as a name is signed)", async () => {
  const chain = makeChain();
  let price = 0, reads = 0;
  setFetch((url) => (decoded(url).expr.endsWith(".registerPrice") ? (reads++, rawReply(`(${price} int64)`)) : rawReply("(false bool)")));
  assert.equal(await chain.namePrice(), 0);
  price = 5;
  assert.equal(await chain.namePrice(), 0);
  assert.equal(reads, 1, "one read within the TTL");
  assert.equal(await chain.namePrice(true), 5);
  assert.equal(reads, 2);
  // an unread price is not kept: the next ask reads again
  setFetch((url) => (decoded(url).expr.endsWith(".registerPrice") ? (reads++, rawReply("nope")) : rawReply("(false bool)")));
  await assert.rejects(chain.namePrice(true), { message: NAME_PRICE_UNREAD });
  await assert.rejects(chain.namePrice(), { message: NAME_PRICE_UNREAD });
  assert.equal(reads, 4);
});

test("a realm not live on the chain (not deployed, or parked) is refused in words: package not found, with its path", async () => {
  setFetch(() => refusedReply("--= Error =--\nData: vm.InvalidPkgPathError{abciError:vm.abciError{}}\nMsg Traces:\n    0  /gnoroot/gno.land/pkg/sdk/vm/errors.go:89 - package not found: gno.land/r/gnogolf/golf/v2\nStack Trace:\n"));
  await assert.rejects(makeChain().period(), (e) => {
    assert.equal((e as Error).message, "package not found: gno.land/r/gnogolf/golf/v2");
    assert.equal(errorKind(e), "chain");
    return true;
  });
});

test("bootRetrySecs: a start that failed is tried again in 10 s, then 30 s, then every 5 minutes, not every 10 s forever", () => {
  assert.deepEqual([0, 1, 2, 3, 50].map(bootRetrySecs), [10, 30, 300, 300, 300]);
});
