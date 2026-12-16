// The shop's words the law asks for (the Japanese is the reference, this is
// its English): the final confirmation
// before the wallet opens (最終確認画面: every term, two separate boxes never
// pre-ticked, a button that names the obligation to pay), the receipt, the
// trust strip. The seller is the build's (NEXT_PUBLIC_SELLER_*,
// next.config.mjs refuses a production shop without it); a placeholder shows
// what is missing anywhere else.
import { aboutGnot as about } from "../adena";
import { shortAddr } from "../chain";
import { dateParts, gnot, tierName, totalOf, utcDate, type Bill } from "./shop";

const env = (v: string | undefined, placeholder: string) => (v && v.trim()) || placeholder;
/** Who sells (特定商取引法に基づく表記; the EU's trader): name, geographical address, e-mail. */
export const SELLER = {
  name: env(process.env.NEXT_PUBLIC_SELLER_NAME, "[operator name]"),
  address: env(process.env.NEXT_PUBLIC_SELLER_ADDRESS, "[address]"),
  email: env(process.env.NEXT_PUBLIC_SELLER_EMAIL, "[e-mail]"),
};
/** The shop's legal pages: the Terms of Sale, the seller's (特定商取引法に基づく表記), privacy; their version. */
export const LINKS = {
  terms: env(process.env.NEXT_PUBLIC_TERMS_URL, "#"),
  seller: env(process.env.NEXT_PUBLIC_TOKUSHOHO_URL, "#"),
  privacy: env(process.env.NEXT_PUBLIC_PRIVACY_URL, "#"),
};
export const TERMS_VERSION = env(process.env.NEXT_PUBLIC_TERMS_VERSION, "[version, date]");

/** Box A, always shown: its link is the Terms of Sale. */
export const BOX_A = "I am 18 or older, and I accept the Terms of Sale. I understand a gnome is a cosmetic item, not an investment, and that it may lose all resale value.";
/** Box B, its own: the consent to delivery at once and the loss of the 14-day withdrawal (EU/UK; shown to everyone). */
export const BOX_B = "I want my gnome delivered now, before the 14-day withdrawal period ends, and I understand that I therefore lose my right of withdrawal once it is delivered.";
/** Under the order button. */
export const SIGN_NOTE = "Your wallet will open and ask you to sign. Signing is your order. It cannot be undone.";
/** The trust strip, under a buy button. */
export const TRUST = ["Cosmetic only: same ball, same physics.", "You pick the exact gnome; nothing is random.", "Not an investment. No promise of value or resale."];
/** What each tier's price stands for on the course, said under a sheet's price when it is the tier's own. */
export const PAR: Record<string, readonly [ugnot: number, words: string]> = {
  common: [36e6, "It's the par of nine holes."], rare: [72e6, "It's the par of a full course."], epic: [336e6, "A golf ball has 336 dimples."], legendary: [1296e6, "Eighteen holes times par 72."],
};
/** Why a price is that number, in golf ("Why 36 GNOT? It's the par of nine holes."), "" for a price not its tier's own. */
export const parLine = (tier: string, price: number) => (Object.hasOwn(PAR, tier) && PAR[tier][0] === price ? `Why ${gnot(price)} GNOT? ${PAR[tier][1]}` : "");
/** Words the shop never uses, lower case. */
export const BANNED = ["invest ", "investment opportunity", "floor", "returns on", "roi", "profit", "appreciate", "will go up", "last chance", "only "];

/** A time in Japan's (UTC+9), as the copy says it: "Mon 14 Dec, 03:00 JST". */
export function jstDate(unix: number) {
  const p = dateParts(unix + 9 * 3600);
  return `${p.weekday} ${p.day}, ${p.hm} JST`;
}
/** A date the receipt keeps: the year too ("Tue 6 Oct 2026, 18:04 UTC (Wed 7 Oct, 03:04 JST)"). */
const stamp = (unix: number) => {
  const p = dateParts(unix);
  return `${p.weekday} ${p.day} ${p.year}, ${p.hm} UTC (${jstDate(unix)})`;
};

/** The sale period (申込期間), on the confirmation and the receipt: the genesis's closing date, or plainly that none
 *  is set (it is optional: the sale then runs until sold out; the owner may still set one, never later once set). */
const salePeriod = (closesAt: number, now: number) =>
  closesAt ? `The genesis sale closes on ${utcDate(closesAt, now)} (${jstDate(closesAt)}).` : "The genesis sale has no closing date: it runs until sold out, unless one is announced later.";

/** An order: the gnome, the address, the sale's closing, and its bill's figures (shop.ts bill: its total the one the button says too). */
interface Order extends Pick<Bill, "price" | "deposit" | "depositCap" | "fee" | "total"> { name: string; id: number; tier: string; n: number; /** null: no wallet connected (the gnokey route) */ address: string | null; closesAt: number; now: number }
type Term = [label: string, term: string];
/** The order, term by term, grouped for reading and none left out: its total first; what is paid (the item,
 *  its price, the deposit and fee "about", the payment); then the terms (delivery, sale period, cancellation, nature,
 *  seller). */
export function review(o: Order): { total: Term; pay: Term[]; terms: Term[] } {
  return {
    total: ["Total", `${gnot(o.total)} GNOT at most`],
    pay: [
      ["Item", `${o.name} (#${o.id}, ${tierName(o.tier)}), ${o.n} ${o.n === 1 ? "item" : "items"}`],
      ["Price", `${gnot(o.price)} GNOT`],
      ["Other costs", `Storage deposit about ${about(o.deposit)} GNOT, at most ${about(o.depositCap)} (held by the chain, returned if you burn the gnome) + network fee ${about(o.fee)} GNOT. Neither is paid to us.`],
      ["Payment", "Paid now, in GNOT, from your own wallet, in the transaction you sign."],
    ],
    terms: [
      ["Delivery", `Delivered at once to ${o.address ? shortAddr(o.address, 6) : "the account that signs"}, in the same transaction.`],
      ["Sale period", salePeriod(o.closesAt, o.now)],
      ["Cancellation", "No returns, cancellations or refunds once the transaction is final, except where the law requires them."],
      ["Nature", "Cosmetic only. No gameplay advantage. Not an investment."],
      ["Seller", `${SELLER.name}, ${SELLER.address}, ${SELLER.email}`],
    ],
  };
}
/** The order's button, the bill's total in it (the review's own figure). */
export const orderButton = (total: number) => `Order with obligation to pay (${gnot(total)} GNOT): sign in wallet`;
/** The chain's part of a buy in one line, under a sheet's price, from the review's own bill: "+ ≈0.5 GNOT chain
 *  costs: a 0.43 deposit, returned if you ever destroy (burn) the gnome" (the deposit held by the chain, never paid to
 *  us; the word a newcomer reads first, the chain's after it), said as the bill says a figure. */
export const chainCosts = ({ deposit, fee }: Pick<Bill, "deposit" | "fee">) => `+ ≈${gnot(totalOf(deposit, fee))} GNOT chain costs: a ${gnot(totalOf(deposit))} deposit, returned if you ever destroy (burn) the gnome`;

/** paid: what the transaction really cost (tx.ts readPaid), null when the chain did not say: then the figures are the order's, said as estimates. */
interface Receipt extends Order { at: number; hash: string; realm: string; chainId: string; consents: readonly string[]; paid: { fee: number; deposit: number } | null }
/** The receipt, a line each: what the buyer prints or saves. consents: the boxes shown and ticked, word for word. */
export function receipt(r: Receipt) {
  return [
    `Seller: ${SELLER.name}, ${SELLER.address}, ${SELLER.email}`,
    `Date and time: ${r.at ? stamp(r.at) : "(the block's, on the chain)"}`,
    `Item: ${r.name}, #${r.id}, ${tierName(r.tier)}. Contract ${r.realm}`,
    r.paid ? `Price paid: ${gnot(r.price)} GNOT (+ network fee ${gnot(r.paid.fee)} GNOT, storage deposit ${gnot(r.paid.deposit)} GNOT held by the chain)`
      : `Price paid: ${gnot(r.price)} GNOT (+ network fee and storage deposit, estimated: fee about ${about(r.fee)} GNOT, deposit at most ${about(r.depositCap)} GNOT held by the chain; your wallet's history has the exact figures)`,
    `Delivered to: ${r.address || "the account that signed"}`,
    `Sale period: ${salePeriod(r.closesAt, r.now)}`,
    `Transaction: ${r.hash || "in your wallet's history"} (permanent record on ${r.chainId})`,
    `Terms accepted: Terms of Sale version ${TERMS_VERSION}`,
    `Your consents, as ticked: ${r.consents.map((c) => `"${c}"`).join("; ")}`,
    `No returns or refunds once final, except where the law requires them. Questions: ${SELLER.email}.`,
  ];
}
