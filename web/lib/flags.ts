// The bot check's list, one a chain, served at /flags/<chain id>/flags.json, as the boards read it: only what it should hold, from the chain the game plays on.
import { isAddress } from "./chain";
import { PLAYS_LIKE_A_PROGRAM } from "./botproof";

/** What the check says of one player: a score in 0..1, hidden from HIDE_AT, and why in plain words. */
export interface Flag { score: number; said: string[]; proof?: boolean }
export type Flags = Readonly<Record<string, Flag>>;
export const HIDE_AT = 0.5;
/** The bot check runs every 12 hours: a list a day and a half old missed two runs. */
export const STALE_HOURS = 36;
// past this a list is not read at all; a few hundred hidden players are some 30 kB
const MAX_BYTES = 1 << 20, MAX_SAID = 3, MAX_WORDS = 120;

/** Where the site serves a chain's list (netlify.toml); a chain id not of a path segment's shape reads none. */
export const flagsURL = (chainId: string) => `/flags/${/^[\w.-]{1,64}$/.test(chainId) && !/^\.+$/.test(chainId) ? chainId : "none"}/flags.json`;

/** The list, read: the flags, and its age in hours, NaN if unknown. No flags if it is too big, not JSON, or another chain's. */
export function readFlags(text: string, chainId: string, now = Date.now()) {
  const none = { flags: {} as Flags, hours: NaN };
  if (text.length > MAX_BYTES) return none;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return none; }
  if (!j || typeof j !== "object") return none;
  const { flags, updated, chain } = j as Record<string, unknown>;
  const hours = typeof updated === "string" && updated ? (now - Date.parse(updated)) / 3.6e6 : NaN;
  if (typeof chain === "string" && chain && chain !== chainId) return { ...none, hours };
  const out: Record<string, Flag> = {};
  if (flags && typeof flags === "object")
    for (const [p, f] of Object.entries(flags as Record<string, unknown>)) {
      if (!isAddress(p) || !f || typeof f !== "object") continue;
      const { score, said, proof } = f as Record<string, unknown>;
      if (typeof score !== "number" || !(score >= 0 && score <= 1)) continue;
      const words = Array.isArray(said) ? said.filter((x): x is string => typeof x === "string").slice(0, MAX_SAID).map((x) => x.slice(0, MAX_WORDS)) : [];
      out[p] = { score, said: words, ...(proof === true ? { proof } : {}) };
    }
  return { flags: out as Flags, hours };
}

/** What a board fetches a list with: fetch's answer, as much of it as is read. */
type Get = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
/** The list, read once a visit. None for this chain (a 404: the bot check has not run on it yet) is no list for the visit, and no alarm:
 *  nothing was ever there to go stale. Any other failure hides nobody, is read again next time, and is said, as a stale list is. */
export function flagsReader(get: Get, said: (hours: number) => void) {
  let once: Promise<ReturnType<typeof readFlags>> | null = null;
  return (chain: { chainId(): Promise<string> }) =>
    (once ||= chain.chainId()
      .then((id) =>
        get(flagsURL(id)).then((r) => {
          if (r.status === 404) return readFlags("", "");
          if (!r.ok) throw new Error(String(r.status));
          return r.text().then((text) => {
            const f = readFlags(text, id);
            if (stale(f.hours)) said(Number.isFinite(f.hours) ? Math.round(f.hours) : -1);
            return f;
          });
        })
      )
      .catch(() => ((once = null), said(-1), readFlags("", ""))));
}

/** Whether a list is too old or says nothing of its age: its run stopped, or never ran. */
export const stale = (hours: number) => !(hours <= STALE_HOURS);

export const hidden = (f: Flag | false | undefined): f is Flag => !!f && f.score >= HIDE_AT;
/** Why a player is hidden, in plain words. */
export const whyHidden = (f: Flag) => f.said.join("; ") || PLAYS_LIKE_A_PROGRAM;

/** Rows with the hidden ones taken out unless all are shown, and the count taken out. */
export function screen<R extends { player: string }>(rows: readonly R[], flags: Flags, all: boolean) {
  const out = all ? rows : rows.filter((r) => !hidden(flags[r.player]));
  return { rows: out, hidden: rows.length - out.length };
}
