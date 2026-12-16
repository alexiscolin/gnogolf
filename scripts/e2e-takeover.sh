#!/usr/bin/env bash
# e2e-takeover.sh: new rules take store over, then the old ones take it back,
# on a local chain of its own: what docs/development.md's "New rules, and
# back" does on mainnet, with store's DELAY cut to DELAY seconds in this run's
# staged copy (the repo's store is not touched). It starts a gnodev with
# throwaway keys, deploys golf/v2 under NS and the same code again as golf/v3,
# saves a best through v2, then:
#
#   store.Propose(v3), v3.Ready  ->  DELAY later v3 writes, v2 is refused
#   store.Propose(v2), v2.Ready  ->  DELAY later v2 writes again, v3 is refused
#
# and reads every best through both. Each step is a call and what it must
# give; the table goes to OUT, a markdown file.
#
#   scripts/e2e-takeover.sh
#
# Env: NS (nym-taketest000), RPC_ADDR (127.0.0.1:26767), WEB_ADDR
# (127.0.0.1:8899), DELAY (30), WORK (a new temp dir), OUT ($WORK/e2e.md),
# KEEP=1 leaves the chain running, GNO_TOOLCHAIN as in check.sh.
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
toolchain=${GNO_TOOLCHAIN:-${XDG_CACHE_HOME:-$HOME/.cache}/gno-toolchains/mainnet-v1.8.1}
GNOKEY=${GNOKEY:-$toolchain/gnokey}
GNODEV=${GNODEV:-$toolchain/gnodev}
NS=${NS:-nym-taketest000}
RPC_ADDR=${RPC_ADDR:-127.0.0.1:26767}
WEB_ADDR=${WEB_ADDR:-127.0.0.1:8899}
DELAY=${DELAY:-30}
WORK=${WORK:-$(mktemp -d)}
OUT=${OUT:-$WORK/e2e.md}
CHAINID=dev
PASS=pass # the throwaway keys' password
V2=gno.land/r/$NS/gnogolf/golf/v2
V3=gno.land/r/$NS/gnogolf/golf/v3
STORE=gno.land/r/$NS/gnogolf/store
H=garden/3/v1
KH=$WORK/keys
mkdir -p "$WORK"
log() { printf '%s\n' "$*" >&2; }
die() { log "e2e: $*"; exit 1; }

# shellcheck source=lib/e2e.sh
. "$root/scripts/lib/e2e.sh"
q() { "$GNOKEY" query vm/qeval -remote "$RPC_ADDR" -data "$1" 2>&1 | sed -n 's/^data: //p'; }
report

log "e2e: work dir $WORK"
addkey test1 "$TEST1_MNEMONIC"
for k in p1 p2 p3 xx; do addkey $k "$("$GNOKEY" generate 2>/dev/null | tail -1)"; done
P1=$(addr p1) P2=$(addr p2) P3=$(addr p3) XX=$(addr xx)
[ -n "$XX" ] || die "the keys were not made"
if curl -s "http://$RPC_ADDR/status" >/dev/null; then die "a node answers on $RPC_ADDR already: stop it, or set RPC_ADDR"; fi
pre=()
for a in $P1 $P2 $P3 $XX; do pre+=(-add-account "$a=1000000000ugnot"); done
deps=gno.land/p/nt/bptree/v0,gno.land/p/nt/ufmt/v0,gno.land/r/sys/users # (loaded at start: see e2e-builder.sh)
mkdir -p "$WORK/devroot"
(cd "$WORK/devroot" && exec "$GNODEV" local -no-watch -empty-blocks -empty-blocks-interval 1 \
	-node-rpc-listener "$RPC_ADDR" -web-listener "$WEB_ADDR" -paths "$deps" "${pre[@]}") >"$WORK/gnodev.log" 2>&1 &
DEV=$!
[ "${KEEP:-}" = 1 ] || trap 'kill $DEV 2>/dev/null' EXIT
for _ in $(seq 60); do curl -s "http://$RPC_ADDR/status" >/dev/null && break; sleep 1; done
curl -s "http://$RPC_ADDR/status" >/dev/null || die "gnodev did not start (see $WORK/gnodev.log)"

# deploy: mainnet's set, store's DELAY cut, and golf/v2's code again as golf/v3
MAINNET=1 sh "$root/scripts/stage.sh" "$NS" "$WORK/stage" >"$WORK/stage.log" 2>&1 || die "stage.sh failed (see $WORK/stage.log)"
s=$WORK/stage/gno.land
sed -i.bak "s/^const DELAY = .*/const DELAY = $DELAY/" "$s/r/$NS/gnogolf/store/store.gno" && rm "$s/r/$NS/gnogolf/store/store.gno.bak"
grep -q "^const DELAY = $DELAY\$" "$s/r/$NS/gnogolf/store/store.gno" || die "store's DELAY was not cut"
cp -R "$s/r/$NS/gnogolf/golf/v2" "$s/r/$NS/gnogolf/golf/v3"
sed -i.bak "s#golf/v2#golf/v3#" "$s/r/$NS/gnogolf/golf/v3/gnomod.toml" && rm "$s/r/$NS/gnogolf/golf/v3/gnomod.toml.bak"
for p in p/$NS/gnogolf/physics p/$NS/gnogolf/course p/$NS/gnogolf/weblink p/$NS/gnogolf/jsonq r/$NS/gnogolf/store r/$NS/gnogolf/golf/v2 r/$NS/gnogolf/golf/v3; do
	sleep 2 # (the last deploy's block in, so that the sequence read is its next)
	TXOUT=$(echo "$PASS" | "$GNOKEY" maketx addpkg -home "$KH" -pkgpath "gno.land/$p" -pkgdir "$s/$p" -gas-fee 10000000ugnot \
		-gas-wanted 900000000 -max-deposit 1000000000ugnot -remote "$RPC_ADDR" -chainid "$CHAINID" -broadcast -insecure-password-stdin test1 2>&1)
	GAS=$(printf %s "$TXOUT" | sed -n 's/^GAS USED: *//p')
	if printf %s "$TXOUT" | grep -q '^OK!'; then row "deploy" "addpkg gno.land/$p" "deployed" "deployed" 0 "$GAS"
	else row "deploy" "addpkg gno.land/$p" "deployed" "$(printf %s "$TXOUT" | grep -m1 'Data:')" 1 "$GAS"; die "deploy of $p failed"; fi
done
is "deploy: store's writer" "store.Writer()" "(\"$V2\" string)" "$(q "$STORE.Writer()")"

# a hole and an ace, played in the period it is now (searched with SimulateRoundAt)
ok "v2: a hole" "published" test1 "$V2" Publish garden/3 "$(awk '$1=="garden/3"{print $4}' "$root/data/holes.txt")" ""
ace() { # ace <rules>: a one-shot round that holes in the period now, and the period
	local per a p
	per=$(q "$1.Period()" | sed 's/^(\([0-9]*\) .*/\1/')
	for a in 0 -0.5 0.5 -1 1 -1.5 1.5 -2 2; do
		for p in 9 9.5 8.5 10 8 10.5 7.5 11 7 11.5 6.5 12; do
			q "$1.SimulateRoundAt(\"$H\",\"$a,$p\",$per)" | grep -q 'holed\\":true' && { echo "$a,$p $per"; return; }
		done
	done
}
best() { q "$1.BestOf(\"$H\",\"assisted\",\"$2\")" | sed 's/^(\([0-9]*\) .*/\1/'; }
set -- $(ace "$V2")
[ $# = 2 ] || die "no ace found on $H"
ok "v2: p1 saves an ace" "saved" p1 "$V2" PlayRoundAt "$H" "$1" "$2"
is "v2: p1's best, through v2" "v2.BestOf(p1)" 1 "$(best "$V2" "$P1")"
is "v3: the same best, through v3 (one store)" "v3.BestOf(p1)" 1 "$(best "$V3" "$P1")"

# v2 to v3
ok "to v3: store's owner proposes v3" "proposed" test1 "$STORE" Propose "$V3"
no "to v3: Ready by a stranger" "golf: only the owner can say these rules are ready" xx "$V3" Ready
SEND=1ugnot no "to v3: Ready with coins" "takes no coins" test1 "$V3" Ready
no "to v3: v2's Ready (not the one proposed)" "store: only the proposed rules, once, say they are ready" test1 "$V2" Ready
ok "to v3: v3's owner says it is ready" "ready" test1 "$V3" Ready
no "to v3: Ready again" "store: only the proposed rules, once, say they are ready" test1 "$V3" Ready
set -- $(ace "$V2")
no "to v3: v3 writes before its delay" "store: only $V2 writes here" p2 "$V3" PlayRoundAt "$H" "$1" "$2"
log "e2e: waiting out store's delay ($DELAY s)"
sleep $((DELAY + 3))
is "to v3: store's writer, the delay over" "store.Writer()" "(\"$V3\" string)" "$(q "$STORE.Writer()")"
set -- $(ace "$V3")
no "to v3: v2 writes no more" "store: only $V3 writes here" p2 "$V2" PlayRoundAt "$H" "$1" "$2"
ok "to v3: p2 saves an ace through v3" "saved" p2 "$V3" PlayRoundAt "$H" "$1" "$2"
is "to v3: p1's best, through v3" "v3.BestOf(p1)" 1 "$(best "$V3" "$P1")"
is "to v3: p2's best, through v2 (read-only now)" "v2.BestOf(p2)" 1 "$(best "$V2" "$P2")"

# and back to v2
ok "back: store's owner proposes v2" "proposed" test1 "$STORE" Propose "$V2"
no "back: Ready by a stranger" "golf: only the owner can say these rules are ready" xx "$V2" Ready
ok "back: v2's owner says it is ready" "ready" test1 "$V2" Ready
no "back: Ready again" "store: only the proposed rules, once, say they are ready" test1 "$V2" Ready
log "e2e: waiting out store's delay ($DELAY s)"
sleep $((DELAY + 3))
is "back: store's writer, the delay over" "store.Writer()" "(\"$V2\" string)" "$(q "$STORE.Writer()")"
set -- $(ace "$V2")
no "back: v3 writes no more" "store: only $V2 writes here" p3 "$V3" PlayRoundAt "$H" "$1" "$2"
ok "back: p3 saves an ace through v2" "saved" p3 "$V2" PlayRoundAt "$H" "$1" "$2"
for k in p1 p2 p3; do is "back: $k's best, through v2" "v2.BestOf($k)" 1 "$(best "$V2" "$(addr $k)")"; done

log "e2e: $npass passed, $nfail failed${FAILS:+ (rows$FAILS)}; the table: $OUT"
[ "$nfail" = 0 ]
