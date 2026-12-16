# Deploying to mainnet, then onyx

The deploy in order, command for command. Every step but Netlify was
pasted as written into zsh, from a fresh deployer, on a local v1.8.1 chain
(the approver and the multisig's members local keys) with mainnet's parameters (100 ugnot a byte, the "inert" code
submission policy, 1 ugnot a 1,000 gas) on 2026-12-16: the gas and bytes
below are that run's. Nothing here is sent before the step before it is
read back.

## 0. Before

```sh
t=${XDG_CACHE_HOME:-$HOME/.cache}/gno-toolchains/mainnet-v1.8.1  # built as docs/development.md says
export PATH=$t:$PATH
GNO_TOOLCHAIN=$t WASMOPT=<binaryen>/bin/wasm-opt scripts/check.sh   # GNO_TOOLCHAIN is the folder, not the tag
export NS=nym-alexiscolin000 KEY=<deployer key name> MS=<multisig key name> STAGE=/tmp/stage
export REMOTE=https://rpc.gno.land:443 CHAINID=gnoland-1
export GOLF=gno.land/r/$NS/gnogolf/golf/v2 STORE=gno.land/r/$NS/gnogolf/store GN=gno.land/r/$NS/gnogolf/gnomes
gnokey query auth/gasprice -remote $REMOTE      # 1ugnot a 1000 gas: the fees below are gas/1000
gnokey query vm/qeval -data "gno.land/r/sys/users.ResolveName(\"$NS\")" -remote $REMOTE   # the name is the deployer's
gnokey query bank/balances/<deployer address> -remote $REMOTE
```

- **The name.** `nym-alexiscolin000` is registered to
  `g1mpkp5lm8lwpm0pym4388836d009zfe4maxlqsq`, the deployer: only it can
  add packages under the name.
- **The money.** The deployer pays every fee but the approvers' and every
  storage deposit, the parked packages' included (charged at their
  `enablepkg`, to the deployer). Measured:

  | | fees | deposits |
  |---|---|---|
  | 7 `addpkg` | 0.70 GNOT | |
  | their 7 `enablepkg` (fees: the approver's, 0.82 GNOT) | | 72.4 GNOT (724,215 bytes) |
  | `publishdata.sh` (90 holes) | 13.57 GNOT | 44.7 GNOT (447,450 bytes) |
  | settings, `AddSeries`, `OpenSale`, `Transfer`s | 1.52 GNOT | 7.7 GNOT |
  | **the deployer** | **15.8 GNOT** | **124.9 GNOT** |

  So about 141 GNOT, and 0.1 GNOT to the multisig for its four
  transactions: the deployer must hold at least 141 GNOT, 146 with a margin
  (check its balance first and send the difference).
- A multisig key in gnokey, its members' keys on their own machines:
  `gnokey add multisig $MS -multisig <member1> -multisig <member2> -threshold 2`.

## 1. Stage

```sh
MAINNET=1 GNO=$t/gno scripts/stage.sh $NS $STAGE
```

It prints 7 packages (no v1, no `import_v1.gno`), each checked byte for byte
against the repo and linted.

## 2. The packages, in this order

The chain parks every `addpkg` ("inert"): it is callable only once one of
the chain's four `pkg_approvers` sends `enablepkg` for it, from their own
copy of what was staged (the same commit, `stage.sh` run the same way).
Wait for each `enablepkg` before the next `addpkg`: each package imports
the ones before it.

The helpers here and in step 4 work pasted into zsh or bash.

```sh
add() { gnokey maketx addpkg -pkgpath "gno.land/$1" -pkgdir "$STAGE/gno.land/$1" \
  -gas-wanted "$2" -gas-fee "$(($2 / 1000))ugnot" -max-deposit "$3" -broadcast \
  -chainid "$CHAINID" -remote "$REMOTE" "$KEY"; }
add p/$NS/gnogolf/physics      75000000  4000000ugnot
add p/$NS/gnogolf/course       60000000  5000000ugnot
add p/$NS/gnogolf/weblink       5000000  1000000ugnot
add p/$NS/gnogolf/jsonq         6000000  1000000ugnot
add r/$NS/gnogolf/store        26000000 15000000ugnot
add r/$NS/gnogolf/golf/v2     250000000 27000000ugnot
add r/$NS/gnogolf/gnomes      275000000 28000000ugnot
```

The approver's, for each (gas wanted, used): physics 15M (11.5M), course
17M (13.5M), weblink 6M (4.6M), jsonq 6M (4.5M), store 20M (15.4M),
golf/v2 60M (46.5M), gnomes **700M (578M)**:

```sh
gnokey maketx enablepkg -pkgpath gno.land/<path> -pkgdir <their stage>/gno.land/<path> \
  -gas-wanted <gas> -gas-fee <gas/1000>ugnot -broadcast -chainid gnoland-1 -remote $REMOTE <approver>
gnokey query vm/qfile -data gno.land/<path> -remote $REMOTE   # lists its files once enabled
```

## 3. The course

```sh
REALM=$GOLF REMOTE=$REMOTE CHAINID=$CHAINID scripts/publishdata.sh $KEY
```

90 calls; it ends with "every slot holds its data". Then read it again,
with no key:

```sh
REALM=$GOLF REMOTE=$REMOTE scripts/publishdata.sh -verify
```

The earned gnomes open only after this says "every slot holds its data"
(step 4): a cup counts as finished once each of its published slots has a
best, so on a half-published course a player could mint early. gnomes
deploys with them closed.

## 4. The settings, as the deployer

Each owner call asks 20M gas (the dearest, `SetPlayURL`, used 9.4M):

```sh
call() { local pkg=$1 fn=$2 gas=$3 x; local -a a; shift 3; for x in "$@"; do a+=(-args "$x"); done
  gnokey maketx call -pkgpath "$pkg" -func "$fn" "${a[@]}" -gas-wanted "$gas" -gas-fee "$((gas / 1000))ugnot" \
    -max-deposit 10000000ugnot -broadcast -chainid "$CHAINID" -remote "$REMOTE" "$KEY"; }
call $GOLF SetPublishing 20000000 true            # once the site ships the Builder
call $GOLF SetPlayURL 20000000 https://gnogolf.xyz/
gnokey maketx call -pkgpath $GN -func AddSeries -args genesis -args "$(cat data/gnomes/rows/genesis.txt)" \
  -gas-wanted 1300000000 -gas-fee 1300000ugnot -max-deposit 10000000ugnot \
  -broadcast -chainid $CHAINID -remote $REMOTE $KEY   # 1.066G gas, 74,953 bytes
call $GN SetSiteURL 20000000 https://gnogolf.xyz/
call $GN SetTreasury 20000000 <multisig address>
```

Then the treasury takes it, signed by the multisig (below, "A multisig's
call"): `AcceptTreasury` on `$GN`. Only then:

```sh
call $GN SetMintOpen 20000000 true
call $GN OpenSale 40000000 genesis <start, unix seconds> <player hours>
call $GN SetEarnedOpen 20000000 true              # only once step 3's -verify said "every slot holds its data"
gnokey query vm/qeval -data "$GN.EarnedOpen()" -remote $REMOTE   # true
```

`OpenSale` grows with the series published (0.34M gas a sale): 8.7M for
the genesis, 30.1M for the 64th; ask 40M. A later series' `AddSeries`
grows too: a worst-case one passes 2.1e9 gas from about the 52nd series,
and a transaction that large doubles the next block's gas price.

`OpenSale` refuses before the treasury has taken its role ("no sale before
the treasury is taken") and before `SetSiteURL` ("no sale before the site
is set"): the dry run saw both refusals, then the sale open.

## 5. The handover

```sh
for r in $GOLF $STORE $GN; do call $r Transfer 20000000 <multisig address>; done
```

Then `Accept` on each of the three, signed by the multisig. Each `Owner()`
then reads the multisig, and so does gnomes' `Treasury()`:

```sh
for r in $GOLF $STORE $GN; do gnokey query vm/qeval -data "$r.Owner()" -remote $REMOTE; done
gnokey query vm/qeval -data "$GN.Treasury()" -remote $REMOTE
```

### A multisig's call

Made unsigned, signed by each member, combined, sent:

```sh
gnokey maketx call -pkgpath <realm> -func <Func> -gas-wanted 20000000 -gas-fee 20000ugnot \
  -max-deposit 1000000ugnot -broadcast=false $MS > tx.json
gnokey query auth/accounts/<multisig address> -remote $REMOTE   # account_number, sequence
gnokey sign -tx-path tx.json -chainid $CHAINID -account-number <n> -account-sequence <s> \
  -output-document m1.sig <member1>                              # each member, on their machine
gnokey multisign -tx-path tx.json -signature m1.sig -signature m2.sig $MS
gnokey broadcast -remote $REMOTE tx.json
```

The multisig needs a little GNOT first (0.02 GNOT a call); its account
exists once it has received some.

## 6. The site

On Netlify (Site configuration → Environment variables), as `netlify.toml`
lists them: `NEXT_PUBLIC_REALM=$GOLF`, `NEXT_PUBLIC_RPC=https://rpc.gno.land:443`,
`NEXT_PUBLIC_WEB=https://gno.land`, `NEXT_PUBLIC_NETWORK=mainnet`,
`NEXT_PUBLIC_SITE_URL=https://gnogolf.xyz`, `NEXT_PUBLIC_OTHER_URL` (onyx's
site), `NEXT_PUBLIC_GNOMES=1` with the seller's `NEXT_PUBLIC_SELLER_NAME`,
`_ADDRESS`, `_EMAIL`, `NEXT_PUBLIC_TERMS_VERSION`, `_TERMS_URL`,
`_TOKUSHOHO_URL`, `_PRIVACY_URL` (a build with `GNOMES=1` and one missing
fails), and the optional ones as wanted. Then a draft, played, then live:

```sh
npx netlify-cli deploy --build          # a draft URL: buy nothing, play a hole
npx netlify-cli deploy --build --prod
```

## Onyx

The v1.9.0-rc.2 toolchain's `gno` for staging and linting (onyx takes
v1.8.1's gnokey), no `MAINNET=1`, `REMOTE=https://rpc.onyx.testnets.gno.land:443`,
`CHAINID=onyx-1`. Onyx already holds physics, course, store, golf (v1) and
an older golf/v2 under `nym-alexiscolin000`; physics and course are the
same but for `gnomod.toml`, store is older but has all gnomes and golf call.
So the new rules go to a new path and take over (docs/backlog-mainnet.md,
"The onyx redeploy"):

0. Before the migration, check that every onyx v1 hole imports:
   `ImportHole` goes through `decodeData`, which now refuses a ball radius
   other than 0.5. Each current v1 version's `HoleData`, read with qeval,
   run through golf's `decodeData` in a throwaway `gno test`: none may panic.
1. `export STAGE=/tmp/stage-onyx`, then `GNO_TOOLCHAIN=<rc.2 toolchain folder> scripts/stage.sh $NS $STAGE`
   (the folder built like the mainnet one, so its gnohome is used too);
   copy its `golf/v2` folder to `golf/v3`, its `gnomod.toml` module set to
   `gno.land/r/$NS/gnogolf/golf/v3`.
2. `add` (and wait for `enablepkg`) `p/$NS/gnogolf/weblink`, `p/$NS/gnogolf/jsonq`,
   `r/$NS/gnogolf/golf/v3`, `r/$NS/gnogolf/gnomes`, with the gas above;
   golf/v3's deposit was 26.26 GNOT, so its cap is raised:
   `add r/$NS/gnogolf/golf/v3 250000000 32000000ugnot`.
3. store's owner `Propose("gno.land/r/$NS/gnogolf/golf/v3")`, v3's owner
   `Ready()`, three days, then with `GOLF=gno.land/r/$NS/gnogolf/golf/v3`:
   `call $GOLF SetPublishing 20000000 true`, `call $GOLF SetPlayURL 20000000 <onyx's site>`,
   step 3's `publishdata.sh` and its `-verify`, gnomes' `AcceptRules` with
   v3, and on the old v2
   `call gno.land/r/$NS/gnogolf/golf/v2 SetSuccessor 20000000 $GOLF`, so its
   pages say where the course went.
4. Before the onyx site: the bot check's workflow must write one list per chain,
   `onyx-1/flags.json` and `gnoland-1/flags.json` (the site proxies `/flags/:chain/flags.json`;
   a missing list hides nobody, silently). Check onyx's is fresh: it last changed 2026-11-24.
5. Steps 4 to 6 above on gnomes, with onyx's own treasury, multisig and
   site (`NEXT_PUBLIC_NETWORK=testnet`, `NEXT_PUBLIC_REALM` v3);
   `SetEarnedOpen` only after v3's `-verify`.

Onyx's gnomes say they are a test's, so nobody takes one for mainnet's (the
genesis rows are the same on both, and onyx's faucet hands out test GNOT):
staged without `MAINNET=1`, gnomes' `testnet` is true, so every picture
carries a TESTNET ribbon, the collection is "Gnogolf Gnomes (testnet)" and
each gnome's metadata has a "Network: testnet" attribute. The onyx site,
shop open (`NEXT_PUBLIC_GNOMES=1`), says on the shop, the gnome's sheet, the
order and the receipt that test GNOT have no value and nothing carries over
to mainnet (`NEXT_PUBLIC_NETWORK=testnet`; mainnet's build has none of it).

This path was not dry-run: it needs onyx's older store.

## Rollback

Nothing deployed can be removed or replaced in place.

- **Before `OpenSale`**: nothing is sold. Fix, and deploy gnomes at a new
  path; the old one stays, closed.
- **After**: `SetMintOpen(false)` stops every sale at once; bought gnomes
  stay their owners'. A new gnomes is a new collection.
- **The rules**: store's `Pause` stops every write at once, `Resume` starts
  them again; other rules take over by `Propose` and `Ready`
  (docs/development.md, "New rules, and back").
- **The site**: Netlify's Deploys → an earlier deploy → "Publish deploy",
  or `NEXT_PUBLIC_GNOMES` unset and a deploy, to close the shop's pages.
