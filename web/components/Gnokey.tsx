"use client";

import { useEffect, useState, type ReactNode } from "react";
import { gnokeyPlan, gnokeyPaste, gnokeyLate, chainSplit, saveCalls, saveSims, simGas, outOfGas, GNOKEY_ADDR_KEY, PRICE, type SimCall } from "@/lib/adena";
import { Button } from "@/components/ui";
import { messageOf } from "@/lib/words";
import { useCopied } from "@/components/hooks";
import { errorKind, isAddress, type Chain } from "@/lib/chain";

// The calls Adena would sign, as one paste for a terminal with gnokey (bash or zsh).
const KEY = "gnogolf.gnokey"; // the player's key name, kept in this browser
// any name gnokey takes, quoted for the shell: no quote, backslash or control character
const keyOk = (k: string) => /^[^'\\\u0000-\u001f]{1,64}$/.test(k);
const saved = (k: string) => () => {
  try {
    return localStorage.getItem(k) || "";
  } catch {
    return "";
  }
};
const keep = (k: string, v: string) => {
  try { localStorage.setItem(k, v.trim()); } catch {}
};

/** A gnokey paste: the key's name, the commands and Copy. note replaces the line beside Copy; hold: Copy waits under this label; hide: nothing to copy. */
function Panel({ summary, open, onOpen, txs, when = "", paste, note, done, hold, hide = false, onCopy, children }: {
  summary: string | null; open?: boolean; onOpen?: () => void; txs: number; when?: string; paste: (who: string) => string;
  note?: ReactNode; done: (copied: boolean) => ReactNode; hold?: string; hide?: boolean; onCopy?: () => void; children?: ReactNode;
}) {
  const [copied, copyText] = useCopied(1600);
  const [out, setOut] = useState(false); // copied once: the line may say what next
  const [key, setKey] = useState(saved(KEY));
  const name = key.trim(), ready = keyOk(name);
  // what is shown is what is copied
  const all = paste(`'${ready ? name : "YOUR_KEY_NAME"}'`);
  const onKey = (v: string) => (setKey(v), keep(KEY, v));
  const copy = () => (setOut(true), onCopy && onCopy(), void copyText(all));
  const box = (
      <div className="details__box gnokey__box">
        <ol className="gnokey__steps">
          <li>Your gnokey key&apos;s name (<code>gnokey list</code> shows them). It pays the fee, shown before you send.
            <input className="gnokey__key" value={key} onChange={(e) => onKey(e.target.value)} placeholder="my-key" aria-label="Your gnokey key name" aria-invalid={!!name && !ready} spellCheck={false} autoCapitalize="off" autoComplete="off" />
            {name && !ready && <small className="gnokey__bad">A key name here can&apos;t hold a quote ( &apos; ) or a backslash.</small>}
          </li>
          <li>Copy it, paste it in a terminal (macOS, Linux or WSL) and type your key&apos;s password ({txs === 1 ? "once" : `${txs} times: one per transaction`}).{when}</li>
        </ol>
        {!hide && <pre className="mono gnokey__code">{all}</pre>}
        <div className="gnokey__row">
          <Button variant="primary" className="gnokey__copy" disabled={!ready || !!hold || hide} onClick={copy}><span aria-live="polite">{copied ? "Copied" : hold || "Copy"}</span></Button>
          <span className="real__fine">{note || (ready ? done(out) : "Type your key name first.")}</span>
        </div>
        {children}
      </div>
  );
  // no summary: the caller has its own fold
  if (summary === null) return <div className="details gnokey">{box}</div>;
  return (
    <details className="details gnokey" open={open} onToggle={(e) => e.currentTarget.open && onOpen && onOpen()}>
      <summary>{summary}</summary>
      {box}
    </details>
  );
}

/** The gnokey key's address, typed once and kept in this browser: [the address, or "" until it is one; its field]. what: what it is asked for. */
export function useKeyAddress(what: string) {
  const [addr, setAddr] = useState(saved(GNOKEY_ADDR_KEY));
  const typed = addr.trim(), who = isAddress(typed) ? typed : "";
  const field = (
    <label className="gnokey__addr">
      Your key&apos;s address (g1…, <code>gnokey list</code> shows it), {what}
      <input className="gnokey__key" value={addr} onChange={(e) => (setAddr(e.target.value), keep(GNOKEY_ADDR_KEY, e.target.value))} placeholder="g1…" aria-invalid={!!typed && !who} spellCheck={false} autoCapitalize="off" autoComplete="off" />
      {typed && !who && <small className="gnokey__bad">That is not a gno.land address: g1 and 38 more letters and digits.</small>}
    </label>
  );
  return [who, field] as const;
}

/** A round's save with gnokey. onSent: "It did", with the address to ask the chain for: me, else the key's typed here. */
export default function Gnokey({ s, chain, price, chainId, me, onSent }: {
  s: Parameters<typeof gnokeyPlan>[0] | null; chain: Chain | null; price: number; chainId: string | null; me?: string | null; onSent: (player: string) => void;
}) {
  const [out, setOut] = useState(""); // the round last copied
  const [keyAddr, addrField] = useKeyAddress("to size the fees and check the save here. Optional."); // with no account connected
  const who = me || keyAddr;
  // the commits as the chain cuts them, asked when the panel opens: the split an Adena save sends
  const round = s ? `${s.id}#${(s.shots || []).join(";")}#${s.period}` : "";
  // refused: the chain refused the round, no paste is offered. A node that did not answer leaves the model's split.
  const [split, setSplit] = useState<{ round: string; parts: readonly (readonly [number, number])[] | null; bad?: string; refused?: boolean } | null>(null);
  // the gas price read fresh as the panel opens (the page's may be minutes old): a fee under the block's price is refused
  const [fresh, setFresh] = useState<number | null>(null);
  const ask = () => {
    if (chain) void chain.gasPrice(true).then(setFresh, () => {});
    if (!s || !chain || !s.id || s.period == null || (split && split.round === round)) return;
    setSplit({ round, parts: null });
    chainSplit(chain, { ...s, id: s.id }, s.period)
      .then((parts) => setSplit((v) => (v && v.round === round ? { round, parts } : v)))
      .catch((e: unknown) => setSplit((v) => (v && v.round === round ? { round, parts: null, bad: messageOf(e), refused: errorKind(e) !== "down" } : v)));
  };
  const mine = split && split.round === round ? split : null;
  const checking = !!mine && !mine.parts && !mine.bad;
  // The gas of each commit, simulated from the key's address once the chain cut the round (gnokeyPlan's used): asked when
  // the panel opened, again for another address or cut. With no address, or a simulation the chain or the node refused, the model's.
  const calls = s && chain && mine && !checking && !mine.refused ? saveCalls(s, chain.realm, mine.parts) : null;
  const simKey = calls && who ? `${who}#${JSON.stringify(calls.calls)}` : "";
  const [sims, setSims] = useState<{ k: string; used?: readonly number[] | null } | null>(null);
  useEffect(() => {
    if (!simKey || !chain || !calls) return;
    let live = true;
    setSims({ k: simKey });
    saveSims(chain, who, calls.calls).then((used) => live && setSims({ k: simKey, used }), () => live && setSims({ k: simKey, used: null }));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- calls and who by simKey
  }, [chain, simKey]);
  const sim = sims && sims.k === simKey ? sims : null, simming = !!sim && sim.used === undefined;
  if (!s || !chain) return null;
  const plan = gnokeyPlan(s, { realm: chain.realm, price: fresh ?? price, chainId, rpc: chain.rpc, parts: mine && mine.parts, used: sim && sim.used });
  if (!plan.length) return null;
  return (
    <Panel summary="Save with gnokey instead" onOpen={ask} txs={plan.length} when=" It works while this round's weather lasts: see its countdown."
      paste={(key) => gnokeyPaste(plan, key, gnokeyLate(s.period, chain))} hide={!!(mine && mine.refused)} hold={checking || simming ? "Checking…" : undefined} onCopy={() => setOut(round)}
      note={mine && mine.bad ? <span className="gnokey__bad">{mine.bad}</span> : checking ? "Asking the chain how it cuts this round…" : simming ? "Asking the chain what each transaction uses…" : undefined}
      done={() => <>Saved when it prints <b>OK!</b> and a <b>TX HASH</b> for each.{out === round && (who ? <> <button className="linkish" onClick={() => onSent(who)} aria-label="It did: check the chain for this round">It did</button></> : " Give your key's address below to check it here.")}</>}>
      {/* no account connected: the key's address says whom to ask the chain for, and sizes each transaction's fee */}
      {!me && addrField}
    </Panel>
  );
}

/** The gas these calls from who use in one transaction as the chain stands (simGas), asked again when they change: undefined while asked,
 *  null with no address or calls, or when the chain or the node refused the simulation; Infinity when they need more than MAX_GAS (outOfGas). */
export function useSimGas(chain: Chain, who: string | null | undefined, calls: readonly SimCall[] | null) {
  const k = who && calls ? `${who}#${JSON.stringify(calls)}` : "";
  const [got, setGot] = useState<{ k: string; gas: number | null } | null>(null);
  useEffect(() => {
    if (!k || !who || !calls) return;
    let live = true;
    simGas(chain, who, calls).then((gas) => live && setGot({ k, gas }), (e: unknown) => live && setGot({ k, gas: outOfGas(e) ? Infinity : null }));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- who and calls by k
  }, [chain, k]);
  return !k ? null : got && got.k === k ? got.gas : undefined;
}

/** Another transaction as a gnokey paste. plan: its commands at this chain's id and gas price; when empty, why says what is missing. web: the same on gnoweb. hold: Copy waits under "Checking…". */
export function GnokeyTx({ chain, plan, why, summary, open, web, onSent, hold, children }: {
  chain: Chain; plan: (at: { chainId: string | null; price: number }) => readonly string[]; why: string;
  summary: string | null; open?: boolean; web: ReactNode; onSent?: () => void; hold?: boolean; children?: ReactNode;
}) {
  const [at, setAt] = useState<{ chainId: string | null; price: number }>({ chainId: null, price: PRICE });
  // the price read fresh as the panel opens (a fee under the block's price is refused), the page's kept one before; with no fold
  // of its own (summary null) it opens as it mounts: its caller's fold mounts it once opened (Golf.tsx's name with gnokey)
  const reprice = () => void chain.gasPrice(true).then((price) => setAt((a) => ({ ...a, price })), () => {}), folded = summary === null;
  useEffect(() => {
    let live = true;
    void chain.chainId().then((chainId) => live && setAt((a) => ({ ...a, chainId })), () => {});
    void chain.gasPrice(folded).then((price) => live && setAt((a) => ({ ...a, price })), () => {});
    return () => void (live = false);
  }, [chain, folded]);
  const list = plan(at);
  return (
    <Panel summary={summary} open={open} onOpen={reprice} txs={Math.max(1, list.length)} paste={(who) => gnokeyPaste(list, who)} hide={!list.length}
      hold={hold ? "Checking…" : undefined} note={!list.length ? why : hold ? "Asking the chain what it uses…" : undefined}
      done={(copied) => <>Done when it prints <b>OK!</b> and a <b>TX HASH</b>{list.length > 1 && " for each"}.{copied && onSent && <> <button className="linkish" onClick={onSent}>It did</button></>}</>}>
      {children}
      <p className="real__fine gnokey__web">{web}</p>
    </Panel>
  );
}
