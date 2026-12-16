// Reads of the realm: no wallet, no transaction. The one place the chain's JSON is
// parsed: a reply that is not the shape lib/types.ts gives it is refused here.

import { hostOf, isLoopback } from "./network";
import { trackError, type NameRefusal } from "./analytics";
import type {
  Bests, CourseLeaderboard, Extras, Ghost, HoleLeaderboard, HoleRank, HoleRow, Holes, HoleState, Mode, Rank, Round, SimulateFrom,
  DayCandidates, Saved, SimulateRound, Standings, StandingRow, StrokesRow, Vec2, Versions, Weather,
} from "./types";

/** The realm's rules, copied from golf.gno and weather.gno. scripts/selfcheck.ts fails on any drift. */
export const RULES = {
  /** golf.gno maxShots: the longest shot list one commit takes */
  maxShots: 12,
  /** golf.gno maxRoundStrokes: the most strokes one round holds */
  maxRoundStrokes: 60,
  /** golf.gno maxPath: the longest path a stroke may return */
  maxPath: 512,
  /** golf.gno maxPower */
  maxPower: 10,
  /** weather.gno PeriodSeconds, in ms: one weather's length */
  periodMs: 300e3,
  /** golf.gno's work model: workBudget, then workPerShot and the like */
  work: { budget: 1.4e9, shot: 10e6, wall: 150e3, point: 1.2e6, piece: 15e3, unit: 1000, pulseWall: 700e3, pulsePost: 200e3 },
  /** physics MaxWork and MaxWorkStep: a stroke's work cap, and the most a stroke passes it by */
  maxWork: 1_000_000,
  maxWorkStep: 225_000,
} as const;

/** A realm path NEXT_PUBLIC_REALM may name: gno.land/r/<namespace>[/<game>]/<realm>[/v<n>]. next.config.mjs holds the same rule. */
export const isRealmPath = (s: string) => /^gno\.land\/r\/[a-z0-9_-]+(\/[a-z0-9_]+){1,2}(\/v[0-9]+)?$/.test(s);
// the build's realm, else the local chain's
const REALM_ENV = process.env.NEXT_PUBLIC_REALM || "";
const REALM = isRealmPath(REALM_ENV) ? REALM_ENV : "gno.land/r/gnogolf/golf/v2";
/** The hub's gnoweb path ("/r/…/golf"). */
export const REALM_PATH = REALM.replace(/^gno\.land/, "");
/** The game's gnoweb path ("/r/…/gnogolf/") for a realm path. */
export const gamePath = (realm: string) => realm.replace(/\/v[0-9]+$/, "").replace(/[^/]+$/, "");
/** The gnoweb path ("/p/…/") of the packages a realm imports, beside it. */
export const pkgsPath = (realm: string) => gamePath(realm).replace(/^\/r\//, "/p/");
/** The gnoweb path of the store realm, beside the rules. */
export const storePath = (realm: string) => gamePath(realm) + "store";
/** The gnomes' realm, beside the rules. */
export const GNOMES_REALM = gamePath(REALM) + "gnomes";
const HOLES_TTL = 10 * 60e3; // a hole registered meanwhile shows within ten minutes, or in a new tab

/** Why a name is not taken when the registrar's price could not be read. */
export const NAME_PRICE_UNREAD = "The name's price could not be read from the chain, so nothing was sent. Try again in a moment.";
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Seconds before the n-th retry on its own (0: the first) of a start that failed: 10, 30, then every 5 minutes, for a chain or a realm that may be
 *  away for days (a realm waiting for its approval). A player's Try again now starts over at 10. */
export const bootRetrySecs = (n: number) => [10, 30][n] ?? 300;
/** p, or a rejection once ms have gone by. */
export function within<T>(p: Promise<T>, ms = 4000): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("The chain did not answer in time.")), ms)))]).finally(() => clearTimeout(t));
}
/** Whether seen() turns true, asked every 3 s for 90 s while live(). A signed transaction lands within a few blocks. */
export async function landed(seen: () => Promise<boolean>, live: () => boolean): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < 90_000 && live(); await wait(3000)) {
    if (await seen()) return true;
  }
  return false;
}
/** Ugnot per stored byte while the chain's price is not read: the vm's default. */
export const BYTE_PRICE = 100;

export const DEFAULT_RPC = "http://127.0.0.1:26657";
export const DEFAULT_WEB = "http://127.0.0.1:8888";

/** An error from a read: "down" the node did not answer, "chain" it refused, with the VM's log. */
interface ChainError extends Error {
  kind?: "down" | "chain";
  log?: string;
}
/** The kind a thrown value was tagged with, if any. */
export const errorKind = (e: unknown): ChainError["kind"] => (e instanceof Error ? (e as ChainError).kind : undefined);
/** Whether the chain refused a read because the realm has no such function: a realm deployed before it. */
export const undeclared = (e: unknown, name: string) => errorKind(e) === "chain" && String((e as ChainError).log ?? "").includes(`name ${name} not declared`);

// Gno wants a float where the signature says float64; an integer literal would
// be an untyped int, so every number goes out with a decimal point.
const f = (n: number) => Number(n).toFixed(4);
const s = (v: unknown) => JSON.stringify(String(v));
// an exact float as the realm gave it, with the decimal point a float64 argument wants
const fx = (n: number) => {
  const t = String(Number(n));
  if (!Number.isFinite(Number(n))) throw new Error("A ball must be on the board.");
  return /[.e]/.test(t) ? t : t + ".0";
};
const hexOf = (str: string) => [...new TextEncoder().encode(str)].map((b) => b.toString(16).padStart(2, "0")).join("");
// The VM quotes strings the Go way: a rune past U+FFFF comes as \UXXXXXXXX, which JSON lacks.
// An escaped backslash before a U is not one.
const goJSON = (q: string) => q.replace(/\\(U[0-9a-fA-F]{8}|[\s\S])/g, (m, e: string) => (e.length > 1 ? String.fromCodePoint(parseInt(e.slice(1), 16)) : m));
// the "version" every realm object carries, as this page reads it
const VERSION = 1;
let warned = false;
/** The realm's own sentence in a VM panic log ("golf: …"), or null. */
function refusal(log: string | undefined) {
  // (a realm not live here, not deployed yet or parked until approved: the VM's InvalidPkgPathError says only its type, its log the path)
  const m = String(log || "").match(/panic: ([^\n]+)/) || String(log || "").match(/(golf: [^"\n]+)/) || String(log || "").match(/ - (package not found: [^\s]+)/);
  return m ? m[1].replace(/\s+$/, "") : null;
}

// The checks cover the fields the page reads blind. The scene treats anything deeper as data.

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isVec = (p: unknown): p is Vec2 => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const arrays = (v: Obj, ...keys: string[]) => keys.every((k) => Array.isArray(v[k]));
export const nums = (v: Obj, ...keys: string[]) => keys.every((k) => Number.isFinite(v[k]));
export const strs = (v: Obj, ...keys: string[]) => keys.every((k) => typeof v[k] === "string");
const isMode = (m: unknown): m is Mode => m === "assisted" || m === "pro";
const holeRow = (h: unknown) => isObj(h) && typeof h.id === "string";
const isPath = (p: unknown): p is Vec2[] => Array.isArray(p) && p.every(isVec);
// a flight: a path of at least one point, an air flag and a cause letter per point, the exact rest
const isFlight = (v: Obj) => isPath(v.path) && v.path.length > 0 && isVec(v.rest) && strs(v, "air", "cause");
const simFrom = (v: unknown): v is SimulateFrom => isObj(v) && isFlight(v) && typeof v.holed === "boolean" && nums(v, "bounces");
const board = (v: unknown, row: (r: unknown) => boolean, ...keys: string[]): v is Obj => isObj(v) && isMode(v.mode) && Array.isArray(v.rows) && v.rows.every(row) && nums(v, ...keys);
const strokesRow = (r: unknown) => isObj(r) && typeof r.player === "string" && (r.name === undefined || typeof r.name === "string") && nums(r, "strokes");
const standingRow = (r: unknown) => strokesRow(r) && nums(r as Obj, "holes", "par");
/** A shape check per realm answer. */
export const checks = {
  holes: (v: unknown): v is HoleRow[] => Array.isArray(v) && v.every(holeRow),
  // Holes(): { version, play, successor, holes }
  holesReply: (v: unknown): v is Holes => isObj(v) && strs(v, "play", "successor") && Array.isArray(v.holes) && v.holes.every(holeRow),
  state: (v: unknown): v is HoleState =>
    isObj(v) && typeof v.hole === "string" && isObj(v.board) && isVec(v.start) && isVec(v.cup) && arrays(v, "walls", "posts", "zones") &&
    (v.work === undefined || (isObj(v.work) && nums(v.work, "walls", "pieces", "setup"))),
  simFrom,
  simRound: (v: unknown): v is SimulateRound => isObj(v) && Number.isInteger(v.strokes) && nums(v, "period") && simFrom(v),
  weather: (v: unknown): v is Weather => isObj(v) && Array.isArray(v.zones),
  dayCandidates: (v: unknown): v is DayCandidates => isObj(v) && typeof v.next === "string" && Array.isArray(v.rows) && v.rows.every((r) => holeRow(r) && typeof (r as Obj).slot === "string" && nums(r as Obj, "born")),
  versions: (v: unknown): v is Versions => isObj(v) && typeof v.slot === "string" && Array.isArray(v.versions) &&
    v.versions.every((x) => isObj(x) && strs(x, "id", "by", "sha", "note", "next") && nums(x, "v", "height")),
  extras: (v: unknown): v is Extras => isObj(v) && arrays(v, "walls", "posts", "zones"),
  bests: (v: unknown): v is Bests => board(v, strokesRow, "par") && typeof v.hole === "string",
  standings: (v: unknown): v is Standings => board(v, standingRow, "holes"),
  holeLeaderboard: (v: unknown): v is HoleLeaderboard => board(v, strokesRow, "par", "players", "finished", "offset", "next") && typeof v.hole === "string",
  records: (v: unknown): v is { rows: StrokesRow[]; next: string } => isObj(v) && Array.isArray(v.rows) && v.rows.every(strokesRow) && typeof v.next === "string",
  players: (v: unknown): v is { rows: StandingRow[]; next: string } => isObj(v) && Array.isArray(v.rows) && v.rows.every(standingRow) && typeof v.next === "string",
  courseLeaderboard: (v: unknown): v is CourseLeaderboard => board(v, standingRow, "holes", "players", "offset", "next"),
  holeRank: (v: unknown): v is HoleRank => isObj(v) && isMode(v.mode) && typeof v.hole === "string" && typeof v.player === "string" && nums(v, "rank", "of", "strokes"),
  rank: (v: unknown): v is Rank => isObj(v) && isMode(v.mode) && typeof v.player === "string" && nums(v, "rank", "of", "holes", "strokes", "par"),
  // a best of 1 to 60 strokes, one shot a stroke
  ghost: (v: unknown): v is Ghost | null =>
    v === null || (isObj(v) && isMode(v.mode) && strs(v, "hole", "player", "shots") && nums(v, "period") && Number.isInteger(v.strokes) &&
      (v.strokes as number) > 0 && (v.strokes as number) <= RULES.maxRoundStrokes && (v.shots as string).split(";").length === v.strokes),
  round: (v: unknown): v is Round | null =>
    v === null || (isObj(v) && isPath(v.path) && isVec(v.rest) && isVec(v.ball) && strs(v, "player", "shots", "air", "cause") && isMode(v.mode) && Number.isInteger(v.strokes) && nums(v, "period")),
};
// a gno.land name as r/sys/users writes them
const isName = (n: string) => /^[a-z0-9._-]{1,64}$/i.test(n);
/** The characters a registrar's name is made of. Its own rules come after. */
export const nameShape = (n: string) => /^[a-z0-9_-]{1,64}$/.test(n);
/** The registrar's reserved words: what a name may not start with. */
const RESERVED = /^(gno|gl|g1|atom|atone|photon|cosmos)/;
/** A name to start from: the gnome's letters, or "golfer", then 3 digits. rnd: 0..1. */
export const suggestName = (gnome: string, rnd = Math.random()) => {
  const l = gnome.toLowerCase().replace(/[^a-z]/g, "").slice(0, 13);
  return (l.length >= 5 && !RESERVED.test(l) ? l : "golfer") + String(100 + Math.floor(rnd * 900));
};

/** The registrar's rules for what follows "nym-", in the order said: the test, the words, the refusal's name. */
const NAME_RULES: readonly (readonly [(stem: string) => boolean, string, NameRefusal])[] = [
  [(n) => !/^[a-z]+\d{0,3}$/.test(n), "lowercase letters, then digits", "chars"],
  [(n) => RESERVED.test(n), "it cannot start with gno, gl, g1, atom, atone, photon or cosmos", "reserved"],
  [(n) => !/^[a-z]{5,13}(\d|$)/.test(n), "5 to 13 letters", "length"],
  [(n) => !/^[a-z]{5,13}\d{3}$/.test(n), "and 3 digits to end", "digits"],
];
const broken = (stem: string) => NAME_RULES.find(([bad]) => bad(stem));
/** The rule a typed name breaks, "" once it holds. */
export const nameHint = (stem: string) => (!stem ? "5 to 13 letters, then 3 digits" : broken(stem)?.[1] ?? "");
/** Why a typed name is refused: the rule it breaks, else the chain's answer. why is nameProblem's: "" none, null unread. */
export const nameRefusal = (stem: string, why?: string | null): NameRefusal | null =>
  !stem ? null : broken(stem)?.[2] ?? (!why ? null : /too close/i.test(why) ? "lookalike" : /taken\.$/.test(why) ? "taken" : /registrar/.test(why) ? "no_registrar" : "invalid");
const NO_PATH = "The chain answered without a path for that shot.";

export function makeChain({ rpc = DEFAULT_RPC, web = DEFAULT_WEB }: { rpc?: string; web?: string } = {}) {
  // a node that hangs must not hang the game
  const TIMEOUT = 8000;
  const utf8 = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64 || ""), (c) => c.charCodeAt(0)));
  // "down": the node did not answer (refused, timed out, a proxy's HTML page).
  // "chain": it refused, and the text is the realm's own sentence.
  const down = (e: unknown): ChainError => Object.assign(e instanceof Error ? e : new Error(String(e)), { kind: "down" as const });
  const refused = (message: string, log?: string): ChainError => Object.assign(new Error(message), { kind: "chain" as const, log });
  // the JSON of one of the node's endpoints; "down" when it did not answer in ms
  const rpcGet = async <T>(path: string, ms = TIMEOUT): Promise<T> => {
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
    try {
      const res = await fetch(`${rpc}${path}`, { signal: c.signal });
      if (!res.ok) throw new Error(`RPC ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      throw down(e);
    } finally {
      clearTimeout(t);
    }
  };
  interface AbciReply {
    error?: { data?: string; message?: string };
    result?: { response?: { ResponseBase?: { Error?: unknown; Log?: string; Data?: string } } };
  }
  // The timeout is a timer of its own: older Safari lacks AbortSignal.timeout.
  async function once(url: string, ms: number, signal: AbortSignal | null) {
    const c = new AbortController(), t = setTimeout(() => c.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    const stop = () => c.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    }
    try {
      let body: AbciReply;
      try {
        const res = await fetch(url, { signal: c.signal });
        if (!res.ok) throw new Error(`RPC ${res.status}`);
        body = (await res.json()) as AbciReply;
      } catch (e) {
        throw signal && signal.aborted ? e : down(e);
      }
      if (body.error) throw down(new Error(body.error.data || body.error.message)); // the node refused the request itself
      const r = body.result && body.result.response && body.result.response.ResponseBase;
      if (!r) throw down(new Error("The node's answer had no response in it."));
      if (r.Error) throw refused(refusal(r.Log) || JSON.stringify(r.Error), r.Log);
      return utf8(r.Data || "");
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", stop);
    }
  }
  // reads change nothing: one that the network dropped is asked once more
  async function query(url: string, ms = TIMEOUT, signal: AbortSignal | null = null) {
    try {
      return await once(url, ms, signal);
    } catch (e) {
      if (errorKind(e) !== "down" || (signal && signal.aborted)) throw e;
      await wait(400);
      return once(url, ms, signal);
    }
  }

  /** A raw ABCI query; returns the decoded data string. */
  const abci = (path: string) => query(`${rpc}/abci_query?path=%22${path}%22`);

  // an expression evaluated in a realm: the VM's typed result as printed. A failure is told to analytics.
  const vm = (realm: string, expr: string, ms?: number, signal?: AbortSignal | null) => {
    const t0 = performance.now();
    return query(`${rpc}/abci_query?path=%22vm/qeval%22&data=0x${hexOf(`${realm}.${expr}`)}`, ms, signal).catch((e: unknown) => {
      if (!(signal && signal.aborted)) trackError("rpc", e, { fn: fnOf(expr), host: hostOf(rpc), ms: Math.round(performance.now() - t0), kind: errorKind(e) });
      throw e;
    });
  };
  // the function an expression calls, as a refusal names it
  const fnOf = (expr: string) => expr.slice(0, expr.indexOf("("));
  // a string result unwrapped: ("…" string), or ( string) when empty
  const unquote = (raw: string, expr: string) => {
    if (raw.trim() === "( string)") return "";
    try {
      return String(JSON.parse(goJSON(raw.slice(raw.indexOf("(") + 1, raw.lastIndexOf(" string)")))));
    } catch {
      throw refused(`The chain's answer to ${fnOf(expr)} is not a string.`);
    }
  };

  // a string answer from any realm
  const qstr = async (realm: string, expr: string, ms?: number) => unquote(await vm(realm, expr, ms), expr);

  // a realm read, checked: T when the answer has T's shape, refused otherwise
  const qeval = <T>(expr: string, ok: (v: unknown) => v is T, ms?: number, signal?: AbortSignal | null, bad?: string) => qjson(REALM, expr, ok, ms, signal, bad);
  // the same for any realm's JSON
  async function qjson<T>(realm: string, expr: string, ok: (v: unknown) => v is T, ms?: number, signal?: AbortSignal | null, bad?: string): Promise<T> {
    // the reply is a Gno typed result — ("<json>" string) — so it unwraps twice
    const json = unquote(await vm(realm, expr, ms, signal), expr);
    let v: unknown;
    try {
      v = JSON.parse(json);
    } catch {
      throw refused(`The chain's answer to ${fnOf(expr)} is not JSON.`);
    }
    // every object the realm returns says its version: a newer realm may have
    // moved a field this page reads
    if (isObj(v) && Number(v.version) > VERSION && !warned) {
      warned = true;
      console.warn(`gnogolf: the realm speaks version ${String(v.version)}, this page ${VERSION}`);
    }
    if (!ok(v)) throw refused(bad || `The chain's answer to ${fnOf(expr)} is not one this page can read.`);
    return v;
  }
  // a mode is sent exactly: the realm refuses any other word
  const m = (mode: string): Mode => (mode === "pro" ? "pro" : "assisted");

  // Extras by hole version and stroke
  const extrasRead = new Map<string, Promise<Extras>>();
  // HoleData by version id: a version's data never changes
  const dataRead = new Map<string, Promise<string>>();
  // fn read once per ttl, or again when asked fresh: the answer is kept, a failure is not
  const memo = <T>(fn: () => Promise<T>, ttl: number) => {
    let at = 0, p: Promise<T> | null = null;
    return (fresh = false): Promise<T> => {
      if (fresh || !p || performance.now() - at > ttl) {
        at = performance.now();
        p = fn().catch((e: unknown) => ((p = null), Promise.reject(e instanceof Error ? e : new Error(String(e)))));
      }
      return p;
    };
  };
  // The chain's clock: the last block time against this device's. The chain judges a period
  // by the block a transaction lands in, never by the device.
  interface Status {
    node_info: { network: string };
    sync_info?: { latest_block_time?: string };
  }
  let skew = 0;
  const status = memo(async () => {
    const r = (await rpcGet<{ result?: Status }>("/status", 4000)).result;
    if (!r) throw down(new Error("The node's status had no result in it."));
    const bt = Date.parse((r.sync_info && r.sync_info.latest_block_time) || "");
    if (Number.isFinite(bt)) skew = bt - Date.now();
    return r;
  }, 60e3);
  const PARAMS_TTL = 10 * 60e3;

  // a block's hash and time (ms); "down" if the node has no such block
  async function blockMeta(height: number) {
    const at = Math.max(1, height | 0);
    const r = await rpcGet<{ result?: { block_metas?: { block_id?: { hash?: string }; header?: { height?: string; time?: string } }[] } }>(`/blockchain?minHeight=${at}&maxHeight=${at}`);
    const m = r.result?.block_metas?.[0], ms = Date.parse(m?.header?.time ?? ""), hash = m?.block_id?.hash ?? "";
    if (m?.header?.height !== String(at) || !Number.isFinite(ms) || !hash) throw down(new Error(`The node has no block ${at}.`));
    return { hash, ms };
  }
  const genesis = memo(() => blockMeta(1).then((b) => b.hash), Infinity);

  // whether the chain runs pkg; a node not answering throws
  const has = async (pkg: string) => {
    try {
      await vm(pkg, "IsPaused()");
      return true;
    } catch (e) {
      if (errorKind(e) === "chain") return false;
      throw e;
    }
  };
  /** The name registrar this chain runs, "" if none: v0 on onyx, mainnet and a local gno. */
  const nameReg = memo(async () => {
    for (const v of ["gno.land/r/sys/namereg/v0", "gno.land/r/sys/namereg/v1"]) if (await has(v)) return v;
    return "";
  }, 3600e3);
  return {
    rpc,
    web,
    realm: REALM,
    /** A read of another realm's JSON, checked as the rules' are. */
    qjson,
    /** A read of another realm's string answer. */
    qstr,
    /** The node's gas price, in ugnot per gas. It moves with the blocks' gas, and a fee under gas × the price of the block is refused:
     *  kept a minute, and read fresh (true) for what a player pastes or after an "insufficient fee". */
    gasPrice: memo(async () => {
      const r = await abci("auth/gasprice");
      let j: { price?: unknown; gas?: unknown } = {};
      try {
        j = JSON.parse(r) as typeof j;
      } catch {}
      const p = Number(String(j.price).replace(/[^0-9.]/g, "")) / Number(j.gas);
      if (!Number.isFinite(p) || p <= 0) throw refused("The chain's gas price could not be read.");
      return p;
    }, 60e3),
    /** The ugnot an address holds: 0 for an account the chain has never seen, null when the node cannot say. */
    balance: async (addr: string): Promise<number | null> => {
      try {
        const r = await abci(`bank/balances/${encodeURIComponent(addr)}`);
        if (!r) return 0;
        const m = String(JSON.parse(r)).match(/(\d+)ugnot/);
        return m ? Number(m[1]) : 0;
      } catch {
        return null;
      }
    },
    /** A transaction's amino bytes run on the node, nothing kept (.app/simulate): its result's bytes (adena.ts simGas reads them). "down" when the node does not answer it. */
    simulate: async (tx: Uint8Array) => {
      const hex = [...tx].map((b) => b.toString(16).padStart(2, "0")).join("");
      const r = await rpcGet<{ error?: unknown; result?: { response?: { Value?: string } } }>(`/abci_query?path=%22.app/simulate%22&data=0x${hex}`, 20e3);
      const v = r.result && r.result.response && r.result.response.Value;
      if (r.error || !v) throw down(new Error("The node did not simulate the transaction."));
      return Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
    },
    /** The chain id the node reports. */
    chainId: async () => (await status()).node_info.network,
    /** Now on the chain's clock (ms). */
    now: () => Date.now() + skew,
    /** Reads /status again if its last read is a minute old: the clock follows. */
    sync: () => status().then(() => skew),
    /** Ugnot the chain charges per byte a transaction stores. */
    storagePrice: memo(async () => {
      const m = String(JSON.parse(await abci("params/vm:p:storage_price"))).match(/^(\d+)ugnot$/);
      return m ? Number(m[1]) : BYTE_PRICE;
    }, PARAMS_TTL),
    /** gnoweb page of one player's round on a hole. */
    roundURL: (hole: string, player: string) =>
      isHoleId(hole) && isAddress(player) ? new URL(`${REALM_PATH}:${hole}/${player}`, web + "/").href : "#",
    /** gnoweb board at the mode's table: a hole's best rounds, or the course's. */
    boardURL: (hole: string | null, mode: Mode) =>
      new URL(`${REALM_PATH}${isHoleId(hole) ? `:${hole}` : ""}#${mode === "assisted" ? "assisted" : "pro"}`, web + "/").href,
    /** gnoweb page of an address, # for anything else. */
    userURL: (addr: string) => (isAddress(addr) ? new URL(`/u/${addr}`, web + "/").href : "#"),
    /** gnoweb $help form of a realm's function: the call made without Adena. # for anything else. */
    helpURL: (pkg: string, func: string) =>
      PKG_PATH.test(pkg) && /^[A-Z]\w*$/.test(func) ? new URL(`${pkg.replace(/^gno\.land/, "")}$help&func=${func}`, web + "/").href : "#",
    /** gnoweb link to what a hole is made of: a realm hole's source, a data hole's data page. */
    sourceURL: (id: string | null) =>
      PKG.test(String(id))
        ? new URL(String(id).replace(/^gno\.land/, "") + "$source", web + "/").href
        : isHoleId(id)
          ? new URL(`${REALM_PATH}:${id}/data`, web + "/").href
          : "#",
    /** Every registered hole. */
    // Kept for the tab: a reload does not pay the list again, 163M of query gas. fresh reads it anyway.
    holes: async (fresh = false): Promise<HoleRow[]> => {
      const key = `gnogolf.holes|${rpc}|${REALM}`;
      try {
        const c = !fresh && (JSON.parse(sessionStorage.getItem(key) || "null") as { at?: number; list?: unknown } | null);
        if (c && Date.now() - Number(c.at) < HOLES_TTL && checks.holes(c.list) && c.list.length) return c.list;
      } catch {}
      const list = [...(await qeval("Holes()", checks.holesReply)).holes];
      try {
        sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), list }));
      } catch {}
      return list;
    },
    /** Everything to draw a hole and aim on it. */
    state: (hole: string) => qeval(`HoleState(${s(hole)})`, checks.state),
    /** One stroke, read-only, from an exact ball: what PlayRoundAt would play for stroke (0 = the first) in period. ball is the previous answer's "rest", as it came. */
    simulateFrom: (hole: string, ball: Vec2, shot: string, stroke: number, period: number, ms?: number, signal?: AbortSignal | null) =>
      qeval(`SimulateFrom(${s(hole)}, ${fx(ball[0])}, ${fx(ball[1])}, ${s(shot)}, ${stroke | 0}, ${period | 0})`, checks.simFrom, ms, signal, NO_PATH),
    /** A round replayed from the tee, read-only: the last shot's path and the stroke count PlayRound would record. */
    simulateRound: (hole: string, shots: readonly string[], period: number | null | undefined, ms?: number, signal?: AbortSignal | null) =>
      period == null
        ? qeval(`SimulateRound(${s(hole)}, ${s(shots.join(";"))})`, checks.simRound, ms, signal, NO_PATH)
        : qeval(`SimulateRoundAt(${s(hole)}, ${s(shots.join(";"))}, ${period | 0})`, checks.simRound, ms, signal, NO_PATH),
    /** A recorded round replayed in its own weather, however old. */
    replayRound: (hole: string, shots: readonly string[], period: number, ms?: number) =>
      qeval(`SimulateRoundIn(${s(hole)}, ${s(shots.join(";"))}, ${period | 0})`, checks.simRound, ms, null, NO_PATH),
    /** One commit of a round under way, read-only: what PlayRoundAt of these shots would do from the exact ball at stroke. */
    simulateCommit: (hole: string, ball: Vec2, stroke: number, shots: readonly string[], period: number, ms?: number, signal?: AbortSignal | null) =>
      qeval(`SimulateCommit(${s(hole)}, ${fx(ball[0])}, ${fx(ball[1])}, ${stroke | 0}, ${s(shots.join(";"))}, ${period | 0})`, checks.simRound, ms, signal, NO_PATH),
    /** When a block was made (ms); "down" if the node has no such block. */
    blockTime: async (height: number) => (await blockMeta(height)).ms,
    /** The first block's hash, read once: it tells a chain from another reseeded under the same id. */
    genesis,
    /** A page of the hole of the day's candidates: the community holes after an alias, in alias order, none hidden. */
    dayCandidates: (after: string, limit: number) => qeval(`DayCandidates(${s(after)}, ${limit | 0})`, checks.dayCandidates),
    /** The versions of a community hole's alias, "<address>/<slug>". */
    versions: (alias: string) => qeval(`Versions(${s(alias)})`, checks.versions),
    /** A version's data (GG1) in hex, as published. A version's is read once a visit; a failure is not kept. */
    holeData: (hole: string) => {
      const read = async () => {
        const hex = await qstr(REALM, `HoleData(${s(hole)})`);
        if (!/^([0-9a-f]{2})+$/.test(hex)) throw refused("The chain's hole data is not hex.");
        return hex;
      };
      if (!isVersion(hole)) return read();
      let p = dataRead.get(hole);
      if (!p) {
        if (dataRead.size >= 64) dataRead.clear(); // 64 KB of hex each at most: bounded over a long session
        p = read().catch((e: unknown) => (dataRead.delete(hole), Promise.reject(e instanceof Error ? e : new Error(String(e)))));
        dataRead.set(hole, p);
      }
      return p;
    },
    /** A deployed package's file, as the node keeps it (vm/qfile). */
    file: (path: string) => query(`${rpc}/abci_query?path=%22vm/qfile%22&data=0x${hexOf(path)}`),
    /** The weather's period on the chain: block time / 300. */
    // an int64, not a string: its own unwrapping
    period: async () => {
      const raw = await vm(REALM, "Period()");
      const n = Number((raw.match(/^\((-?\d+) int64\)/) || [])[1]);
      if (!Number.isFinite(n)) throw refused("The chain's period is not a number.");
      return n;
    },
    weather: (hole: string, period: number) => qeval(`Weather(${s(hole)}, ${period | 0})`, checks.weather),
    /** The golf realm's owner: where a tip goes. */
    owner: async () => {
      const raw = await vm(REALM, "Owner()");
      const a = (raw.match(/^\("([^"]+)" \.uverse\.address\)$/) || [])[1];
      if (!a || !isAddress(a)) throw refused("The chain's owner is not an address.");
      return a;
    },
    /** Whether the realm takes community holes now. */
    publishing: async () => {
      const m = (await vm(REALM, "Publishing()")).match(/^\((true|false) bool\)/);
      if (!m) throw refused("The chain did not say whether publishing is open.");
      return m[1] === "true";
    },
    /** The id of an alias's current version, "" for none. A publish has landed once it names the new id. */
    current: (alias: string) => qstr(REALM, `Current(${s(alias)})`),
    /** The realm that took this course over, "" for none. */
    successor: () => qstr(REALM, "Successor()"),
    /** Who writes in the store realm now: "" paused, another realm once new rules took over. A save lands only while it is this realm. */
    writer: () => qstr(storePath(REALM), "Writer()"),
    /** What a timed hole adds at one stroke (0 = the first). A pure function of hole version and stroke: read once, a failure not kept. */
    extras: (hole: string, stroke: number) => {
      const n = Math.max(0, stroke | 0), k = `${hole}#${n}`;
      let p = extrasRead.get(k);
      if (!p) {
        if (extrasRead.size >= 512) extrasRead.clear(); // bounded over a long session
        p = qeval(`Extras(${s(hole)}, ${n})`, checks.extras).catch((e: unknown) => (extrasRead.delete(k), Promise.reject(e instanceof Error ? e : new Error(String(e)))));
        extrasRead.set(k, p);
      }
      return p;
    },
    /** The best rounds of these players on a hole, 50 at most. */
    bests: (hole: string, mode: string, players: readonly string[]) =>
      qeval(`Bests(${s(hole)}, ${s(m(mode))}, ${s(players.slice(0, 50).join(","))})`, checks.bests),
    /** These players across the course, 50 at most. */
    standings: (mode: string, players: readonly string[]) =>
      qeval(`Standings(${s(m(mode))}, ${s(players.slice(0, 50).join(","))})`, checks.standings),
    /** A player's place in a mode's course ranking. rank 0: not ranked. */
    rank: (mode: string, player: string) => qeval(`Rank(${s(m(mode))}, address(${s(player)}))`, checks.rank),
    /** A player's bests on these holes, in either mode, in one read. The first 100 holes: one read's room. */
    bestsOf: async (holes: readonly string[], player: string): Promise<ReadonlyMap<string, { pro: number; assisted: number }>> => {
      const got = new Map<string, { pro: number; assisted: number }>();
      if (!isAddress(player)) return got;
      const ids = holes.slice(0, 100), who = s(player);
      // A line "<id> <pro> <assisted>" a hole. The realm's strconv is out of reach in a query: n writes the digits.
      const out = await qstr(REALM, `func() (s string) { n := func(v int) (t string) { for { t = string(rune(48+v%10)) + t; v /= 10; if v == 0 { return } } }; for _, h := range []string{${ids.map(s).join(", ")}} { e := readHole(h); p, a := bestStrokes(bestOfPlayer(e, modeOf("pro"), ${who})), bestStrokes(bestOfPlayer(e, modeOf("assisted"), ${who})); if p+a > 0 { s += h + " " + n(p) + " " + n(a) + "\\n" } }; return }()`);
      const best = (v: string) => (/^(0|[1-9]\d?)$/.test(v) && Number(v) <= RULES.maxRoundStrokes ? Number(v) : NaN); // 0: none in that mode
      for (const line of out.split("\n")) {
        const [id, pro, assisted, ...rest] = line.split(" "), b = { pro: best(pro), assisted: best(assisted) };
        if (ids.includes(id) && !rest.length && b.pro >= 0 && b.assisted >= 0 && b.pro + b.assisted > 0) got.set(id, b); // only the holes asked
      }
      return got;
    },
    /** A player's records over every version of every slot, never a copy: what progress is rebuilt from on another device. A read is a page of 300 versions, ~0.8e9 query gas at most. */
    progressOf: async (player: string): Promise<ChainBest[]> => {
      const rows: ChainBest[] = [];
      for (let after = "", page = 0; isAddress(player) && page < 40; page++) {
        const out = await qstr(REALM, `func() (s string) { p, n, last := ${s(player)}, 0, ""; courseHoles.Iterate(${s(after)}, "", func(id, v string) bool { if id == ${s(after)} { return false }; if n++; n > 300 { s += "next " + last + "\\n"; return true }; last = id; var e *entry; for m := 0; m < modes; m++ { if b, ok := bestsOf(id, m).Get(p); ok && !copiesOf(id, m).Has(p) { if e == nil { e = decodeEntry(v) }; at, period, _ := bestFields(b); top := "0"; if e.rec(m).by.String() == p { top = "1" }; s += id + " " + e.slot + " " + e.world + " " + itoa(e.par) + " " + modeNames[m] + " " + itoa(bestStrokes(b)) + " " + i64(at) + " " + i64(period) + " " + top + "\\n" } }; return false }); return }()`);
        after = "";
        for (const line of out.split("\n")) {
          if (line.startsWith("next ")) after = line.slice(5);
          const [id, slot, world, par, mode, strokes, height, period, top, ...rest] = line.split(" "), n = (v: string, max: number) => (/^\d{1,15}$/.test(v) && Number(v) <= max ? Number(v) : NaN);
          const r = { id, slot, world, par: n(par, 99), mode: mode as Mode, strokes: n(strokes, RULES.maxRoundStrokes), height: n(height, Number.MAX_SAFE_INTEGER), period: n(period, Number.MAX_SAFE_INTEGER), top: top === "1" };
          // a row as the realm writes it, or none: its strings go into keys and badges
          if (!rest.length && isHoleId(id) && /^[a-z]+\/\d{1,4}$/.test(slot) && /^[a-z]{1,16}$/.test(world) && isMode(mode) && r.par > 0 && r.strokes > 0 && r.height >= 0 && r.period >= 0 && (top === "0" || r.top)) rows.push(r);
        }
        if (!isHoleId(after)) break; // the last page
      }
      return rows;
    },
    /** These players' records on a hole in a mode, the first 50, as the realm keeps them. One read. */
    recordsOf: async (hole: string, mode: string, players: readonly string[]): Promise<ReadonlyMap<string, Kept>> => {
      const got = new Map<string, Kept>(), ps = players.filter(isAddress).slice(0, 50);
      if (!ps.length) return got;
      const out = await qstr(REALM, `func() (s string) { e, m := readHole(${s(hole)}), modeOf(${s(m(mode))}); for _, p := range []string{${ps.map(s).join(", ")}} { if v, ok := e.bests(m).Get(p); ok { s += p + " " + v + "\\n" } }; return }()`);
      for (const [p, k] of keptLines(out)) if (ps.includes(p)) got.set(p, k); // only the players asked
      return got;
    },
    /** A page of a hole's board with each row's record, up to 300 in one read. next: the next page's offset, 0 at the end. */
    boardRecords: async (hole: string, mode: string, offset = 0, limit = 300) => {
      const n = Math.max(1, Math.min(300, limit | 0)), at = Math.max(0, offset | 0);
      const out = await qstr(REALM, `func() (s string) { e, m := readHole(${s(hole)}), modeOf(${s(m(mode))}); e.board(m).IterateByOffset(${at}, ${n}, func(_, p string) bool { if r, ok := e.bests(m).Get(p); ok { s += p + " " + r + "\\n" } else { s += p + "\\n" }; return false }); return }()`);
      const lines = out.split("\n").filter(Boolean);
      return { rows: keptLines(out), next: lines.length === n ? at + n : 0 };
    },
    /** An author's holes, newest first: their current versions not hidden, MAX_OWN at most. One read. */
    holesOf: async (author: string): Promise<HoleRow[]> => {
      if (!isAddress(author)) return [];
      const out = await qstr(REALM, `func() (s string) { n := 0; byAuthor.ReverseIterate(${s(author + " ")}, ${s(author + "!")}, func(_, id string) bool { if e := find(id); e != nil { s += holeRow(e) + "\\n" }; n++; return n == ${MAX_OWN} }); return }()`);
      const rows: HoleRow[] = [];
      for (const line of out.split("\n").filter(Boolean)) {
        let r: unknown;
        try {
          r = JSON.parse(line);
        } catch {
          continue;
        }
        if (ownRow(r, author)) rows.push(r); // the author's only, every field as the realm writes it
      }
      return rows;
    },
    /** The rounds saved on these holes: each player's best in each mode, never a copy, the first MAX_SAVED a hole and mode. more: the holes that have more. One read. */
    savedOn: async (holes: readonly string[]): Promise<{ rows: Saved[]; more: Set<string> }> => {
      const ids = holes.filter(isHoleId).slice(0, MAX_SAVED_HOLES), rows: Saved[] = [], more = new Set<string>();
      if (!ids.length) return { rows, more };
      const out = await qstr(REALM, `func() (s string) { for _, id := range []string{${ids.map(s).join(", ")}} { e := find(id); if e == nil { continue }; for m := 0; m < modes; m++ { n := 0; e.bests(m).Iterate("", "", func(p, v string) bool { if n == ${MAX_SAVED} { s += "more " + id + "\\n"; return true }; n++; if !e.copies(m).Has(p) { _, period, _ := bestFields(v); s += id + " " + modeNames[m] + " " + p + " " + itoa(bestStrokes(v)) + " " + i64(period) + "\\n" }; return false }) } }; return }()`);
      for (const line of out.split("\n")) {
        const [id, mode, player, strokes, period, ...rest] = line.split(" ");
        if (id === "more" && ids.includes(mode) && player === undefined) more.add(mode);
        else if (ids.includes(id) && isMode(mode) && isAddress(player) && !rest.length && /^[1-9]\d?$/.test(strokes) && +strokes <= RULES.maxRoundStrokes && /^-?\d{1,15}$/.test(period)) {
          rows.push({ id, mode, player, strokes: +strokes, period: +period });
        }
      }
      return { rows, more };
    },
    /** A gno.land name's address, or "". */
    resolveName: (name: string) =>
      isName(name)
        ? qstr("gno.land/r/sys/users", `func() string { d, _ := ResolveName(${s(name)}); if d == nil { return "" }; return d.Addr().String() }()`).then((a) => (isAddress(a) ? a : ""))
        : Promise.resolve(""),
    /** An address's gno.land name, or "". */
    nameOf: (addr: string) =>
      isAddress(addr)
        ? qstr("gno.land/r/sys/users", `func() string { d := ResolveAddress(address(${s(addr)})); if d == nil { return "" }; return d.Name() }()`).then((n) => (isName(n) ? n : "")) // nothing a lying node could dress up
        : Promise.resolve(""),
    /** A page of every player's best on a hole, by address. next is "" at the end. */
    records: (hole: string, mode: string, after = "", limit = 100) =>
      qeval(`Records(${s(hole)}, ${s(m(mode))}, ${s(after)}, ${limit | 0})`, checks.records),
    /** A page of every course standing, by address. next is "" at the end. */
    players: (mode: string, after = "", limit = 100) => qeval(`Players(${s(m(mode))}, ${s(after)}, ${limit | 0})`, checks.players),
    nameReg,
    /** The ugnot Register asks, exactly (the registrar's registerPrice, 0 today, which governance may change); 0 with no registrar.
     *  Unread, it throws: Register refuses any other amount, and a refused transaction still costs its fee. Kept as the params are; read fresh (true) to sign. */
    namePrice: memo(async () => {
      const reg = await nameReg();
      if (!reg) return 0;
      const n = Number(((await vm(reg, "registerPrice").catch(() => "")).match(/^\((\d+) int64\)/) || [])[1]);
      if (!Number.isSafeInteger(n)) throw new Error(NAME_PRICE_UNREAD);
      return n;
    }, PARAMS_TTL),
    /** Why a name cannot be taken here, "" if it can. */
    nameProblem: async (name: string) => {
      const reg = await nameReg();
      if (!reg) return "This chain has no name registrar.";
      if (!nameShape(name)) return "Lowercase letters, digits and dashes only.";
      const bad = await qstr(reg, `func() string { if e := ValidateNymFormat(${s(name)}); e != nil { return e.Error() }; return "" }()`);
      if (bad) return bad.replace(/^namereg: /, "");
      if ((await vm("gno.land/r/sys/users", `IsNameTaken(${s(name)})`)).startsWith("(true")) return "That name is taken.";
      // the registrar also refuses a lookalike of a name taken (l/i/1, 0/o, dashes)
      return (await vm("gno.land/r/sys/users", `IsCanonicalTaken(${s(name)})`)).includes("(true bool)") ? "Too close to a name already taken." : "";
    },
    /** Many addresses' gno.land names in one read, "" for none, in order. */
    namesOf: async (addrs: readonly string[]) => {
      const ok = addrs.filter(isAddress).slice(0, 100); // checked before they go in the expression
      if (!ok.length) return [];
      const list = ok.map((a) => `address(${s(a)})`).join(", ");
      const out = await qstr("gno.land/r/sys/users", `func() string { o := ""; for _, a := range []address{${list}} { if d := ResolveAddress(a); d != nil { o += d.Name() }; o += "," }; return o }()`);
      const names = out.split(",");
      return ok.map((a, i) => ({ player: a, name: names[i] || "" }));
    },
    /** A page of the course ranking: most holes, then the best score against par. next is 0 at the end. */
    courseLeaderboard: (offset = 0, limit = 10, mode = "assisted") =>
      qeval(`CourseLeaderboard(${s(m(mode))}, ${offset | 0}, ${limit | 0})`, checks.courseLeaderboard),
    /** A player's place on a hole's board. rank 0: not on it. */
    holeRank: (hole: string, mode: string, player: string) => qeval(`HoleRank(${s(hole)}, ${s(m(mode))}, address(${s(player)}))`, checks.holeRank),
    /** A player's best on a hole in a mode with its period and shots, or null: the ghost a duel races. */
    ghost: (hole: string, mode: string, player: string) =>
      isAddress(player)
        ? qeval(`Ghost(${s(hole)}, ${s(m(mode))}, address(${s(player)}))`, checks.ghost).then((g) => (g && g.player === player && g.mode === m(mode) && (g.hole === hole || g.hole.startsWith(hole + "/")) ? g : null)) // the one asked for, or none
        : Promise.resolve(null),
    /** A page of a hole's board. players counts the named, finished everyone. next is 0 at the end. */
    holeLeaderboard: (hole: string, offset = 0, limit = 10, mode = "assisted") =>
      qeval(`HoleLeaderboard(${s(hole)}, ${s(m(mode))}, ${offset | 0}, ${limit | 0})`, checks.holeLeaderboard),
    /** A player's round under way on a hole, or null: none, holed or Reset. */
    round: (hole: string, player: string) => qeval(`Round(${s(hole)}, address(${s(player)}))`, checks.round),
    /** What a transaction's calls returned, as the node printed them, from its hash in base64 or hex. null: no such transaction. Refused when it failed. */
    txResult: async (hash: string) => {
      let hex = "";
      try {
        hex = /^(0x)?[0-9a-f]{64}$/i.test(hash) ? hash.replace(/^0x/i, "") : [...atob(hash)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
      } catch {}
      if (hex.length !== 64) throw refused("Not a transaction hash.");
      const body = await rpcGet<{ error?: unknown; result?: { tx_result?: { ResponseBase?: { Error?: unknown; Log?: string; Data?: string } } } }>(`/tx?hash=0x${hex}`);
      const r = body.result && body.result.tx_result && body.result.tx_result.ResponseBase;
      // the realm's own sentence for the player; the VM's whole log stays on the error
      if (r && r.Error) throw refused(refusal(r.Log) || "The transaction failed.", r.Log);
      return r ? utf8(r.Data || "") : null;
    },
  };
}
export type Chain = ReturnType<typeof makeChain>;

/** What tells a chain's realm from another: what this browser keeps of a chain is kept under it. */
export type Which = Pick<Chain, "chainId" | "genesis" | "realm">;
export const whichOf = async (chain: Which) => `${await chain.chainId()}|${await chain.genesis()}|${chain.realm}`;

/** A path the build names for its node or gnoweb ("/rpc"), put on the page's own origin. A URL as it is. */
const onPage = (v: string) => (v.startsWith("/") && typeof location !== "undefined" ? location.origin + v : v);
/** The build's node and gnoweb, each a URL: this machine's by default. */
export const buildRpc = () => onPage(process.env.NEXT_PUBLIC_RPC || DEFAULT_RPC);
export const buildWeb = () => onPage(process.env.NEXT_PUBLIC_WEB || DEFAULT_WEB);

/** An RPC or gnoweb address from the page's link, taken only from an allowlist: this machine, the build's hosts, *.gno.land, NEXT_PUBLIC_ALLOWED_HOSTS. A link must not point the game and Adena at a look-alike node. */
export function safeEndpoint(given: string | null | undefined, fallback: string, pinned = pinnedPage()) {
  if (!given || pinned) return fallback;
  try {
    const u = new URL(given);
    const local = isLoopback(u.hostname);
    const ok = local ? /^https?:$/.test(u.protocol) : u.protocol === "https:" && allowedHost(u.hostname);
    if (ok) return u.origin + u.pathname.replace(/\/$/, "");
  } catch {}
  return fallback;
}
/** A built site on a public address plays its own chain only: ?rpc= could send the wallet to a look-alike realm. */
const pinnedPage = () => process.env.NODE_ENV === "production" && typeof location !== "undefined" && !isLoopback(location.hostname);
function allowedHost(h: string) {
  const list = [hostOf(process.env.NEXT_PUBLIC_RPC || ""), hostOf(process.env.NEXT_PUBLIC_WEB || ""), ...(process.env.NEXT_PUBLIC_ALLOWED_HOSTS || "").split(",").map((x) => x.trim())].filter(Boolean);
  return h === "gno.land" || h.endsWith(".gno.land") || list.includes(h);
}

// a realm or package path as the chain names it, and nothing else
const PKG = /^gno\.land\/[rp]\/[\w/.-]+$/;
/** A realm's path as the chain names it, and nothing else. */
export const PKG_PATH = /^gno\.land\/r\/[\w/.-]+$/;
const ADDR = /^g1[0-9a-z]{38}$/;
// a community hole's short name, as golf's validSlug takes it
const SLUG = "[a-z0-9-]{1,32}", ONE_SLUG = new RegExp(`^${SLUG}$`);
/** Whether s is a community hole's short name: 1 to 32 lower-case letters, digits and dashes. */
export const isSlug = (s: unknown) => typeof s === "string" && ONE_SLUG.test(s);
/** A text's length as a realm counts it (a Go string's len): its UTF-8 bytes. */
export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;
// a data hole: a course slot "garden/7" or its version "garden/7/v2", a
// community hole "<address>/<slug>" or its version
const DATA = new RegExp(`^([a-z]{1,16}/[1-9]\\d{0,2}|g1[0-9a-z]{38}/${SLUG})(/v[1-9]\\d*)?$`);
/** Whether s names a hole: a realm's path, or a data hole's id or alias. */
export const isHoleId = (s: unknown) => PKG.test(String(s)) || DATA.test(String(s));
// A data hole's version: its alias, then "/v<n>". A community hole's slug may itself be "v3".
const VERSION_ID = new RegExp(`^([a-z]{1,16}/[1-9]\\d{0,2}|g1[0-9a-z]{38}/${SLUG})/v[1-9]\\d*$`);
/** Whether s is a data hole's version ("garden/7/v2"): its data never changes, unlike an alias's. */
export const isVersion = (s: unknown) => VERSION_ID.test(String(s));
/** The most holes holesOf reads of an author's (their newest). */
const MAX_OWN = 24;
/** The most holes savedOn reads at once, and the most rounds a hole and mode. */
export const MAX_SAVED_HOLES = 12, MAX_SAVED = 100;
/** Whether r is one of author's community holes, every field as holeRow writes it. */
function ownRow(r: unknown, author: string): r is HoleRow {
  if (!isObj(r) || typeof r.id !== "string" || !isHoleId(r.id) || !r.id.startsWith(author + "/") || r.official !== false) return false;
  if (!strs(r, "name", "world", "next") || !/^[a-z]{1,16}$/.test(r.world as string) || !nums(r, "plays", "best", "proBest", "par", "order")) return false;
  return r.slot === undefined || r.slot === r.id.replace(/\/v\d+$/, "");
}
/** A best as the realm keeps it (recordsOf). */
export interface Kept { strokes: number; height: number; period: number; shots: string }
/** One of a player's records. top: it holds the hole's record in that mode. */
export interface ChainBest { id: string; slot: string; world: string; par: number; mode: Mode; strokes: number; height: number; period: number; top: boolean }
// a kept best's shots: "angle,power,tick" (%.4f, %.4f, %d) joined by ";"
const SHOTS = /^-?\d{1,3}\.\d{4},\d{1,2}\.\d{4},-?\d{1,4}(;-?\d{1,3}\.\d{4},\d{1,2}\.\d{4},-?\d{1,4})*$/;
/** recordsOf's lines, "<player> <strokes> <height> <period> <shots>". Any line not as the realm writes it is dropped. */
function keptLines(out: string): [string, Kept][] {
  const got: [string, Kept][] = [];
  for (const line of out.split("\n")) {
    const [p, strokes, height, period, shots, ...rest] = line.split(" ");
    if (isAddress(p) && !rest.length && /^[1-9]\d?$/.test(strokes) && +strokes <= RULES.maxRoundStrokes && /^\d+$/.test(height) && /^-?\d+$/.test(period) && SHOTS.test(shots || "") && shots.split(";").length === +strokes)
      got.push([p, { strokes: +strokes, height: +height, period: +period, shots }]);
  }
  return got;
}
/** Whether s is a gno.land address (g1…, bech32, lower case). */
export const isAddress = (s: unknown) => typeof s === "string" && ADDR.test(s);
/** An address shortened: its first head and last tail characters ("g1jg8mtu…sqf5"). */
export const shortAddr = (a: string, head = 8, tail = 4) => `${String(a).slice(0, head)}…${String(a).slice(-tail)}`;

const PULL_SHARE = 0.24; // a pull this share of the viewport's short side is full power
/** How far a pull goes to full power on a vw × vh screen (px). */
export const pullFull = (vw: number, vh: number) => Math.max(120, Math.min(vw, vh) * PULL_SHARE);
/** The pull as a shot, in CSS pixels against the viewport's short side: pixel density, zoom and frame rate change nothing. Angle and power are rounded here, once, to what the chain is sent. */
export function pullShot(px: number, vw: number, vh: number, angleRad: number, maxPower: number = RULES.maxPower) {
  const full = pullFull(vw, vh);
  const power = Math.round(Math.min(px / full, 1) * maxPower * 100) / 100;
  let deg = (angleRad * 180) / Math.PI;
  // in [0, 360): 359.996 rounds to 0, as the chain records it, not to 360
  deg = (Math.round((((deg % 360) + 360) % 360) * 100) / 100) % 360;
  return { deg, power };
}

/** One shot as the realm parses it: the same string goes to SimulateRound and to PlayRound. */
export const shotOf = (angleDeg: number, power: number, tick?: number | null) => `${f(angleDeg)},${f(power)}` + (tick == null ? "" : `,${tick | 0}`);
/** A round's shots as the realm stores them ("%.4f,%.4f,%d", tick 0 when none), from a list of shotOf's or the chain's ";"-joined string. */
export const roundShots = (shots: string | readonly string[]) =>
  (typeof shots === "string" ? shots.split(";") : shots)
    .map((x) => {
      const [a, p, t] = x.split(",");
      return shotOf(Number(a), Number(p), Number(t) || 0);
    })
    .join(";");
