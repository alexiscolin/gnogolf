// Adena, the gno.land browser wallet: who is playing, and signing a round.
// The page sends decisions, never outcomes: the chain re-runs every shot itself.

import { RULES, PKG_PATH, BYTE_PRICE, isAddress, isSlug, nameShape, errorKind, type Chain } from "./chain";
import { trackError } from "./analytics";
import { hostOf, isLoopback } from "./network";
import type { HoleState, Mode, Vec2, Zone } from "./types";

/** An Adena answer: its status, and a code, a type or a message when it failed. */
interface AdenaRes<T = unknown> {
  status: string;
  type?: string;
  code?: number;
  message?: string;
  data?: T;
}
interface Network {
  chainId: string;
  rpcUrl?: string;
  rpc_url?: string;
}
// a network's RPC, under either of the names Adena gives it
const rpcOf = (n: Network) => n.rpcUrl || n.rpc_url;
// Adena lists networks by name: its own gno.land networks' (adena-wallet resources/chains/chains.json)
const ADENA_NAMES: Readonly<Record<string, string>> = { "gnoland-1": "Mainnet", "onyx-1": "Onyx" };
/** A chain as a player finds it in Adena's list: "Mainnet (gnoland-1)", or its id for a network Adena does not name. */
export const adenaName = (chainId: string) => (ADENA_NAMES[chainId] ? `${ADENA_NAMES[chainId]} (${chainId})` : chainId);
/** A /vm.m_call message, as DoContract takes it. */
interface Call {
  type: "/vm.m_call";
  /** max_deposit: the most the call may lock as storage deposit ("600000ugnot"), the chain's default if none */
  value: { caller: string; send: string; pkg_path: string; func: string; args: string[]; max_deposit?: string };
}
/** A /bank.MsgSend message: coins from the player's account to another. */
interface Send {
  type: "/bank.MsgSend";
  value: { from_address: string; to_address: string; amount: string };
}
/** The part of Adena's injected API this page calls. */
export interface Adena {
  AddEstablish(name: string): Promise<AdenaRes>;
  GetAccount(): Promise<AdenaRes<{ address: string; chainId: string }>>;
  GetNetwork?(): Promise<AdenaRes<Network>>;
  SwitchNetwork(chainId: string): Promise<AdenaRes>;
  AddNetwork(n: { chainId: string; chainName: string; rpcUrl: string }): Promise<AdenaRes>;
  DoContract(tx: { messages: (Call | Send)[]; gasFee: number; gasWanted: number; memo: string; networkInfo?: { chainId: string; rpcUrl: string } }): Promise<AdenaRes<{ hash: string; height: number }>>;
  On?(event: "changedAccount" | "changedNetwork", fn: (...x: unknown[]) => void): void;
}
declare global {
  interface Window {
    adena?: Adena;
  }
}
/** A transaction Adena did not send. cancelled: the player said no. maybe: it failed without saying nothing went, so it may have landed. hash: the transaction's, when Adena gives it. */
export interface SendError extends Error {
  cancelled?: boolean;
  maybe?: boolean;
  hash?: string;
}
/** What the work model counts for a round, as the engine's snapshot has them. */
interface Work {
  walls?: number;
  pieces?: number;
  kind?: string;
  pts?: readonly number[];
  /** each stroke's work, the realm's SimulateFrom "work" */
  works?: readonly number[];
  /** the gas a commit spends before its shots, Weather()'s "gas"; 0 or none: not said */
  fixed?: number;
  /** each shot's share of setting the hole's pulses up */
  setup?: number;
}

const wallet = () => (typeof window !== "undefined" ? window.adena : undefined);

export const hasAdena = () => !!wallet();

// Adena's status codes worth telling apart
const CANCELLED = 4000, LOCKED = 2000, BUSY = 1001, NOT_CONNECTED = 1000;

/** What went wrong, in words a player can act on, and told to analytics. */
function why(res: AdenaRes | null | undefined, fallback: string) {
  const said = words(res, fallback);
  trackError("adena", said, { code: res && res.code, type: res && res.type, what: fallback });
  return said;
}
// Adena's codes for a transaction that never left it
const UNSENT = [CANCELLED, LOCKED, BUSY, NOT_CONNECTED];
function words(res: AdenaRes | null | undefined, fallback: string) {
  const code = res && res.code;
  if (code === CANCELLED) return "Cancelled in Adena — nothing was sent.";
  if (code === LOCKED) return "Adena is locked. Unlock it and try again.";
  if (code === BUSY) return "An Adena window is already open. Finish or close it first.";
  if (code === NOT_CONNECTED) return "Adena is not connected to this page yet.";
  return refusal(res) || (res && res.message) || fallback;
}
/** A refused transaction: the chain's own words where Adena passes them on, "" for none. */
function refusal(res: AdenaRes | null | undefined) {
  const d = res && (res.data as { error?: { message?: string } | string; log?: string } | undefined);
  // typeof null is "object": an error of null falls through to the log
  const chain = d && ((d.error && typeof d.error === "object" && d.error.message) || d.log || d.error);
  return typeof chain === "string" ? chain : "";
}

// the same address written the same way: Adena compares RPCs as strings
const norm = (u: string | null | undefined) => String(u || "").trim().replace(/\/+$/, "");
/** The local playground (scripts/try-local.sh): the page reads its own /rpc and the wallet signs on the node's raw port. */
const playground = () => process.env.NEXT_PUBLIC_PLAYGROUND === "1";
/** The node as a wallet reaches it. */
const walletNode = (rpc: string) => (playground() && process.env.NEXT_PUBLIC_WALLET_RPC) || rpc;
// a URL's host and port, so that localhost and 127.0.0.1 compare equal
const port = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace("localhost", "127.0.0.1")}:${x.port || (x.protocol === "https:" ? 443 : 80)}`;
  } catch {
    return String(u);
  }
};
/** Whether Adena's network n is this page's chain: its chain id, on any node of it (Adena's own gnoland-1 and onyx-1 are on onbloc's RPCs, not the page's).
 *  A local chain's id ("dev") is also Adena's built-in local network, another node: in the playground or on a loopback RPC the node must be this one. With no chain id from Adena, the node decides
 *  (null: n cannot say). With none from the page, only this very node is ours: never Adena's word for it. */
function ours(n: Network, chainId: string | null | undefined, rpc: string) {
  const url = rpcOf(n), node = url ? port(url) === port(walletNode(rpc)) : null;
  if (!chainId) return node === true;
  if (!n.chainId) return node;
  return n.chainId === chainId && ((!playground() && !isLoopback(hostOf(rpc))) || node !== false);
}
// Adena's answer to a switch to the network it is on already
const REDUNDANT = "REDUNDANT_CHANGE_REQUEST";

/** Puts Adena on this page's chain, adding the network if it has never seen it. Runs before every signature.
 *  Resolves with Adena's active network as checked (null when Adena cannot say it). */
async function ensureNetwork(a: Adena, { chainId, rpc, name = `gno.land (${chainId})` }: { chainId?: string | null; rpc: string; name?: string }) {
  // no chain id, no signature: Adena would sign on whatever network it has on
  if (!chainId) throw new Error("The chain's id is not known yet (is the node up?). Try again in a moment.");
  rpc = walletNode(rpc);
  const active = async () => {
    try {
      const n = await a.GetNetwork?.();
      return n && n.data ? n.data : null;
    } catch {
      return null;
    }
  };
  let now = await active();
  if (now && ours(now, chainId, rpc)) return now;
  let r = await a.SwitchNetwork(chainId);
  if (r.code === CANCELLED) throw new Error(why(r, "Adena did not switch network."));
  if (r.status !== "success" && r.type !== REDUNDANT) {
    const add = await a.AddNetwork({ chainId, chainName: name, rpcUrl: norm(rpc) });
    if (add.status !== "success" && add.type !== "NETWORK_ALREADY_EXISTS") throw new Error(why(add, "Adena did not add the network."));
    r = await a.SwitchNetwork(chainId);
    if (r.status !== "success" && r.type !== REDUNDANT)
      throw new Error(
        r.code === CANCELLED
          ? why(r, "Adena did not switch network.")
          : `Adena already has a network on ${norm(rpc)} under another chain id (left from before this chain was restarted), so it cannot add “${chainId}”. ` +
              `In Adena: Settings → Change Network → remove the custom network on ${norm(rpc)}, then save again — the game adds the right one.`
      );
  }
  now = await active();
  if (now && ours(now, chainId, rpc) === false)
    throw new Error(
      now.chainId && now.chainId !== chainId
        ? `Adena did not switch to “${chainId}”: it is still on “${now.chainId}”. Choose “${chainId}” in Adena and try again.`
        : `Adena switched to “${chainId}” but on ${norm(rpcOf(now))}, not ${norm(rpc)}. Edit that network's RPC in Adena to ${norm(rpc)}.`
    );
  return now;
}

/** Connects, and moves Adena onto the chain this page plays on. */
export async function connect({ chainId, rpc, name }: { chainId?: string | null; rpc: string; name?: string }) {
  const a = wallet();
  if (!a) throw new Error("Adena is not installed in this browser.");

  const est = await a.AddEstablish("Gnogolf");
  if (est.status !== "success" && est.type !== "ALREADY_CONNECTED") throw new Error(why(est, "Adena did not connect."));
  const acc = await a.GetAccount();
  if (acc.status !== "success") throw new Error(why(acc, "Adena did not share an account."));
  // a success without an account is no account
  const data = acc.data;
  if (!data || !isAddress(data.address)) throw new Error(why(acc, "Adena did not share an account."));
  const { address } = data;
  let on = data.chainId;

  if (chainId && on !== chainId) {
    await ensureNetwork(a, { chainId, rpc, name });
    on = chainId;
  }
  // the page's chain id, not Adena's: Adena's own always matches itself
  return { address, chainId: on, rpcOk: await onOurNode(rpc, chainId) };
}

/** true when Adena's active network is this page's chain (ours), false when it is another, null when it cannot say. */
export async function onOurNode(rpc: string | null | undefined, chainId?: string | null) {
  const a = wallet();
  if (!a || !a.GetNetwork || !rpc) return null;
  try {
    const n = await a.GetNetwork();
    return n && n.data ? ours(n.data, chainId, rpc) : null;
  } catch {
    return null;
  }
}

/** The account Adena already shares with this page, or null. No popup: a page Adena has not established with stays anonymous. */
export async function current() {
  const a = wallet();
  if (!a) return null;
  try {
    const acc = await a.GetAccount();
    return acc.status === "success" && acc.data && acc.data.address ? { address: acc.data.address, chainId: acc.data.chainId } : null;
  } catch {
    return null;
  }
}
/** The connected Adena account. */
export type Account = NonNullable<Awaited<ReturnType<typeof current>>>;

// Adena has no way to take a listener back: one pair is registered for the page, and subscribers come and go in a set.
const listeners = new Set<(...x: unknown[]) => void>();
let listening = false;
/** Follows the account and network chosen in Adena. */
export function onWalletChange(fn: (...x: unknown[]) => void) {
  const a = wallet();
  if (!a || !a.On) return () => {};
  if (!listening) {
    listening = true;
    const all = (...x: unknown[]) => listeners.forEach((f) => f(...x));
    a.On("changedAccount", all);
    a.On("changedNetwork", all);
  }
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

// A commit's work by the realm's own model (golf.gno newWork, next, add), computed here exactly.
// The realm takes the larger of the path's count and the work its physics did, as here.
const WORK = RULES.work;
// zones as the work model counts them: one piece each, and one per polygon edge
const piecesOf = (zs: readonly { poly?: readonly unknown[] }[]) => zs.reduce((n, z) => n + 1 + ((z.poly && z.poly.length) || 0), 0);
/** The board's walls, pieces and set-up as the work model counts them, the forecast's zones on top. A realm that does not say them: the hole's own and the pulses seen so far. */
export function boardWork(s: HoleState | null, seen: { walls: number; posts: number; pieces: number }, weather: readonly Zone[] = []) {
  if (!s) return { walls: 0, pieces: 0, setup: 0 };
  const w = s.work || {
    walls: s.walls.length + seen.walls,
    pieces: s.walls.length + s.posts.length + piecesOf(s.zones) + seen.pieces,
    setup: seen.walls * WORK.pulseWall + seen.posts * WORK.pulsePost,
  };
  return { walls: w.walls, pieces: w.pieces + piecesOf(weather), setup: w.setup };
}
// what every shot of a commit costs before its own: the shot and the walls
const baseOf = (c: Work) => WORK.shot + (c.walls || 0) * WORK.wall;
// a stroke of unknown length counts as the longest path the realm takes
const workOf = (c: Work, i: number) => {
  const base = baseOf(c);
  return Math.max(base + ((c.pts || [])[i] ?? RULES.maxPath) * (WORK.point + (c.pieces || 0) * WORK.piece), base + ((c.works || [])[i] || 0) * WORK.unit) + (c.setup || 0);
};

/** The commits a round is recorded in, [[from, to), …] from stroke start, cut by the same sums as the realm's work.next: no commit of the split is one the chain refuses. */
export function commitsOf(c: Work, n = (c.pts || []).length, start = 0) {
  const parts: [number, number][] = [];
  const base = baseOf(c);
  let from = start, spent = 0, most = 0;
  for (let i = start; i < n; i++) {
    const cap = Math.min(RULES.maxWork, Math.trunc((WORK.budget - (c.fixed || 0) - spent - base) / WORK.unit) - RULES.maxWorkStep - Math.trunc((c.setup || 0) / WORK.unit));
    const over = cap < 1 || (cap < RULES.maxWork && ((c.works || [])[i] || 0) > cap);
    if (i > from && (i - from >= RULES.maxShots || spent + most > WORK.budget || over)) (parts.push([from, i]), (from = i), (spent = most = 0));
    const w = workOf(c, i);
    spent += w;
    most = Math.max(most, w);
  }
  if (n > from) parts.push([from, n]);
  return parts;
}

/** The fee asked: the gas at the price, no more. The chain keeps the whole fee whatever the gas used (tm2 auth DeductFees, no refund),
 *  so a margin is GNOT lost; a price risen before the block refuses the tx unsent and unpaid. */
export const feeFor = (gasWanted: number, price: number) => Math.ceil(gasWanted * price);
/** The deposit asked to store bytes at price ugnot a byte, a tenth more: the chain takes what is really written. */
export const depositFor = (bytes: number, price: number) => Math.ceil(bytes * price * 1.1);
/** Ugnot rounded up to the hundredth of a GNOT: never under what the wallet may be asked. */
export const upToHundredth = (ugnot: number) => Math.ceil(ugnot / 1e4) * 1e4;
/** That figure in GNOT, as a bill says it: 124900 → "0.13". */
export const aboutGnot = (ugnot: number) => (upToHundredth(ugnot) / 1e6).toFixed(2);
/** Ugnot a gas, asked when the chain's price is not given. */
export const PRICE = 0.001;
// Gas for one commit, calibrated on gno_call simulate=true: the work model bounds the shots at 1.2x to 1.6x their measured gas.
// Adena simulates every tx with 2e9 gas at most: the ask stays under it.
export const MAX_GAS = 1_900_000_000;
export const PER_CALL = 30e6; // the call itself, a Reset with it too
// a Reset of its own: 14.7M with no round under way, 17.0M with one of 24 or 60 strokes (the most a round holds), on a local v1.8.1
// chain with the 90 holes published and their boards filled; half again over it, never simulated: the round it removes may be started
// after the page asked (another tab)
const RESET_GAS = 26e6;
// a round's last commit also stores its finish: 30M to 40M the work model leaves out
const FINISH = 40e6;
// without the realm's own figure: rain and a storm on the heaviest course holes, 193M and 204M measured
const FORECAST: Record<string, number> = { rain: 200e6, storm: 210e6 };
/** The gas one commit of these strokes should need. */
export function gasOf(c: Work, from = 0, to = (c.pts || []).length) {
  let g = PER_CALL + (c.fixed || FORECAST[c.kind || ""] || 0) + (c.pts?.length && to > from && to >= c.pts.length ? FINISH : 0);
  for (let i = from; i < to; i++) g += workOf(c, i);
  return Math.min(Math.ceil(g), MAX_GAS);
}
/** The gas a round of n strokes should need in all: each of its commits pays its own call and fixed gas. */
export const roundGas = (c: Work, n: number) => commitsOf(c, n).reduce((g, [from, to]) => g + gasOf(c, from, to), 0);

/** Why a round the chain replays otherwise cannot be saved. */
export const replayDiffers = (strokes: number | null, holed: boolean) =>
  `The chain's replay ended differently (${strokes ?? "?"} strokes, ${holed ? "holed" : "not holed"}): this hole moves between shots. Play it again to save.`;

/** The commits a round is recorded in, each accepted by the chain as a read before Adena opens. check resolves with the chain's answer for a commit: its "rest" is where the next starts. The chain's "commit the first N" wins over the model. */
async function splitRound(shots: readonly string[], check: (list: string[], from: number, ball: Vec2 | null | undefined) => Promise<{ rest?: Vec2; holed?: boolean; strokes?: number } | null | undefined>, c: Work = {}) {
  const out: [number, number][] = [];
  for (let from = 0, ball: Vec2 | null | undefined = null; from < shots.length; ) {
    let to = commitsOf(c, shots.length, from)[0][1], r;
    try {
      r = await check(shots.slice(from, to), from, ball);
    } catch (e) {
      const m = (e instanceof Error ? e.message : String(e)).match(/commit the first (\d+)/);
      if (!m) throw e;
      const n = Number(m[1]);
      if (!(n >= 1 && n < to - from)) throw new Error("Even one shot of this round is more than one transaction can replay. It cannot be saved.");
      to = from + n;
      r = await check(shots.slice(from, to), from, ball);
    }
    // strokes counts from the tee. Only the last commit may hole: a round holed sooner is not kept.
    if (!r || r.strokes !== to || !!r.holed !== (to === shots.length)) throw new Error(replayDiffers(r ? r.strokes ?? null : null, !!(r && r.holed)));
    out.push([from, to]);
    ball = r && r.rest;
    from = to;
  }
  return out;
}

/** A round's commits as the chain cuts them: a SimulateRound from the tee, then a SimulateCommit from where the one before leaves the ball. ms: each read's time limit. */
export function chainSplit(chain: Pick<Chain, "simulateRound" | "simulateCommit">, s: SaveRound & { id: string }, period: number, ms = 8000) {
  const hole = s.id, shots = s.shots || [];
  return splitRound(shots, (list, from, ball) => (from && ball ? chain.simulateCommit(hole, ball, from, list, period, ms) : chain.simulateRound(hole, list, s.period, ms)), s);
}

// nothing is sent to an empty package path
const NO_REGISTRAR = "This chain has no name registrar: no name can be taken here.";

/** A commit's call: PlayRoundPro for a pro round, PlayRoundAt in the period it was played in, PlayRound with none. */
const playOf = (mode: Mode, hole: string, shots: string, period: number | null | undefined): [string, string[]] =>
  mode === "pro" ? ["PlayRoundPro", [hole, shots, String(period)]] : period == null ? ["PlayRound", [hole, shots]] : ["PlayRoundAt", [hole, shots, String(period)]];

/** Signs one commit of this round. reset: a Reset first, in the same transaction, over a round left under way. named: a gno.land name taken in the same signature, so the round is ranked as it lands. */
export async function recordRound({ address, realm, hole, shots, gas, period, reset = false, mode = "assisted", price = PRICE, chainId, rpc, named }: {
  address: string; realm: string; hole: string; shots: readonly string[]; gas?: number; period?: number | null; reset?: boolean; mode?: Mode; price?: number; chainId?: string | null; rpc: string;
  /** pay: the ugnot Register asks (chain.namePrice); bests: claimGas's and claimDeposit's; storage: ugnot a byte */
  named?: { registrar: string; name: string; pay?: number; bests?: number | null; storage?: number } | null;
}) {
  if (named && !named.registrar) throw new Error(NO_REGISTRAR);
  // no balance gate here: Adena says when an account cannot pay, and the page warns beforehand
  // a pro round has its period: never a 0 the chain refuses
  if (mode === "pro" && period == null) throw new Error("This round has no weather period, so it cannot be saved. Play it again.");
  // the period signed is the whole number the chain checked
  if (period != null && !Number.isSafeInteger(period)) throw new Error("This round's weather period is not one the chain knows. Play it again.");
  return calls(
    address,
    [
      ...(named ? [[named.registrar, "Register", [named.name], named.pay] as const] : []),
      ...(reset ? [[realm, "Reset", [hole]] as const] : []),
      [realm, ...playOf(mode, hole, shots.join(";"), period)],
      ...(named ? [[realm, "Claim", []] as const] : []),
    ],
    Math.min((gas || MAX_GAS) + (named ? nameGas(named.bests) : 0), MAX_GAS),
    price, chainId, rpc, "The transaction was not sent.", named ? `${claimDeposit(named.bests, named.storage)}ugnot` : "",
  );
}

/** One transaction from the connected account. Adena simulates it and sets the final fee: gasWanted at price is a starting point. */
export async function send(messages: (Call | Send)[], gasWanted: number, price: number, chainId: string | null | undefined, rpc: string, failed: string, memo = "gnogolf") {
  const a = wallet();
  if (!a) throw new Error("Adena is not installed in this browser.");
  const on = await ensureNetwork(a, { chainId, rpc });
  // The chain is pinned: with no networkInfo, Adena signs on whatever network is active when its popup shows
  // (approve-transaction-main, Adena 1.24), which the player may change meanwhile. Pinned on Adena's own RPC
  // for this chain, as it reported it (compared as a string), so Adena does not move to another node; in the
  // playground on the page's node, Adena's own "dev" being another.
  const rpcUrl = playground() ? norm(walletNode(rpc)) : on && rpcOf(on);
  const res = await a.DoContract({
    messages,
    gasFee: feeFor(gasWanted, price),
    gasWanted,
    memo,
    ...(chainId && rpcUrl ? { networkInfo: { chainId, rpcUrl } } : {}),
  });
  if (res.status !== "success") {
    const e: SendError = new Error(why(res, failed));
    e.cancelled = res.code === CANCELLED;
    e.maybe = !UNSENT.some((c) => c === res.code) && !refusal(res);
    const hash = res.data && (res.data as { hash?: unknown }).hash;
    if (typeof hash === "string" && hash) e.hash = hash;
    throw e;
  }
  return res.data ?? null;
}

/** One transaction of plain calls from the connected account, each with the ugnot it sends, if any. maxDeposit caps each call's storage deposit ("600000ugnot"). */
const calls = (address: string, list: readonly (readonly [string, string, readonly string[], number?])[], gasWanted: number, price: number, chainId: string | null | undefined, rpc: string, failed: string, maxDeposit = "") =>
  send(list.map(([pkg_path, func, args, pay]): Call => ({ type: "/vm.m_call", value: { caller: address, send: pay ? `${pay}ugnot` : "", pkg_path, func, args: [...args], ...(maxDeposit && { max_deposit: maxDeposit }) } })), gasWanted, price, chainId, rpc, failed);

// A gnokey transaction's gas is asked from a simulation on the page's node (.app/simulate), as gnokey's own -simulate
// would: the chain keeps a gnokey fee whole, so a guess pays its margin, and one short of the gas fails and pays all.
// For a call the chain checks no signature there (only code-carrying messages: tm2 auth RequireSigForSimulate), so the
// page sends an unsigned one: the account's public key comes from the chain, which has it once the account has sent a
// transaction. The bytes are amino's binary form (protobuf), its canonical one: the chain refuses any other. An int64 is a
// zigzag varint there (protobuf's sint64): 2n for n >= 0.
/** A call as simulated: its package, function, args, and the ugnot it sends. */
export type SimCall = readonly [pkg: string, func: string, args: readonly string[], send?: number];
const uvarint = (n: number) => {
  const b: number[] = [];
  for (; n >= 128; n = Math.floor(n / 128)) b.push((n % 128) + 128);
  return [...b, n];
};
const utf8 = new TextEncoder();
// field k of length-delimited bytes; an empty one is left out unless keep (a repeated string's element)
const lenField = (k: number, v: readonly number[] | string, keep = false): number[] => {
  const b = typeof v === "string" ? [...utf8.encode(v)] : v;
  return b.length || keep ? [(k << 3) | 2, ...uvarint(b.length), ...b] : [];
};
/** A transaction of these calls from caller, amino-encoded: gas wanted gas, a fee of 1ugnot, one signature of zeros and no public key (std.Tx, vm.MsgCall). */
export const simTx = (caller: string, list: readonly SimCall[], gas = MAX_GAS) =>
  Uint8Array.from([
    ...list.flatMap(([pkg, func, args, send]) =>
      lenField(1, [...lenField(1, "/vm.m_call"), ...lenField(2, [...lenField(1, caller), ...lenField(2, send ? `${send}ugnot` : ""), ...lenField(4, pkg), ...lenField(5, func), ...args.flatMap((a) => lenField(6, a, true))])])),
    ...lenField(2, [8, ...uvarint(2 * gas), ...lenField(2, "1ugnot")]),
    ...lenField(3, lenField(2, new Array<number>(64).fill(0))),
  ]);
// the fields of a protobuf message, in order, each its number and a varint's value or a length-delimited field's bytes
function pairsOf(b: Uint8Array) {
  const m: [number, number | Uint8Array][] = [];
  let i = 0;
  const v = () => {
    let n = 0;
    for (let mul = 1; i < b.length; mul *= 128) {
      const x = b[i++];
      n += (x & 127) * mul;
      if (x < 128) return n;
    }
    throw new Error("A simulation's answer was cut short.");
  };
  while (i < b.length) {
    const t = v(), k = Math.floor(t / 8);
    if (t % 8 === 0) m.push([k, v()]);
    else if (t % 8 === 2) {
      const n = v();
      m.push([k, b.subarray(i, (i += n))]);
    } else throw new Error("A simulation's answer is not one this page reads.");
  }
  return m;
}
/** The fields of a protobuf message, the last of each number. */
export const fieldsOf = (b: Uint8Array) => new Map(pairsOf(b));
const DEPOSIT_EVENT = "/tm.StorageDepositEvent";
/** A simulation's answer (sdk.Result: its ResponseBase, GasWanted, GasUsed): the gas it used, the bytes its storage deposits lock (the
 *  StorageDepositEvents' bytes_delta, summed: what the chain will charge at its storage price, the deposit's cap held against it), and
 *  the chain's log when it failed (ResponseBase.Error set). */
export function simResult(b: Uint8Array) {
  const top = fieldsOf(b), rb = top.get(1), base = rb instanceof Uint8Array ? pairsOf(rb) : [];
  const get = (k: number) => base.findLast(([n]) => n === k)?.[1], log = get(4), gas = top.get(3);
  let bytes = 0;
  for (const [k, ev] of base) {
    if (k !== 3 || !(ev instanceof Uint8Array)) continue; // (an event: an Any, its type and its value)
    const any = fieldsOf(ev), type = any.get(1), value = any.get(2);
    if (type instanceof Uint8Array && new TextDecoder().decode(type) === DEPOSIT_EVENT && value instanceof Uint8Array) {
      const d = fieldsOf(value).get(1);
      if (typeof d === "number") bytes += d / 2; // (zigzag: a lock is never negative)
    }
  }
  return { gas: typeof gas === "number" ? gas / 2 : 0, bytes, failed: get(1) !== undefined, log: log instanceof Uint8Array ? new TextDecoder().decode(log) : "" }; // (zigzag, never negative)
}
/** The gas these calls from caller use in one transaction as the chain stands now. Throws when the chain refuses them, for an account that never sent a transaction (no public key to check), and when the node does not answer. */
export const simGas = async (chain: Pick<Chain, "simulate">, caller: string, list: readonly SimCall[]) => (await simCost(chain, caller, list)).gas;
/** simGas, with the bytes the calls' storage deposits lock. */
export async function simCost(chain: Pick<Chain, "simulate">, caller: string, list: readonly SimCall[]) {
  const r = simResult(await chain.simulate(simTx(caller, list)));
  if (r.failed || !(r.gas > 0)) throw new Error(r.log || "The chain refused the transaction.");
  return { gas: r.gas, bytes: r.bytes };
}
// what others may add before it lands: a leaf of a shared tree split by another's row, a board grown (SIM_ROOM, and a tenth)
const SIM_ROOM = 10e6;
/** The gas asked for a transaction a simulation measured at used. */
const simmed = (used: number | null | undefined): used is number => !!used && used > 0 && used < Infinity;
export const simAsk = (used: number) => Math.min(Math.ceil(((used * 11) / 10 + SIM_ROOM) / 1e6) * 1e6, MAX_GAS);

/** Whether PublishMine's realm, slug, data and deposit are of the shapes the chain takes. */
export const publishArgs = ({ realm, slug, hex, deposit }: { realm: string; slug: string; hex: string; deposit: number }) =>
  PKG_PATH.test(realm) && isSlug(slug) && /^(?:[0-9a-f]{2})+$/.test(hex) && Number.isSafeInteger(deposit) && deposit >= 0;

/** Publishes a hole from the Builder: golf's PublishMine at the gas and deposit the bill showed, the deposit capped at it. Refused before Adena opens for a slug, data or realm not of their shape. */
export function publishHole({ address, realm, slug, hex, note, gas, deposit, price = PRICE, chainId, rpc }: {
  address: string; realm: string; slug: string; hex: string; note: string; gas: number; deposit: number; price?: number; chainId?: string | null; rpc: string;
}) {
  if (!publishArgs({ realm, slug, hex, deposit })) {
    return Promise.reject(new Error("The hole was not published: its address or data is not one the chain takes."));
  }
  return calls(address, [[realm, "PublishMine", [slug, hex, note]]], Math.min(gas, MAX_GAS), price, chainId, rpc, "The hole was not published.", `${deposit}ugnot`);
}

// a bank send is a few hundred thousand gas: asked with room, Adena sets the final fee
const TIP_GAS = 2_000_000;
export const TIPS = [1, 5, 10] as const; // the GNOT a tip can be
/** A tip: GNOT sent from the player's account to the realm's owner. No contract. */
export async function sendTip({ from, to, gnot, price, chainId, rpc }: { from: string; to: string; gnot: number; price: number; chainId?: string | null; rpc: string }) {
  if (!isAddress(from) || !isAddress(to) || !TIPS.some((t) => t === gnot)) throw new Error("Nothing to send.");
  return send([{ type: "/bank.MsgSend", value: { from_address: from, to_address: to, amount: `${gnot * 1e6}ugnot` } }], TIP_GAS, price, chainId, rpc, "The tip was not sent.", "gnogolf tip");
}

// Claim walks the course's 90 slots, looks the player up in each hole's bests in both modes (180 reads of a shared tree,
// whatever the player holds), and seats each best kept unnamed: the board's leaves read and written, the player's
// course standing summed. So its gas grows with the player's bests and with how full the trees are (log32 past a leaf a
// board). The page simulates it (simGas) wherever it can; this formula is for when it cannot (no address, an account
// with no transaction yet, a node that refuses). On a local v1.8.1 chain, the 90 holes published and 58 of them played
// by 50 to 1,000 players a board (5,000 bests): 110.6M with 1 best, 133.1M with 4, 147.0M with 6, 175.7M with 10,
// 305.1M with 29, 690.9M with 115. Asked at 1.5x to 1.9x of those. Register: 26.1M to 46.4M over 1,000 names in a row.
// On a full chain (64 series, 90 holes, 54,360 bests): 179.0M with no best, 1,291M with 180 (116,561 bytes stored).
// ponytail: measured on boards of up to 1,000 players and 54,360 bests; re-measure when the live chain passes them.
const CLAIM_BASE = 200e6, CLAIM_PER_BEST = 10e6, REGISTER_GAS = 70e6;
// when the player's bests are not known: a whole course of 90 holes, in both modes
const MOST_BESTS = 180;
/** The gas golf's Claim is asked for a player with bests on that many course holes, both modes counted (Rank's holes, summed); the most a course holds when not known. */
export const claimGas = (bests?: number | null) =>
  Math.min(CLAIM_BASE + CLAIM_PER_BEST * (Number.isSafeInteger(bests) && (bests as number) >= 0 ? (bests as number) : MOST_BESTS), MAX_GAS);
/** The gas a name taken with a save adds: Register's and Claim's. */
export const nameGas = (bests?: number | null) => Math.min(REGISTER_GAS + claimGas(bests), MAX_GAS);
// Bytes stored: Register 3,366 to 3,628; Claim 620 a mode with a best plus 504 a best on small boards, 116,561 for 180 bests
// (648 a best) on the full chain: asked with room.
const REGISTER_BYTES = 3_700, CLAIM_MODE_BYTES = 700, CLAIM_BEST_BYTES = 750;
/** The bytes a name taken with a save stores: Register's, and Claim's a mode with a best plus a best. holes: the player's bests per mode, this save's counted in. */
export const nameBytes = (holes: readonly number[]) => REGISTER_BYTES + holes.reduce((b, n) => b + (n > 0 ? CLAIM_MODE_BYTES + CLAIM_BEST_BYTES * n : 0), 0);
/** The ugnot a Claim's storage deposit (Register's with it) is capped at: its bytes for bests in both modes (a whole course's when not known),
 *  with the shop's margin (gnomes/tx.ts capOf). storage: ugnot a byte. */
export const claimDeposit = (bests?: number | null, storage = BYTE_PRICE) => {
  const n = Number.isSafeInteger(bests) && (bests as number) >= 0 ? (bests as number) : MOST_BESTS;
  return Math.ceil((Math.ceil((REGISTER_BYTES + 2 * CLAIM_MODE_BYTES + CLAIM_BEST_BYTES * n) * 1.1) + 15_000) * storage);
};

/** Takes a gno.land name for the connected account and ranks the rounds saved without one: one transaction, two calls. Only a direct call registers, which a message of this transaction is.
 *  used: the gas the same two calls used in a simulation (simGas), else nameGas(bests). */
export const registerName = ({ address, registrar, realm, name, pay = 0, used, bests, price = PRICE, storage, chainId, rpc }: {
  address: string; registrar: string; realm: string; name: string; /** the ugnot Register asks (chain.namePrice) */ pay?: number; used?: number | null; bests?: number | null; price?: number; storage?: number; chainId?: string | null; rpc: string;
}) =>
  registrar
    ? calls(address, [[registrar, "Register", [name], pay], [realm, "Claim", []]], simmed(used) ? simAsk(used) : nameGas(bests), price, chainId, rpc, "The name was not registered.", `${claimDeposit(bests, storage)}ugnot`)
    : Promise.reject(new Error(NO_REGISTRAR));

/** Ranks the rounds a player saved before they had a name (golf's Claim). used: Claim's in a simulation (simGas), else claimGas(bests). */
export const claimRounds = ({ address, realm, used, bests, price = PRICE, storage, chainId, rpc }: { address: string; realm: string; used?: number | null; bests?: number | null; price?: number; storage?: number; chainId?: string | null; rpc: string }) =>
  calls(address, [[realm, "Claim", []]], simmed(used) ? simAsk(used) : claimGas(bests), price, chainId, rpc, "Your rounds were not ranked.", `${claimDeposit(bests, storage)}ugnot`);

// A community hole's data may be as large as the format allows: 115M to decode the largest.
// gnokey does not simulate first, so it asks that much more when the realm's figure is missing.
const DECODE_MAX = 115e6;
/** A holed round as gnokeyPlan reads it: the engine's snapshot. */
interface SaveRound extends Work {
  id: string | null;
  /** false: a community hole, of any size */
  official?: boolean;
  name?: string;
  shots?: readonly string[];
  period?: number | null;
  roundMode?: Mode | null;
}
// A gnokey paste goes into a shell: nothing the chain or the page's link says goes in unchecked.
/** Where the gnokey panel keeps the key's address, typed once. The Builder knows its author by it too. */
export const GNOKEY_ADDR_KEY = "gnogolf.gnokey.addr";
// an RPC as a command may carry it, "" for anything else
const remoteOf = (rpc: string) => (/^https?:\/\/[\w.:[\]-]+(\/[\w./-]*)?$/.test(norm(rpc)) ? norm(rpc) : "");
/** The end of every command: this chain's id and RPC, a placeholder for anything not of their shape, then the key's name. */
export function gnokeyOn(chainId: string | null | undefined, rpc: string, key = "<your-key-name>") {
  const chain = chainId && /^[\w.-]{1,64}$/.test(chainId) ? chainId : "<chain-id>";
  return `-broadcast -chainid ${chain} -remote ${remoteOf(walletNode(rpc)) || "<rpc-url>"} ${key}`;
}
/** One plain gnokey maketx call at gas, its fee as Adena's ask. on: gnokeyOn's. send: ugnot with it. maxDeposit: its storage deposit's cap, in ugnot. */
export const gnokeyCall = (pkg: string, func: string, args: readonly string[], gas: number, price: number, on: string, send = 0, maxDeposit?: number) =>
  `gnokey maketx call -pkgpath ${pkg} -func ${func}${args.map((a) => ` -args ${a}`).join("")}${send ? ` -send ${send}ugnot` : ""} -gas-fee ${feeFor(gas, price)}ugnot -gas-wanted ${gas}${maxDeposit === undefined ? "" : ` -max-deposit ${maxDeposit}ugnot`} ${on}`;

/** A save's gnokey calls, as gnokeyPlan sends them and simGas simulates them: a Reset, then one call per commit, each with the gas the model asks
 *  (a Reset's own, a commit's gasOf). parts: the chain's cut, the model's when none. null for a round that cannot be saved, or not of its shape. */
export function saveCalls(s: SaveRound, realm: string, checked?: readonly (readonly [number, number])[] | null): { calls: SimCall[]; gas: number[] } | null {
  const shots = s.shots || [], mode = s.roundMode || "assisted";
  if (!shots.length) return null;
  if (mode === "pro" && s.period == null) return null; // a pro round has its period, or it cannot be saved
  // pasted into a shell: a shot is digits, a sign, dots and commas, and nothing else goes in
  if (s.period != null && !Number.isSafeInteger(s.period)) return null;
  if (!/^[\w./-]{1,128}$/.test(String(s.id)) || !PKG_PATH.test(realm) || !shots.every((x) => /^[\d.,-]+$/.test(x))) return null;
  const hole = String(s.id);
  // the chain's own cut when it was asked, the work model's otherwise
  const parts = checked && checked.length ? checked : commitsOf(s, shots.length);
  const calls: SimCall[] = [[realm, "Reset", [hole]], ...parts.map(([from, to]): SimCall => [realm, ...playOf(mode, hole, shots.slice(from, to).join(";"), s.period)])];
  const gas = [RESET_GAS, ...parts.map(([from, to]) => Math.min(gasOf(s, from, to) + (s.official === false && !s.fixed ? DECODE_MAX : 0), MAX_GAS))];
  return { calls, gas };
}

/** The same save for gnokey: one maketx call per commit, after a Reset of its own, always: a round of the key's left under way on the hole (a paste
 *  stopped between commits, another tab, a Launch on gnoweb, started after this page read the chain) would otherwise go on from where it lies.
 *  used: saveSims', the gas saveCalls' first k + 1 calls used simulated in one transaction: it bounds what commit k uses in a transaction of its
 *  own (whatever an earlier call loaded was paid there), so each commit asks the least of its model's gas and simAsk of it. The Reset asks its
 *  own: what it costs depends on a round that may be started after the simulation. */
export function gnokeyPlan(s: SaveRound, { realm, price = PRICE, chainId, rpc, parts, used }: { realm: string; price?: number; chainId?: string | null; rpc: string; parts?: readonly (readonly [number, number])[] | null; used?: readonly number[] | null }) {
  const plan = saveCalls(s, realm, parts);
  if (!plan) return [];
  const on = gnokeyOn(chainId, rpc), sim = used && used.length === plan.calls.length ? used : null;
  return plan.calls.map(([pkg, func, args], k) => {
    const gas = sim && k ? Math.min(plan.gas[k], simAsk(sim[k])) : plan.gas[k];
    // the shots are quoted: ";" ends a shell command
    return gnokeyCall(pkg, func, args.map((a, i) => (k && i === 1 ? `'${a}'` : a)), gas, price, on);
  });
}
/** gnokeyPlan's used: saveCalls' first k + 1 calls from caller simulated in one transaction, for each commit k (0 for the Reset, not simulated). */
export async function saveSims(chain: Pick<Chain, "simulate">, caller: string, calls: readonly SimCall[]) {
  const used = [0];
  for (let k = 1; k < calls.length; k++) used.push(await simGas(chain, caller, calls.slice(0, k + 1)));
  return used;
}

/** What a save's paste runs first: the chain's Period() asked, and a round whose weather is over stops there, nothing sent. A chain that does not answer lets it go on. "" for a round with no period, or an RPC or realm not of their shape. */
export function gnokeyLate(period: number | null | undefined, { realm, rpc }: { realm: string; rpc: string }) {
  const remote = remoteOf(rpc);
  if (period == null || !Number.isSafeInteger(period) || !remote || !PKG_PATH.test(realm)) return "";
  return [
    `now=$(gnokey query vm/qeval -data '${realm}.Period()' -remote ${remote} 2>/dev/null | sed -n 's/^data: (\\([0-9]*\\) int64)$/\\1/p')`,
    `if [ -n "$now" ] && [ "$now" -gt ${period + 1} ]; then echo "Gnogolf: too late, this round's weather is over: nothing was sent. Play the hole again to save it." >&2; exit 1; fi`,
  ].join("\n");
}

/** gnokeyPlan's commands as one paste for bash or zsh: a subshell that stops at the first failure. Its send prints gnokey's output as it comes, and sends again a block later when the node refused the account's sequence. first: run before them. */
export function gnokeyPaste(plan: readonly string[], who: string, first = "") {
  const send = [
    "send() {",
    "  for try in 1 2 3; do",
    '    out=$("$@" 2>&1 | tee >(cat >&2))',
    "    if printf '%s\\n' \"$out\" | grep -q '^OK!'; then return 0; fi",
    "    printf '%s\\n' \"$out\" | grep -q 'signature verification failed' || return 1",
    '    echo "Gnogolf: the node had not taken the one before yet: sent again in a block (your password again)" >&2',
    "    sleep 6",
    "  done",
    "  return 1",
    "}",
  ].join("\n");
  const body = plan
    .map((command, k) => `echo "Gnogolf: transaction ${k + 1} of ${plan.length}"\nsend ${command.replace("<your-key-name>", () => who)}`)
    .join("\n\n");
  return `(\nset -e\n${send}\n\n${first ? `${first}\n\n` : ""}${body}\n)`;
}

/** Where a gnokey paste goes: this chain, at its gas price. */
export interface GnokeyAt { price?: number; chainId?: string | null; rpc: string }
/** Whether a simulation failed for want of gas: at MAX_GAS, what no transaction the page offers can hold. */
export const outOfGas = (e: unknown) => /exceeds tx's gas wanted|out of gas/i.test(e instanceof Error ? e.message : String(e));
/** The gas a gnokey Claim asks: a simulation's (used: the gas a transaction holding the Claim used, simGas's), else claimGas(bests).
 *  Infinity for used Infinity (outOfGas): no Claim then, the bests ranking at their next finish one by one. */
export const claimAsk = (used: number | null | undefined, bests?: number | null) => (used === Infinity ? Infinity : simmed(used) ? simAsk(used) : claimGas(bests));
/** A name taken with gnokey: Register, then golf's Claim, a transaction each. name: whole ("nym-…"); used and bests: claimAsk's (Register and Claim simulated in one
 *  transaction: the Claim alone uses less, Register's own reads and writes being in it); Register alone when no Claim fits a transaction, and when
 *  neither is known (no key's address): a Claim then would ask a whole course's gas (1.9e9, its fee kept whole) for what is mostly under 0.2e9.
 *  [] for a name or a registrar not of their shape. */
export function gnokeyName({ registrar, realm, name, pay = 0, used, bests, storage, price = PRICE, chainId, rpc }: GnokeyAt & { registrar: string; realm: string; name: string; pay?: number; used?: number | null; bests?: number | null; storage?: number }) {
  if (!PKG_PATH.test(registrar) || !PKG_PATH.test(realm) || !nameShape(name) || !Number.isSafeInteger(pay) || pay < 0) return [];
  const sized = used === Infinity || simmed(used) || (Number.isSafeInteger(bests) && (bests as number) >= 0);
  const on = gnokeyOn(chainId, rpc), claim = sized ? claimAsk(used, bests) : Infinity, reg = gnokeyCall(registrar, "Register", [`'${name}'`], REGISTER_GAS, price, on, pay);
  return claim === Infinity ? [reg] : [reg, gnokeyCall(realm, "Claim", [], claim, price, on, 0, claimDeposit(bests, storage))];
}
/** golf's Claim with gnokey: ranks the rounds saved before a name. used and bests: claimAsk's; storage: ugnot a byte (claimDeposit's); [] when it cannot fit a transaction. */
export const gnokeyClaim = ({ realm, used, bests, storage, price = PRICE, chainId, rpc }: GnokeyAt & { realm: string; used?: number | null; bests?: number | null; storage?: number }) =>
  PKG_PATH.test(realm) && claimAsk(used, bests) < Infinity ? [gnokeyCall(realm, "Claim", [], claimAsk(used, bests), price, gnokeyOn(chainId, rpc), 0, claimDeposit(bests, storage))] : [];
/** A tip with gnokey: one plain send of gnot, one of TIPS, to the realm's owner. */
export const gnokeyTip = ({ to, gnot, price = PRICE, chainId, rpc }: GnokeyAt & { to: string; gnot: number }) =>
  isAddress(to) && TIPS.some((t) => t === gnot)
    ? [`gnokey maketx send -send ${gnot * 1e6}ugnot -to ${to} -gas-fee ${feeFor(TIP_GAS, price)}ugnot -gas-wanted ${TIP_GAS} ${gnokeyOn(chainId, rpc)}`]
    : [];

/** The strokes a save's result says its round was holed in, null if it says none. */
export const holedIn = (result: string | null | undefined) => {
  const m = String(result || "").match(/holed in (\d+) strokes/);
  return m ? Number(m[1]) : null;
};

/** A transaction's result by its hash, or null while the chain cannot say. One that failed on the chain throws its log. */
export const resultOf = (chain: Pick<Chain, "txResult">, hash: string) =>
  chain.txResult(hash).catch((e: unknown) => {
    if (errorKind(e) === "chain") throw e;
    return null;
  });

/** What a save's last commit did, as the chain says it: { holed, left }, or undefined while the chain cannot say. Its result first, by its hash; else, once Adena said it went, the round the chain shows: none means holed. */
export async function readBack(chain: Pick<Chain, "txResult" | "round">, { hole, player, strokes, hash, sent }: { hole: string; player: string; strokes: number; hash?: string; sent: boolean }) {
  if (hash) {
    const result = await resultOf(chain, hash);
    if (result != null) return { holed: holedIn(result), left: Number((result.match(/after (\d+) strokes/) || [])[1]) || null };
  }
  if (!sent) return undefined;
  const now = await chain.round(hole, player).catch(() => undefined);
  return now === undefined ? undefined : now && now.strokes >= strokes ? { holed: null, left: now.strokes } : { holed: strokes, left: null };
}

/** The bytes a save stores, rounded up from a local v1.8.1 chain's (store's collections made at its deploy): a player's first finish on a hole 487 to 509 for an ace, their first on the course in a mode 990 to 1,029, the hole's first finish ever some 510 more; 30 and 23 a stroke for the ghost. A later best: some bytes either way. */
export const depositBytes = (first: boolean, firstOnCourse = false, strokes = 0) => (!first ? 300 : (firstOnCourse ? 1500 : 1000) + 30 + 23 * strokes);

/** How much GNOT an account lacks to save a round (gas, deposit and the ugnot its calls send: a name's price), 0 if it has enough; null if unknown. */
export const shortOf = (gas: number, price: number, deposit: number, balance: number | null | undefined, sent = 0) =>
  balance == null ? null : Math.max(0, feeFor(gas, price) + deposit + sent - balance) / 1e6;

/** A round's gas in GNOT at today's price, shown before anyone signs. */
export const costOf = (gas: number, price = PRICE) => ((gas * price) / 1e6).toFixed(3);
