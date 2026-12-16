"use client";

// Saving a round on the chain: its cost, the name that goes with it, what stands in its way, and the save itself.
import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Game, Snapshot } from "@/lib/engine";
import { isTouch } from "@/lib/device";
import { BYTE_PRICE, roundShots, wait, within } from "@/lib/chain";
import type { HoleRow } from "@/lib/types";
import { hasAdena, onOurNode, recordRound, chainSplit, readBack, replayDiffers, gasOf, roundGas, shortOf, depositBytes, nameBytes, nameGas, PRICE, type Account, type SendError } from "@/lib/adena";
import { cardKey, markOnChain, type Card } from "@/lib/card";
import { messageOf, strokesWord } from "@/lib/words";
import { saveOf, saveBy, costLine, roundOf, sentKey, type Rec, type SaveOf } from "@/lib/save";
import { networkOf } from "@/lib/network";
import { register, track, trackError, failure, saveBlock, type Events, type WalletFrom } from "@/lib/analytics";
import { useNameCheck, type useRankNudge } from "@/components/Leaderboard";
import type { Config } from "@/components/game/useConfig";

// A save's storage deposit, in ugnot. saved null (not known yet) counts as a first save, the larger.
const depositOf = (saved: boolean | null, bytePrice: number, firstOnCourse: boolean, strokes: number) => depositBytes(saved !== true, firstOnCourse, strokes) * bytePrice;

// pending: the round kept through a reload. sentRounds: the rounds whose last commit went. movedGhosts, setSaves: the duel is told of a round saved.
export function useSave({ game, cfg, s, holedNow, allList, chainId, chainUp, account, me, record, setRecord, roundKey, canSave, pending, pendingNow, keepPending, setPendingRec, saving, sentRounds, markSent, nudge, nameStem, setNameStem, setNamedAs, award, setOnChainCard, setReal, movedGhosts, setSaves }: {
  game: RefObject<Game | null>;
  cfg: Config | null;
  s: Snapshot | null;
  holedNow: boolean;
  allList: readonly HoleRow[];
  chainId: string | null;
  chainUp: boolean;
  account: Account | null;
  me: string | null;
  record: Rec;
  setRecord: (rec: Rec) => void;
  roundKey: RefObject<string>;
  canSave: boolean;
  pending: SaveOf | null;
  pendingNow: RefObject<SaveOf | null>;
  keepPending: (r: SaveOf | null) => void;
  setPendingRec: (rec: { round: string; rec: Rec } | null) => void;
  saving: RefObject<boolean>;
  sentRounds: Map<string, Rec>;
  markSent: (key: string, rec: Rec) => void;
  nudge: ReturnType<typeof useRankNudge>;
  nameStem: string;
  setNameStem: (stem: string) => void;
  setNamedAs: (name: string) => void;
  award: (ids: readonly string[], hole: string | null | undefined) => void;
  setOnChainCard: (card: Card) => void;
  setReal: (from: WalletFrom) => void;
  movedGhosts: RefObject<Set<string>>;
  setSaves: Dispatch<SetStateAction<number>>;
}) {
  // Read before the click, so the click opens Adena at once: a browser may block a wallet window opened after a long wait.
  const [gasPrice, setGasPrice] = useState(PRICE);
  const [funds, setFunds] = useState<number | null>(null);
  const [ourNode, setOurNode] = useState<boolean | null>(null); // is Adena's active network this node?
  const [slowSign, setSlowSign] = useState(false); // Adena open for more than 10 s
  const [bytePrice, setBytePrice] = useState(BYTE_PRICE); // ugnot per stored byte
  const [namePay, setNamePay] = useState<number | null>(0); // what Register asks, in ugnot (null: unread; the save reads it again as it signs)
  const [best, setBest] = useState<number | null>(null); // this player's best on this hole, in this round's mode (0: none; null: unknown)
  const saved = best == null ? null : best > 0;
  const [bestAsked, setBestAsked] = useState(""); // the hole and mode whose best was asked, answered or not
  const [ghostHere, setGhostHere] = useState(false); // a best of theirs here in either mode: their link can dare
  // the player's saved holes on the course, per mode; null: not read
  const [onCourse, setOnCourse] = useState<{ assisted: number; pro: number } | null>(null);
  // the round on offer: the won one while it can be saved, else the one kept through a reload
  const winning = !!(s && s.holed && s.id && canSave);
  const toSave: SaveOf | null = winning && s && s.id ? { ...s, id: s.id } : pending;
  const saveId = toSave ? toSave.id : "";
  const saveMode = toSave && toSave.roundMode === "pro" ? "pro" : "assisted";
  useEffect(() => {
    setBest(null);
    setBestAsked("");
    setGhostHere(false);
    setOnCourse(null);
    if (!account || !saveId || !game.current) return;
    let live = true;
    const c = game.current.chain;
    void Promise.all([within(c.bests(saveId, "assisted", [account.address])), within(c.bests(saveId, "pro", [account.address]))])
      .then(([a, p]) => live && (setBest((saveMode === "pro" ? p : a).rows[0]?.strokes ?? 0), setGhostHere(a.rows.length + p.rows.length > 0)))
      .catch(() => {})
      .finally(() => live && setBestAsked(`${saveId}#${saveMode}`));
    void Promise.all([within(c.rank("assisted", account.address)), within(c.rank("pro", account.address))])
      .then(([a, p]) => live && setOnCourse({ assisted: a.holes, pro: p.holes }))
      .catch(() => {});
    return () => void (live = false);
  }, [account, saveId, saveMode, holedNow, game]);
  const waiting = record?.at === "signing" && record.of === undefined; // Adena open, the round in one transaction
  // A player without a name gives one with the save, on a hole that ranks.
  // A kept round goes by its own hole, not the one on screen; an archived or community hole ranks nobody.
  const keptRanks = !!pending && pending.official !== false && !allList.find((h) => h.id === pending.id)?.next;
  const askName = !!(account && toSave && (winning ? nudge.noName : keptRanks && nudge.isNamed === false));
  const nameCheck = useNameCheck(askName && game.current ? game.current.chain : null, nameStem, "save");
  const typed = { check: nameCheck, set: setNameStem };
  const saveName = askName && nameStem && nameCheck.ready ? nameCheck.name : null;
  // No finish yet on the course in this mode: a dearer first save. A name's Claim seats every best of the player's.
  const firstOnCourse = !!onCourse && onCourse[saveMode] === 0;
  const bests = onCourse ? { ...onCourse, [saveMode]: onCourse[saveMode] + (saved === true ? 0 : 1) } : { assisted: 0, pro: 0, [saveMode]: 1 };
  // what the name's Claim seats: unknown (its most) until the player's standings are read
  const claimed = onCourse ? bests.assisted + bests.pro : null;
  // a name goes only once they are: unread, its Claim would ask a whole course's gas (nameGas(null), 1.9 GNOT kept)
  const nameReady = !askName || (nameCheck.ready && (!saveName || claimed != null));
  // the gas of every commit, the name included
  const saveGas = toSave ? roundGas(toSave, toSave.shots.length) + (saveName ? nameGas(claimed) : 0) : 0;
  const saveDeposit = depositOf(saved, bytePrice, firstOnCourse, toSave ? toSave.strokes : 0) + (saveName ? nameBytes([bests.assisted, bests.pro]) * bytePrice : 0);
  const mainnet = networkOf((cfg && cfg.rpc) || "") === "mainnet"; // its GNOT is the real one
  // a round no better than the player's best there: the chain keeps the best
  const moot = !!(best && toSave && toSave.strokes >= best);
  const costNow = toSave ? costLine(saveGas, gasPrice, saved, saveDeposit, !mainnet) + (saveName && namePay ? `, and ${namePay / 1e6} ${mainnet ? "" : "test "}GNOT for the name` : "") + (moot ? `. Your best here is ${strokesWord(best || 0)}: this round would not change it` : "") : null;
  // a phone with no wallet cannot save here
  const phoneOnly = !account && isTouch() && !hasAdena();
  // saving is the win card's main action only while it would get somewhere
  const pushSave = canSave && !phoneOnly && !moot;
  // The round won is kept while a save would get somewhere; otherwise the one kept for it goes.
  useEffect(() => {
    if (!s || !s.holed || !s.id) return;
    const r = saveOf({ ...s, id: s.id });
    if (!pushSave) return void (pendingNow.current && roundOf(pendingNow.current) === roundOf(r) && keepPending(null));
    keepPending(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- s as the hole is won, not each of its frames
  }, [holedNow, pushSave]);
  // the place the round would take on its board: none when it would not change the player's best
  const rankAt = moot ? 0 : nudge.at;
  const lackNow = toSave && account && funds != null ? shortOf(saveGas, gasPrice, saveDeposit, funds, (saveName && namePay) || 0) : null;
  useEffect(() => {
    if (!waiting) return setSlowSign(false);
    const t = setTimeout(() => setSlowSign(true), 10000);
    return () => clearTimeout(t);
  }, [waiting]);
  useEffect(() => {
    if (!account || !game.current) return;
    // what lands after the account changed (or the page went) is dropped
    let live = true;
    const land = <T,>(f: (v: T) => void) => (v: T) => live && f(v);
    const c = game.current.chain;
    void within(c.gasPrice()).then(land(setGasPrice)).catch(() => {});
    void within(c.balance(account.address)).then(land(setFunds)).catch(() => live && setFunds(null));
    void within(c.storagePrice()).then(land(setBytePrice)).catch(() => {});
    // read again when a hole is won, and on coming back to the tab, from the faucet most likely
    const back = () => document.visibilityState === "visible" && void within(c.balance(account.address)).then(land(setFunds)).catch(() => {});
    document.addEventListener("visibilitychange", back);
    return () => ((live = false), document.removeEventListener("visibilitychange", back));
  }, [account, holedNow, chainUp, game]);
  // Adena's network against this page's chain (Adena's own answer, no RPC): asked again once the chain id is known and when a hole is won
  useEffect(() => {
    if (!account || !game.current) return;
    let live = true;
    void onOurNode(game.current.chain.rpc, chainId).then((v) => live && setOurNode(v));
    return () => void (live = false);
  }, [account, holedNow, chainUp, chainId, game]);
  // what Register asks, read only once a name is asked with the save (kept as the params are; read fresh as it signs)
  useEffect(() => {
    if (!askName || !game.current) return;
    let live = true;
    void within(game.current.chain.namePrice()).then((v) => live && setNamePay(v)).catch(() => live && setNamePay(null));
    return () => void (live = false);
  }, [askName, game]);
  // A hole won: the chain's clock is read again for the save's countdown. (The gas price: an account's read above;
  // a gnokey paste reads it fresh as its panel opens, and a save after an "insufficient fee".)
  useEffect(() => {
    if (!holedNow || !game.current) return;
    game.current.chain.sync().catch(() => {});
  }, [holedNow, game]);

  // a step missing (no wallet, too few GNOT): the click opens the checklist, which saves from there
  const block = saveBlock({ adena: hasAdena(), account: !!account, lack: lackNow, elsewhere: ourNode === false });
  // the waiting round's card has no name field: the checklist has it
  const savePending = () => {
    if (!pending) return;
    const blocked = block || (keptRanks && nudge.isNamed === false ? "no_name" : null);
    track("save_clicked", { from: "pending", blocked });
    if (blocked) return setReal("pending");
    keptSave();
  };
  // send false: a gnokey save, only asked of the chain, for who's address
  const keptSave = (send = true, who = "") => {
    const r = pending;
    if (!r) return;
    const round = roundOf(r);
    // alive: the round is still the one kept; forgotten or replaced, no later part goes
    void saveRound(r, (rec) => setPendingRec({ round, rec }), () => !!pendingNow.current && roundOf(pendingNow.current) === round, saveName, send, who);
  };

  // saves the round the win card offers; send and who as keptSave's
  async function recordIt(send = true, who = "") {
    if (send && block) return setReal("card");
    if (!s || !game.current || !s.id) return;
    const r = { ...s, id: s.id }, round = roundOf(r);
    await saveRound(r, (rec) => roundKey.current === round && setRecord(rec), () => roundKey.current === round, saveName, send, who);
  }
  // a gnokey save said done, for the round on offer
  const gnokeySaved = (who: string) => (winning ? void recordIt(false, who) : keptSave(false, who));

  /** Puts a finished round on the chain, one signed commit after another, then reads it back. alive: the player is still on it. send false: only asks whether the chain holds it as who's best. */
  async function saveRound(r: SaveOf, land: (rec: Rec) => void, alive: () => boolean, name: string | null, send = true, who = "") {
    // the player the chain is asked about; only the account connected sends
    const player = (!send && who) || me;
    if (!player || (send && !account) || !game.current) return;
    // busy before anything is awaited: a second click must not start a second save
    if (saving.current) return;
    // A round that went through is not sent again: the chain would play it again and charge for it.
    // One the chain could not confirm yet is read again, not sent.
    const key = sentKey(game.current.chain, player, r), sentAs = sentRounds.get(key);
    if (sentAs && !(sentAs.at === "unsure" && sentAs.sent)) return land(sentAs);
    saving.current = true;
    land(sentAs || !send ? { at: "checking" } : { at: "signing" });
    // analytics: the part being signed, of how many, and the gas asked
    const t0 = performance.now(), at = { part: 0, parts: 0, gas: 0 };
    const said = (stage: Events["save"]["stage"], reason?: string, best?: boolean) => track("save", { stage, via: send ? "adena" : "gnokey", ...at, ms: Math.round(performance.now() - t0), reason, best });
    const chain = game.current.chain, hole = r.id, mode = r.roundMode || "assisted";
    // reads every ms until ok, n times at most and while on() holds; returns the last read, or null
    const until = async <T,>(read: () => Promise<T>, ok: (got: T) => boolean, n: number, ms: number, on = () => true) => {
      let got: T | null = null;
      for (let k = 0; k < n && on(); k++) {
        got = await read().catch(() => null);
        if (got !== null && ok(got)) break;
        await wait(ms);
      }
      return got;
    };
    const roundHere = () => chain.round(hole, player), bestHere = () => chain.ghost(hole, mode, player);
    /** The last commit settled: the chain says what it did, and nothing is saved without its word. sent: Adena said it went; seen: its best was seen landing; adena: Adena's error. */
    const settle = async (hash: string | undefined, sent: boolean, seen = false, adena = "", was?: number) => {
      // once sent, the round is marked so: after a reload it is read again, never sent again
      const unsure: Rec = { at: "unsure", sent: true, hash, was, error: "Sent, but the chain could not confirm it yet. Check again in a moment: saving it again would pay twice." };
      if (sent) markSent(key, unsure);
      const read = () => readBack(chain, { hole, player, strokes: r.strokes, hash, sent });
      let got = seen ? { holed: r.strokes, left: null } : await read();
      for (let k = 0; got === undefined && (hash || sent) && k < 10; k++) land({ at: "checking" }), await wait(3000), (got = await read());
      if (account) void within(chain.balance(account.address)).then(setFunds).catch(() => {});
      if (got === undefined) {
        said("failed", "unconfirmed");
        return land(sent ? unsure : { at: "unsure", sent, hash, error: `Adena did not confirm it (${adena.replace(/\.$/, "")}), but it may have gone through all the same: see your best on gno.land before saving again, or it is paid twice.` });
      }
      // The round went through. No better than the best there, it leaves that best: the chain keeps a best until a round beats it.
      const stays = was && was <= r.strokes ? was : undefined;
      const rec: Rec = got.holed === r.strokes ? { at: "saved", stays } : { at: "refused", stale: false, final: true, error: replayDiffers(got.holed ?? got.left, got.holed != null) };
      markSent(key, rec);
      if (rec.at === "saved") {
        said("ok", undefined, !stays);
        land(rec);
        if (stays) return; // nothing on the chain moved: no seal, badge or ghost
        award(["chain"], hole);
        const row = ((s && s.allHoles) || []).find((h) => h.id === hole);
        setOnChainCard(markOnChain(cardKey(row || { id: hole }), r.strokes));
        register({ saved_any: true });
        if (roundKey.current.startsWith(hole + "#")) (setBest(r.strokes), setGhostHere(true)); // only while still on that hole: a kept round may be another's
        movedGhosts.current.add(hole);
        setSaves((n) => n + 1);
      } else said("failed", "replay"), land(rec);
    };
    try {
      if (sentAs && sentAs.at === "unsure") return await settle(sentAs.hash, true, false, "", sentAs.was);
      // The chain already holds this round as the player's best: it went by gnokey. Saved, not sent again.
      // Shots are compared as the chain writes them, a tick of 0 added.
      const had = await within(bestHere()).catch(() => null);
      if (had && had.period === r.period && roundShots(had.shots) === roundShots(r.shots)) return await settle(undefined, true, true);
      // A round whose weather is over would be refused. The chain's clock decides, not this browser's.
      await chain.sync().catch(() => {});
      if (r.period != null && chain.now() >= saveBy(r.period)) return said("failed", "late"), land({ at: "refused", error: "Too late to save: the weather changed. Play the hole again to save it.", stale: true });
      if (!send) return land({ at: "unsure", sent: false, error: `The chain does not show this round as your best here: a gnokey save shows once it printed OK! for each transaction, from ${account && player === account.address ? "the account connected here" : "the key whose address you gave"}, if it beats your best.` });
      const id = chainId || (await within(chain.chainId()));
      // Asked before Adena opens: the commits the round needs, or why the chain would refuse it.
      const period = r.period != null ? r.period : await within(chain.period());
      const parts = await chainSplit(chain, r, period);
      // A round of the player's left under way here: the first commit abandons it, or this one would go on from where it lies.
      const under = !!(await within(roundHere()));
      // the name typed on the card goes in the first signature, before the round
      if (name && claimed == null) return land({ at: "refused", error: "Your saved rounds are still being read: save again in a moment.", stale: false });
      const named = name ? { registrar: await within(chain.nameReg()), name, pay: await within(chain.namePrice(true)), bests: claimed, storage: await within(chain.storagePrice()).catch(() => BYTE_PRICE) } : null;
      at.parts = parts.length;
      said("sent");
      for (let k = 0; k < parts.length; k++) {
        const [from, to] = parts[k], last = k + 1 === parts.length;
        // the player has left this round: no more of it goes to Adena
        if (!alive()) return;
        (at.part = k + 1), (at.gas = gasOf(r, from, to));
        if (parts.length > 1) land({ at: "signing", part: k + 1, of: parts.length });
        // What the chain shows as this commit lands: a part leaves the round under way, the last one changes the best.
        // Not read before, it is not watched: an old one there would pass for it.
        const read = last ? bestHere : roundHere;
        const prior = await read().catch(() => undefined), before = prior === undefined ? undefined : JSON.stringify(prior);
        // the best the last commit may beat (undefined: not read)
        const was = last && prior !== undefined ? (prior ? prior.strokes : 0) : undefined;
        const landedHere = (got: { strokes: number } | null) => !!got && (last ? got.strokes === r.strokes : got.strokes >= to) && JSON.stringify(got) !== before;
        const sent = recordRound({
          address: player, realm: chain.realm, hole, shots: r.shots.slice(from, to), reset: k === 0 && under,
          gas: gasOf(r, from, to), period: r.period, mode, price: gasPrice, chainId: id, rpc: chain.rpc, named: k === 0 ? named : null,
        });
        // Adena answers only once its window is closed: the chain is watched meanwhile, and a commit it holds counts as sent.
        let open = before !== undefined;
        const landed = until<{ strokes: number } | null>(read, landedHere, 120, 1500, () => open).then(landedHere);
        void sent.catch(() => {}); // raced below; a late refusal after the chain has it is moot
        let got: { hash?: string } | null | true;
        try {
          got = await Promise.race<{ hash?: string } | null | true>([sent, landed.then((ok): Promise<{ hash?: string } | null | true> | true => (ok ? true : sent))]).finally(() => (open = false));
        } catch (e) {
          const err = e as SendError;
          // The last commit failed in Adena without saying it never went: the chain is asked by its hash.
          if (last && err.maybe) return await settle(err.hash, false, false, err.message, was);
          if (k > 0) (err.message = `Part ${k} of ${parts.length} is on-chain, part ${k + 1} was not sent (${err.message}). Save again to send the whole round.`), (err.cancelled = false);
          throw err;
        }
        // the name is the player's once the first part is in: a retry of the rest must not take it again
        if (k === 0 && named) setNamedAs(named.name), nudge.named(), track("name_registered", { ok: true, via: "save" });
        // signed is not saved: the chain says what the last commit did
        if (last) return await settle(got === true ? undefined : (got && got.hash) || undefined, true, got === true, "", was);
        // A commit seen on the chain before Adena answered: its window may still be open, and Adena refuses a second one meanwhile.
        await Promise.race([sent.catch(() => {}), wait(10_000)]);
        // The next part continues the round: it waits until the chain has this one, and does not go without it.
        const going = await until(roundHere, (got) => !!got && got.strokes >= to, 10, 1000);
        if (!going || going.strokes < to)
          throw new Error(`Part ${k + 1} of ${parts.length} was sent, but the chain does not show the round going on from it: part ${k + 2} was not sent. Save again to send the whole round.`);
      }
    } catch (err) {
      const cancelled = !!(err as SendError).cancelled, reason = cancelled ? undefined : failure(err);
      said(cancelled ? "cancelled" : "failed", reason);
      if (!cancelled) trackError("save", err, { ...at, reason });
      // the price rose since it was read: the next try (and a gnokey paste) asks it again
      if (/insufficient fee/i.test(messageOf(err))) void within(chain.gasPrice(true)).then(setGasPrice).catch(() => {});
      if (name && at.part <= 1) track("name_registered", { ok: false, via: "save", reason: cancelled ? "cancelled" : reason });
      land(cancelled ? null : { at: "refused", error: messageOf(err), stale: /weather .* is over|is not the current weather/.test(String((err as SendError).message)) });
    } finally {
      saving.current = false;
    }
  }
  return { gasPrice, funds, setFunds, ourNode, slowSign, bestAsked, ghostHere, toSave, saveId, saveMode, askName, typed, saveName, nameReady, mainnet, moot, costNow, phoneOnly, pushSave, rankAt, lackNow, block, savePending, keptSave, recordIt, gnokeySaved };
}
