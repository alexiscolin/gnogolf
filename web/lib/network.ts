// Which deployment this build is, and where the other one is: one code, two
// sites (Netlify env). The testnet plays with free faucet GNOT; mainnet's GNOT
// is real, and no faucet gives it (the faucet hub lists testnets only).
export const NETWORK: "testnet" | "mainnet" = process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "testnet";
/** The shop's testnet warning (shop, gnome sheet, receipt); "" on mainnet. On process.env itself, not NETWORK, so a
 *  mainnet build folds it away and carries none of its text. */
export const TEST_NOTE = process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "" : "Test GNOT have no value. Gnomes here exist only on this testnet; nothing carries over to mainnet.";
/** Where a testnet's players get free GNOT (NEXT_PUBLIC_FAUCET). */
export const FAUCET = process.env.NEXT_PUBLIC_FAUCET || "https://faucet.gno.land";
/** Where players get GNOT (NEXT_PUBLIC_GNOT_URL): the faucet on a testnet; on mainnet "" for none, and they are asked to send GNOT to their address. Never a testnet faucet there. */
export const GNOT_URL = process.env.NEXT_PUBLIC_GNOT_URL || (NETWORK === "mainnet" ? "" : FAUCET);
/** Where to get Adena, the wallet. */
export const ADENA_URL = "https://www.adena.app/";
/** The other deployment's address ("" when there is none yet). */
export const OTHER_URL = process.env.NEXT_PUBLIC_OTHER_URL || "";

/** A host on this machine (a URL's hostname: "[::1]" keeps its brackets). */
export const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";
/** A URL's hostname, "" when it is no URL. */
export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
/** What the page is playing on, from its RPC: a node on this machine, or this build's network. */
export const networkOf = (rpc: string): "local" | "testnet" | "mainnet" => (isLoopback(hostOf(rpc)) ? "local" : NETWORK);
