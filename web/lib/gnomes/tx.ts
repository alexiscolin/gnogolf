// The gnomes' signatures (r/gnogolf/gnomes), built on the wallet
// layer's own (lib/adena.ts: send, gnokeyCall, gnokeyOn): one call each, the
// realm's own function, Buy(ids), Equip(id) or MintEarned(kind), and the same
// call as a gnokey line. Loaded with the shop: the game's first load carries none of it.
import { send, feeFor, fieldsOf, gnokeyCall, gnokeyOn, simAsk, simCost, upToHundredth, PRICE, type GnokeyAt, type SimCall } from "../adena";
import { BYTE_PRICE, isAddress, PKG_PATH, type Chain } from "../chain";
import { refusalWords, refusedCost } from "./shop";

// What each call asks when the chain cannot simulate it first (an account that never sent a transaction has no public
// key on chain; a node that fails), measured on a local v1.8.1 chain with room. Gas: a Buy of one 27.4M to 39.0M from
// 1 to 64 series published (flat since decision 014), of five 47.2M to 74.0M; an Equip 10.8M;
// MintEarned 21.1M to 24.3M; on a full chain (64 series, 90 holes, 54,360 bests) 64.5M to 73.7M, the King 218.6M and
// the Golden Gnome 236.4M, a refused proof up to 174.9M.
// Bytes, the deposit the bill says "about": a wallet's first gnome 2,510 to 6,351, a later one 2,490 to 2,590 (five later
// 12,384 to 17,649); an earned one 3,381 to 3,555; an Equip 449 to 477.
// ponytail: fallback constants, about twice the worst measured; the simulation is the rule.
export const GNOME_TX = {
  buy: { gas: (n: number) => 70e6 + 8e6 * (n - 1), bytes: (n: number, first: boolean) => (first ? 3_900 : 0) + 2_600 * n },
  equip: { gas: 25e6, bytes: 500 },
  earned: { gas: 300e6, bytes: (first: boolean) => (first ? 3_900 : 0) + 3_600 },
} as const;
/** The bytes a call's deposit is capped at, over those expected (simulated or measured): a tenth, and a node of a shared tree
 *  another's transaction may split before this one lands (a five-gnome buy measured 27,268 bytes where 12,400 was usual). */
export const capOf = (bytes: number) => Math.ceil(bytes * 1.1) + 15_000;
/** A simulation's figures for a call (adena.ts simCost): the gas it used, the bytes it locked. */
export interface Sim { gas: number; bytes: number }
/** One of the gnomes' calls: its function and arguments, the ugnot sent with it, the gas asked, the bytes expected, the bytes its deposit is capped at. */
export interface GnomeCall { func: "Buy" | "Equip" | "MintEarned"; args: string[]; send: number; gas: number; bytes: number; cap: number }
const NOTHING = "Nothing to sign.";
const gnomeNo = (id: number) => {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error(NOTHING);
  return String(id);
};
const ugnotOf = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(NOTHING);
  return n;
};
// the gas and bytes: the simulation's when there is one (simAsk: used, a tenth and 10M), else the measured
const sized = (sim: Sim | null | undefined, gas: number, bytes: number) =>
  sim ? { gas: simAsk(sim.gas), bytes: sim.bytes, cap: capOf(sim.bytes) } : { gas, bytes, cap: capOf(bytes) };
/** config.gno maxBatch: the most ids one Buy takes. */
export const MAX_BATCH = 5;
/** earned.gno earnedKinds: what MintEarned takes. */
export const EARNED_KINDS = ["wizard", "viking", "golden", "pirate", "diver", "baker", "mayor", "king", "miner"] as const;
/** How a call is sized: first, the wallet holds no gnome yet (or it is not known): its first stores more; sim, the chain's simulation of it. */
export interface Sizing { first?: boolean; sim?: Sim | null }
/** The gnomes' calls, checked: an id a whole number, a list 1 to MAX_BATCH of them once each, coins a whole ugnot amount, a kind one of EARNED_KINDS. */
export const gnomeCall = {
  buy: (ids: readonly number[], total: number, { first = true, sim }: Sizing = {}): GnomeCall => {
    if (!ids.length || ids.length > MAX_BATCH || new Set(ids).size !== ids.length) throw new Error(NOTHING);
    return { func: "Buy", args: [ids.map(gnomeNo).join(",")], send: ugnotOf(total), ...sized(sim, GNOME_TX.buy.gas(ids.length), GNOME_TX.buy.bytes(ids.length, first)) };
  },
  /** null takes it off: everyone sees the best again */
  equip: (id: number | null, { sim }: Sizing = {}): GnomeCall => ({ func: "Equip", args: [id === null ? "" : gnomeNo(id)], send: 0, ...sized(sim, GNOME_TX.equip.gas, GNOME_TX.equip.bytes) }),
  earned: (kind: string, { first = true, sim }: Sizing = {}): GnomeCall => {
    if (!EARNED_KINDS.some((k) => k === kind)) throw new Error(NOTHING);
    return { func: "MintEarned", args: [kind], send: 0, ...sized(sim, GNOME_TX.earned.gas, GNOME_TX.earned.bytes(first)) };
  },
};
/** The call simulated from caller (adena.ts simCost), null when it cannot be (no public key on chain yet, a node that fails, a refusal: the
 *  measured figures then). */
export const simGnome = (chain: Pick<Chain, "simulate">, caller: string, realm: string, c: GnomeCall): Promise<Sim | null> =>
  isAddress(caller) && PKG_PATH.test(realm) ? simCost(chain, caller, [[realm, c.func, c.args, c.send] as SimCall]).catch(() => null) : Promise.resolve(null);
/** The ugnot a call's deposit is capped at, at the chain's storage price. */
export const maxDeposit = (c: GnomeCall, storage = BYTE_PRICE) => Math.ceil(c.cap * storage);
/** What a call should cost, in ugnot, up to the hundredth of a GNOT: its fee and the deposit its bytes are expected to lock ("about"). */
export const aboutCost = (c: GnomeCall, price = PRICE, storage = BYTE_PRICE) => upToHundredth(feeFor(c.gas, price) + Math.ceil(c.bytes * storage));
const FAILED: Record<GnomeCall["func"], string> = { Buy: "The gnome was not bought.", Equip: "Nothing was changed.", MintEarned: "The gnome was not minted." };
/** Signs one of the gnomes' calls from the connected account (realm: the gnomes' path), its deposit capped (max_deposit): the chain refuses
 *  rather than lock more. Resolves with the tx (hash, height). */
export function sendGnome(c: GnomeCall, { address, realm, price = PRICE, storage = BYTE_PRICE, chainId, rpc }: { address: string; realm: string; price?: number; storage?: number; chainId?: string | null; rpc: string }) {
  if (!isAddress(address) || !PKG_PATH.test(realm)) return Promise.reject(new Error(NOTHING));
  return send([{ type: "/vm.m_call", value: { caller: address, send: c.send ? `${c.send}ugnot` : "", pkg_path: realm, func: c.func, args: c.args, max_deposit: `${maxDeposit(c, storage)}ugnot` } }],
    c.gas, price, chainId, rpc, FAILED[c.func], "gnogolf gnomes");
}
/** The same call as one gnokey line, for the player's own key, its deposit capped the same; "" for a realm path not one. */
export function gnokeyGnome(c: GnomeCall, { realm, price = PRICE, storage = BYTE_PRICE, chainId, rpc }: GnokeyAt & { realm: string; storage?: number }) {
  if (!PKG_PATH.test(realm)) return "";
  // (an id list is digits and commas, a kind letters; Equip's empty id is quoted for the shell)
  return gnokeyCall(realm, c.func, c.args.map((a) => a || "''"), c.gas, price, gnokeyOn(chainId, rpc), c.send, maxDeposit(c, storage));
}

/** What a transaction really cost, as the node keeps it (/tx's result): the fee its signer set (kept whole by the chain) and the deposit
 *  its storage locked (its StorageDepositEvents); null when the answer does not say them. */
export function paidOf(r: unknown): { fee: number; deposit: number } | null {
  const res = r && typeof r === "object" ? (r as { tx?: unknown; tx_result?: { ResponseBase?: { Events?: unknown } } }) : null;
  if (!res || typeof res.tx !== "string") return null;
  // the fee: std.Tx field 2 (Fee), its field 2 (gas_fee, "44000ugnot")
  const fee = feeOf(res.tx);
  if (fee === null) return null;
  const events = res.tx_result && res.tx_result.ResponseBase && res.tx_result.ResponseBase.Events;
  let deposit = 0;
  for (const e of (Array.isArray(events) ? events : []) as unknown[]) {
    const ev = e && typeof e === "object" ? (e as { "@type"?: unknown; fee_delta?: unknown }) : null;
    const m = ev && ev["@type"] === "/tm.StorageDepositEvent" && /^(\d+)ugnot$/.exec(String(ev.fee_delta));
    if (m) deposit += Number(m[1]);
  }
  return { fee, deposit };
}
function feeOf(tx64: string) {
  try {
    const fee = fieldsOf(Uint8Array.from(atob(tx64), (c) => c.charCodeAt(0))).get(2), coin = fee instanceof Uint8Array && fieldsOf(fee).get(2);
    const m = coin instanceof Uint8Array && /^(\d+)ugnot$/.exec(new TextDecoder().decode(coin));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}
/** What a transaction cost by its hash, read from the node (rpc: the page's), null while it cannot say. */
export async function readPaid(rpc: string, hash: string) {
  let hex = "";
  try {
    hex = /^(0x)?[0-9a-f]{64}$/i.test(hash) ? hash.replace(/^0x/i, "") : [...atob(hash)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  } catch {}
  if (hex.length !== 64) return null;
  try {
    const r = await fetch(`${rpc.replace(/\/$/, "")}/tx?hash=0x${hex}`);
    return r.ok ? paidOf(((await r.json()) as { result?: unknown }).result) : null;
  } catch {
    return null;
  }
}
/** A refused call said in full: the realm's reason in plain words, and what left the wallet, as the chain says it: a transaction it
 *  holds (its hash found on the node) paid its fee, none was sent; maybe (the wallet could not say it went): left to the caller. */
export async function refusalSaid(rpc: string, e: { message: string; hash?: string; maybe?: boolean }) {
  const p = e.hash && !e.maybe ? await readPaid(rpc, e.hash) : null;
  return `${refusalWords(e.message) ?? e.message} ${e.maybe ? "" : refusedCost(!!p, p && p.fee)}`.trim();
}
