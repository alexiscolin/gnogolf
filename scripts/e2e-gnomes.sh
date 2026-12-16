#!/usr/bin/env bash
# e2e-gnomes.sh: the gnomes realm end to end, on a local chain of its own. It
# starts a gnodev with throwaway keys, deploys what gnomes needs under the
# test name NS, publishes the genesis rows (data/gnomes/rows/genesis.txt) and
# plays the sale through. Each step is a call and what it must give; the
# table goes to OUT, a markdown file, with the gas each transaction used.
#
#   scripts/e2e-gnomes.sh          everything with gnokey
#   MCP=1 scripts/e2e-gnomes.sh    the owner's calls and the reads through gnomcp
#   SEED=1 scripts/e2e-gnomes.sh   the setup only, a chain to try the shop on
#
# Local only: the keys are made in WORK, and no other keybase or chain is
# touched. It takes a few minutes: it waits out the player window (WINDOW
# seconds of chain time), and up to six weather periods for an ace on
# garden/3. Needs the toolchain, jq and python3.
#
# MCP=1 needs gnomcp (github.com/gnoverse/gno-mcp). It signs as test1 alone,
# so the players still call with gnokey. A call over gnomcp's deposit cap (10
# GNOT) or gas ceiling, or a read over gno_eval's size (about 8 KB), goes
# through gnokey, and its row says so.
#
# SEED=1 plays no scenario. It deploys, seeds what the shop's screens show
# (the treasury taken by treas and the site set, as no sale opens before; the
# genesis on sale, its player window an hour; p1 and b1 with a record
# and a few gnomes; p0 and b2 with their balance alone), leaves the chain
# running and writes $WORK/seed.env: the addresses, the realms, the keybase
# and its password, what was seeded. Stop it with kill $DEV_PID.
#
# Env:
#   NS                 the realms' test name (nym-gnometest000)
#   RPC_ADDR           the node's RPC (127.0.0.1:26757: 26657 is often another gnodev's)
#   WEB_ADDR           gnoweb (127.0.0.1:8898)
#   CHAINID            dev
#   WORK               the run's folder (a new temp dir)
#   OUT                the report ($WORK/e2e.md)
#   KEEP=1             leaves the chain running at the end
#   WINDOW             the player window the run waits out, in seconds (240)
#   GNOMCP             the gnomcp binary, for MCP=1
#   GNO_TOOLCHAIN      as in check.sh
# With SEED=1:
#   SEED_WORLDS        publishes every course hole of those worlds ("garden island"; garden/3 alone by default)
#   SEED_CLOSE         the genesis's closing date, that many days off (none: it sells until sold out)
#   SEED_PUBLISHING=1  opens community publishing
#   MNEMONIC_<key>     a seed phrase the caller made for that key (try-local.sh's p0 and p1), never written to disk
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
toolchain=${GNO_TOOLCHAIN:-${XDG_CACHE_HOME:-$HOME/.cache}/gno-toolchains/mainnet-v1.8.1}
GNOKEY=${GNOKEY:-$toolchain/gnokey}
GNODEV=${GNODEV:-$toolchain/gnodev}
GNOMCP=${GNOMCP:-$HOME/.local/src/gno-mcp/bin/gnomcp}
NS=${NS:-nym-gnometest000}
RPC_ADDR=${RPC_ADDR:-127.0.0.1:26757}
WEB_ADDR=${WEB_ADDR:-127.0.0.1:8898}
WORK=${WORK:-$(mktemp -d)}
OUT=${OUT:-$WORK/e2e.md}
MCP=${MCP:-0}
CHAINID=${CHAINID:-dev}
PASS=pass # the throwaway keys' password
GN=gno.land/r/$NS/gnogolf/gnomes
GOLF=gno.land/r/$NS/gnogolf/golf/v2
STORE=gno.land/r/$NS/gnogolf/store
ROWS=$root/data/gnomes/rows/genesis.txt
mkdir -p "$WORK"
log() { printf '%s\n' "$*" >&2; }
die() { log "e2e: $*"; exit 1; }
# shellcheck source=lib/e2e.sh
. "$root/scripts/lib/e2e.sh"

# helpers
# python3 for what sh reads badly: a qeval answer, JSON, base64, gnomcp's
# stdio protocol
cat >"$WORK/h.py" <<'EOF'
import base64, json, os, re, subprocess, sys, xml.etree.ElementTree as ET
def unq(s):
    """A qeval answer's first value, ("..." string), ("g1…" .uverse.address),
    (n int64) or (true bool), as itself."""
    s = s.strip()
    m = re.match(r'^\("((?:[^"\\]|\\.)*)" [^ ()]+\)', s, re.S)
    if m: return json.loads('"' + m.group(1) + '"')
    m = re.match(r'^\(([^ ]*) [^ ()]+\)', s)
    return m.group(1) if m else s
def bech32(hrp, data):
    G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
    def polymod(v):
        c = 1
        for x in v:
            b = c >> 25; c = (c & 0x1ffffff) << 5 ^ x
            for i in range(5): c ^= G[i] if (b >> i) & 1 else 0
        return c
    acc, bits, five = 0, 0, []
    for x in data:
        acc = acc << 8 | x; bits += 8
        while bits >= 5: bits -= 5; five.append(acc >> bits & 31)
    if bits: five.append(acc << (5 - bits) & 31)
    v = [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp] + five + [0] * 6
    pm = polymod(v) ^ 1
    return hrp + "1" + "".join("qpzry9x8gf2tvdw0s3jn54khce6mua7l"[x] for x in five + [pm >> 5 * (5 - i) & 31 for i in range(6)])
def mcp(tool, args):
    p = subprocess.Popen([os.environ["GNOMCP"], "-config", os.environ["GNOMCP_CONFIG"], "-audit-path", os.environ["GNOMCP_AUDIT"]],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    def rpc(i, method, params, notify=False):
        m = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notify: m["id"] = i
        p.stdin.write(json.dumps(m) + "\n"); p.stdin.flush()
        while not notify:
            r = json.loads(p.stdout.readline())
            if r.get("id") == i: return r
    rpc(1, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "e2e-gnomes", "version": "1"}})
    rpc(0, "notifications/initialized", {}, True)
    r = rpc(2, "tools/call", {"name": tool, "arguments": args}); p.stdin.close(); p.wait()
    if "error" in r: print(json.dumps(r["error"])); return 2
    res = r["result"]
    for c in res.get("content", []):
        print(c.get("text") or c.get("resource", {}).get("text", ""))
    if res.get("structuredContent"): print("STRUCT " + json.dumps(res["structuredContent"]))
    return 1 if res.get("isError") else 0
cmd, a = sys.argv[1], sys.argv[2:]
if cmd == "unq": print(unq(sys.stdin.read()))
elif cmd == "mcp": sys.exit(mcp(a[0], json.loads(a[1])))
elif cmd == "realm":  # a realm's address: sha256("pkgPath:" + path), its first 20 bytes
    import hashlib; print(bech32("g", hashlib.sha256(("pkgPath:" + a[0]).encode()).digest()[:20]))
elif cmd == "jq":  # a JSON answer's field, by a python expression over d
    d = json.loads(sys.stdin.read()); print(eval(a[0], {"d": d, "re": re}))
elif cmd == "svg":  # a data URI's SVG: parses as XML, its root an svg
    u = sys.stdin.read().strip(); pre = "data:image/svg+xml;base64,"
    assert u.startswith(pre), "not an SVG data URI"
    root = ET.fromstring(base64.b64decode(u[len(pre):]))
    print(root.tag.split("}")[-1], len(u))
elif cmd == "portraits":  # every catalogue gnome's page: its portrait parsed, titled, sized
    import hashlib, urllib.request
    rpc, pkg, rows = a
    names = {int(l.split("|")[0]): l.split("|") for l in open(rows).read().split("\n")}
    out, seen, bad = {}, set(), []
    for i in sorted(names):
        q = {"jsonrpc": "2.0", "id": 1, "method": "abci_query", "params": {"path": "vm/qrender",
             "data": base64.b64encode(f"{pkg}:{i}".encode()).decode()}}
        r = json.load(urllib.request.urlopen(urllib.request.Request(rpc, json.dumps(q).encode(), {"Content-Type": "application/json"})))
        page = base64.b64decode(r["result"]["response"]["ResponseBase"]["Data"] or "").decode()
        m = re.search(r"\((data:image/svg\+xml;base64,[A-Za-z0-9+/=]+)\)", page)
        if not m: bad.append(f"{i}: no portrait"); continue
        svg = base64.b64decode(m.group(1)[len("data:image/svg+xml;base64,"):])
        try: t = ET.fromstring(svg).find("{http://www.w3.org/2000/svg}title")
        except ET.ParseError as e: bad.append(f"{i}: {e}"); continue
        if t is None or t.text != names[i][2]: bad.append(f"{i}: title"); continue
        out[i] = (len(svg), m.group(1)); seen.add(hashlib.sha256(svg).digest())
    heavy = max(out, key=lambda i: out[i][0])
    buy = max((i for i in out if names[i][1] != "legendary"), key=lambda i: out[i][0])  # (no Legendary: one a wallet, #104's is read)
    # parsed, distinct, the heaviest's id, its tier, its bytes, the heaviest to buy's id, its data URI, the first refusals
    print(len(out), len(seen), heavy, names[heavy][1], out[heavy][0], buy, out[buy][1], ";".join(bad[:3]) or "-")
elif cmd == "holeshot":  # a shot that holes in one in this period's weather, "" for none
    import urllib.request
    rpc, pkg, hole = a
    def qeval(expr):
        q = {"jsonrpc": "2.0", "id": 1, "method": "abci_query", "params": {"path": "vm/qeval",
             "data": base64.b64encode(f"{pkg}.{expr}".encode()).decode()}}
        r = json.load(urllib.request.urlopen(urllib.request.Request(rpc, json.dumps(q).encode(), {"Content-Type": "application/json"})))
        return unq(base64.b64decode(r["result"]["response"]["ResponseBase"]["Data"] or "").decode())
    # around the calm weather's shot (0,9.25), the nearest first: the wind bends it
    for da in sorted((x / 2 for x in range(-16, 17)), key=abs):
        for pw in sorted((x / 4 for x in range(28, 49)), key=lambda p: abs(p - 9.25)):
            if '"holed":true' in qeval(f'SimulateRound("{hole}","{da:g},{pw:g}")'):
                print(f"{da:g},{pw:g}"); sys.exit(0)
    print("")
elif cmd == "epoch":  # an RFC 3339 time as unix seconds
    from datetime import datetime
    t = re.sub(r"\.(\d+)", "", sys.stdin.read().strip()).replace("Z", "+00:00"); print(int(datetime.fromisoformat(t).timestamp()))
EOF
py() { python3 -I "$WORK/h.py" "$@"; }
export GNOMCP GNOMCP_CONFIG=$WORK/profiles.toml GNOMCP_AUDIT=$WORK/gnomcp-audit.jsonl
cat >"$GNOMCP_CONFIG" <<EOF
[local]
rpc-url    = "http://$RPC_ADDR"
chain-id   = "$CHAINID"
gnoweb-url = "http://$WEB_ADDR"
EOF

KH=$WORK/keys

# chain time: the last block's, unix seconds
chaintime() { curl -s "http://$RPC_ADDR/status" | jq -r .result.sync_info.latest_block_time | py epoch; }
wait_until() { # wait_until <unix> <why>
	log "e2e: waiting for chain time $1 ($2), $(($1 - $(chaintime)))s"
	while [ "$(chaintime)" -lt "$1" ]; do sleep 5; done
}

# q <pkg> <expr>: a read, its value unquoted. With MCP=1 it goes through
# gno_eval, and through gnokey when gno_eval cuts the answer ("preview
# omitted", about 8 KB and up: a large portrait's TokenURI).
q() {
	local r
	if [ "$MCP" = 1 ] && r=$(py mcp gno_eval "$(jq -nc --arg p "$1" --arg e "$2" '{profile:"local",path:$p,expr:$e}')") &&
		! printf %s "$r" | grep -q 'preview omitted'; then
		printf '%s\n' "$r" | sed -n '/<untrusted_content/,/<\/untrusted_content>/p' | sed '1d;$d' | py unq
	else
		"$GNOKEY" query vm/qeval -remote "$RPC_ADDR" -data "$1.$2" 2>&1 | sed -n 's/^data: //p' | py unq
	fi
}
qg() { q "$GN" "$1"; }
# qraw <expr>: gnomes' answer as qeval writes it, every value (an error's included)
qraw() { "$GNOKEY" query vm/qeval -remote "$RPC_ADDR" -data "$GN.$1" 2>&1 | sed -n '/^data: /,$p'; }
bal() { # ugnot of an address
	if [ "$MCP" = 1 ]; then
		py mcp gno_account "$(jq -nc --arg a "$1" '{profile:"local",address:$a}')" | sed -n 's/^STRUCT //p' |
			py jq "(lambda m: int(m.group(1)) if m else 0)(re.search(r'(\\d+)ugnot', d.get('coins') or ''))" # ("0" when none)
	else
		"$GNOKEY" query bank/balances/"$1" -remote "$RPC_ADDR" 2>&1 | sed -n 's/^data: "\([0-9]*\)ugnot"/\1/p' | grep . || echo 0
	fi
}

# tx <key> <pkg> <func> [args...]: lib/e2e.sh's, test1's through gnomcp
# with MCP=1 (sets TXOUT, GAS, HEIGHT, VIA; 0 when it went through).
tx() {
	local key=$1 pkg=$2 fn=$3 rc
	shift 3
	VIA=gnokey
	if [ "$MCP" = 1 ] && [ "$key" = test1 ]; then
		VIA=mcp
		local j
		j=$(jq -nc --arg r "$pkg" --arg f "$fn" --arg s "${SEND:-}" '{profile:"local",realm:$r,func:$f,args:$ARGS.positional} + (if $s == "" then {} else {send:$s} end)' --args "$@")
		TXOUT=$(py mcp gno_call "$j" 2>&1)
		rc=$?
		if [ $rc != 0 ] && printf %s "$TXOUT" | grep -q 'not enough deposit'; then
			VIA="gnokey (gnomcp's 10 GNOT deposit cap)"
		elif [ $rc != 0 ] && printf %s "$TXOUT" | grep -q 'out of gas'; then
			VIA="gnokey (over gnomcp's gas ceiling)"
		else
			GAS=$(printf %s "$TXOUT" | sed -n 's/^GasUsed: *//p' | head -1)
			HEIGHT=$(printf %s "$TXOUT" | sed -n 's/^Height: *//p' | head -1)
			return $rc
		fi
	fi
	gnotx "$key" "$pkg" "$fn" "$@"
}

# urigas <id>: the gas TokenURI(id) takes in a transaction of its own: a
# MsgRun of it, less the same MsgRun reading OwnerOf(id) alone (gnomcp's
# gno_run with MCP=1)
grun() {
	printf 'package main\n\nimport gnomes "%s"\n\nfunc main() {\n\t%s\n}\n' "$GN" "$1" >"$WORK/run.gno"
	if [ "$MCP" = 1 ]; then
		py mcp gno_run "$(jq -nc --rawfile c "$WORK/run.gno" '{profile:"local",code:$c}')" | sed -n 's/^GasUsed: *//p' | head -1
	else
		echo "$PASS" | "$GNOKEY" maketx run -home "$KH" -gas-fee 10000000ugnot -gas-wanted 400000000 -remote "$RPC_ADDR" \
			-chainid "$CHAINID" -broadcast -insecure-password-stdin test1 "$WORK/run.gno" 2>&1 | sed -n 's/^GAS USED: *//p'
	fi
}
urigas() {
	local base one
	[ -n "$(qg "OwnerOf(\"$1\")")" ] || { echo "unminted"; return; }
	base=$(grun "o, _ := gnomes.OwnerOf(\"$1\"); println(o)")
	one=$(grun "u, _ := gnomes.TokenURI(\"$1\"); println(len(u))")
	[ -n "$base" ] && [ -n "$one" ] || { echo "failed"; return; }
	echo $((one - base))
}
# norun <step> <panic substring> <key> <call>: a run script (maketx run)
# making that call on gnomes, SEND attached, refused with that panic. A unit
# test cannot build one. By gnokey: a player signs it.
norun() {
	local s=$1 e=$2 c="$3: run { gnomes.$4 }${SEND:+ send $SEND} [gnokey]" try
	printf 'package main\n\nimport gnomes "%s"\n\nfunc main(cur realm) {\n\tgnomes.%s\n}\n' "$GN" "$4" >"$WORK/run.gno"
	for try in 1 2 3; do # (as gnotx: a sequence read before the last tx's block)
		TXOUT=$(echo "$PASS" | "$GNOKEY" maketx run -home "$KH" ${SEND:+-send "$SEND"} -gas-fee 10000000ugnot -gas-wanted 400000000 \
			-remote "$RPC_ADDR" -chainid "$CHAINID" -broadcast -insecure-password-stdin "$3" "$WORK/run.gno" 2>&1)
		printf %s "$TXOUT" | grep -q 'unauthorized error' || break
		sleep 2
	done
	if printf %s "$TXOUT" | grep -q '^OK!'; then row "$s" "$c" "refused: $e" "went through" 1
	elif printf %s "$TXOUT" | grep -q "$e"; then row "$s" "$c" "refused: $e" "refused: $(why)" 0
	else row "$s" "$c" "refused: $e" "refused otherwise: $(why)" 1; fi
}
# within <step> <call> <bound> <got>: a number at most bound
within() { if [ "$4" -eq "$4" ] 2>/dev/null && [ "$4" -le "$3" ]; then row "$1" "$2" "≤ $3" "$4" 0; else row "$1" "$2" "≤ $3" "${4:-none}" 1; fi; }
# URIMAX: the most a TokenURI may take on a chain: the dearest portrait's
# (#199's) 81.18M, with room (gno test's figure is lower: it charges no
# object loads)
URIMAX=84000000

report
# has <step> <call> <substring> <got>
has() { case $4 in *"$3"*) row "$1" "$2" "contains $3" "$(cell "$4" | cut -c1-140)" 0 ;; *) row "$1" "$2" "contains $3" "$4" 1 ;; esac; }
jf() { py jq "$1"; } # a field of the JSON on stdin
# findshot: a shot that holes garden/3/v1 in this weather, in shot ("" for
# none). The weather changes every five minutes of chain time, and some
# holds no ace: then it waits for the next.
findshot() {
	shot=""
	for _ in 1 2 3 4 5 6; do
		shot=$(py holeshot "http://$RPC_ADDR" "$GOLF" garden/3/v1)
		[ -n "$shot" ] && break
		period=$(q "$GOLF" 'Period()')
		log "e2e: no ace on garden/3 in period $period's weather: waiting for the next"
		while [ "$(q "$GOLF" 'Period()')" = "$period" ]; do sleep 5; done
	done
}

# the chain
log "e2e: work dir $WORK"
addkey test1 "$TEST1_MNEMONIC"
for k in p0 p1 b1 b2 treas; do # (MNEMONIC_<key>: a phrase the caller made, try-local.sh's; else one made here)
	m=MNEMONIC_$k
	addkey $k "${!m:-$("$GNOKEY" generate 2>/dev/null | tail -1)}"
done
OWNER=$(addr test1) P0=$(addr p0) P1=$(addr p1) B1=$(addr b1) B2=$(addr b2) TREAS=$(addr treas)
[ -n "$TREAS" ] || die "the keys were not made"
if curl -s "http://$RPC_ADDR/status" >/dev/null; then die "a node answers on $RPC_ADDR already: stop it, or set RPC_ADDR"; fi
pre=()
for a in $P0 $P1 $B1 $B2 $TREAS; do pre+=(-add-account "$a=5000000000ugnot"); done
# The examples the packages import are loaded at start: gnodev loads one
# lazily by reloading the node, and a transaction in flight then fails
# ("unauthorized").
deps=gno.land/p/nt/bptree/v0,gno.land/p/nt/grc721/v0,gno.land/p/nt/grc721/royalty/v0,gno.land/p/nt/ufmt/v0,gno.land/r/sys/users
mkdir -p "$WORK/devroot"
(cd "$WORK/devroot" && exec "$GNODEV" local -no-watch -empty-blocks -empty-blocks-interval 1 \
	-chain-id "$CHAINID" -node-rpc-listener "$RPC_ADDR" -web-listener "$WEB_ADDR" -paths "$deps" "${pre[@]}") >"$WORK/gnodev.log" 2>&1 &
DEV=$!
if [ "${SEED:-}" = 1 ]; then # (kept running once seeded, killed when the seed fails)
	trap '[ $? = 0 ] || kill $DEV 2>/dev/null' EXIT
else
	[ "${KEEP:-}" = 1 ] || trap 'kill $DEV 2>/dev/null' EXIT
fi
for _ in $(seq 60); do curl -s "http://$RPC_ADDR/status" >/dev/null && break; sleep 1; done
curl -s "http://$RPC_ADDR/status" >/dev/null || die "gnodev did not start (see $WORK/gnodev.log)"

# deploy
MAINNET=1 sh "$root/scripts/stage.sh" "$NS" "$WORK/stage" >"$WORK/stage.log" 2>&1 || die "stage.sh failed (see $WORK/stage.log)"
for p in p/$NS/gnogolf/physics p/$NS/gnogolf/course p/$NS/gnogolf/weblink p/$NS/gnogolf/jsonq r/$NS/gnogolf/store r/$NS/gnogolf/golf/v2 r/$NS/gnogolf/gnomes; do
	d=$WORK/stage/gno.land/$p
	if [ "$MCP" = 1 ] && [ "${p%%/*}" = p ]; then
		files=$(cd "$d" && for f in *; do jq -n --arg n "$f" --rawfile b "$f" '{name:$n,body:$b}'; done | jq -sc .)
		TXOUT=$(py mcp gno_addpkg "$(jq -nc --arg p "gno.land/$p" --argjson f "$files" '{profile:"local",deploy_path:$p,files:$f}')")
		rc=$? VIA=mcp GAS=$(printf %s "$TXOUT" | sed -n 's/^GasUsed: *//p')
	else
		sleep 2 # (the last deploy's block in, so that the sequence read is its next)
		TXOUT=$(echo "$PASS" | "$GNOKEY" maketx addpkg -home "$KH" -pkgpath "gno.land/$p" -pkgdir "$d" -gas-fee 10000000ugnot \
			-gas-wanted 900000000 -max-deposit 1000000000ugnot -remote "$RPC_ADDR" -chainid "$CHAINID" -broadcast -insecure-password-stdin test1 2>&1)
		printf %s "$TXOUT" | grep -q '^OK!'
		rc=$? VIA=gnokey GAS=$(printf %s "$TXOUT" | sed -n 's/^GAS USED: *//p')
	fi
	if [ $rc = 0 ]; then row "deploy" "addpkg gno.land/$p [$VIA]" "deployed" "deployed" 0 "$GAS"
	else row "deploy" "addpkg gno.land/$p [$VIA]" "deployed" "$(printf %s "$TXOUT" | tail -3)" 1 "$GAS"; die "deploy of $p failed"; fi
done
is "deploy" "gnomes.Owner()" "$OWNER" "$(qg 'Owner()')"
is "deploy" "gnomes.Treasury()" "$OWNER" "$(qg 'Treasury()')"
is "deploy" "store.Writer()" "$GOLF" "$(q "$STORE" 'Writer()')"

# SEED=1: the state the shop's screens need (the header), then the chain
# left running and $WORK/seed.env written
if [ "${SEED:-}" = 1 ]; then
	must() { [ "$nfail" = 0 ] || die "seed: step $n failed${TXOUT:+: $(why)} (see $OUT)"; }
	G=$root/data/gnomes.json
	pl() { jf "d['series'][0]['plan'][$1]$2" <"$G"; } # pl <world index> <field path>
	C1=$(pl 0 "['tiers']['common']['first']") R1=$(pl 0 "['tiers']['rare']['first']") L1=$(pl 0 "['tiers']['legendary']['first']")
	price() { qg "Gnome(\"$1\")" | jf 'd["price"]'; }
	recorded() { q "$STORE" "Has(\"totals\",\"assisted $1\")"; }
	days=${SEED_CLOSE:-}
	[ -z "$days" ] || { [[ $days =~ ^[0-9]+$ ]] && [ "$days" -ge 7 ]; } || die "seed: SEED_CLOSE is a number of days, 7 or more (close.gno closeNotice; unset: no closing date)"
	GASW=3000000000 ok "seed: publish the genesis" "published" test1 "$GN" AddSeries genesis "$(cat "$ROWS")"; must
	CLOSE=0 # (optional: none unless SEED_CLOSE; "try-local.sh close" sets one later)
	if [ -n "$days" ]; then
		CLOSE=$(($(chaintime) + days * 86400))
		ok "seed: close in $days days" "set" test1 "$GN" SetCloseAt "$CLOSE"; must
	fi
	ok "seed: the site" "set" test1 "$GN" SetSiteURL "https://gnogolf.xyz/"; must
	ok "seed: the treasury offered to treas" "offered" test1 "$GN" SetTreasury "$TREAS"; must
	ok "seed: treas accepts it" "accepted" treas "$GN" AcceptTreasury; must
	is "seed: Treasury()" "gnomes.Treasury()" "$TREAS" "$(qg 'Treasury()')"; must
	ok "seed: open the sale" "open" test1 "$GN" SetMintOpen true; must
	# the records first (finding a holing shot may wait out a period), so
	# that the player window starts when the rest is quick
	ok "seed: publish garden/3" "published" test1 "$GOLF" Publish garden/3 "$(awk '$1=="garden/3"{print $4}' "$root/data/holes.txt")" e2e; must
	for k in p1 b1; do
		a=$(addr $k)
		for _ in 1 2 3; do # (the weather may turn between the search and the round: search again)
			findshot
			[ -n "$shot" ] && tx $k "$GOLF" PlayRound garden/3/v1 "$shot"
			[ "$(recorded "$a")" = true ] && break
		done
		is "seed: $k holes garden/3 (a record)" "store.Has(\"totals\",\"assisted <$k>\")" "true" "$(recorded "$a")"; must
	done
	NOW=$(chaintime)
	ok "seed: the genesis on sale, 1 h player window" "opened" test1 "$GN" OpenSale genesis "$((NOW - 60))" 1; must
	UNTIL=$((NOW - 60 + 3600))
	C2=$((C1 + 1)) C3=$((C1 + 2))
	SEND=$(($(price "$C1") + $(price "$C2")))ugnot ok "seed: p1 buys Commons $C1, $C2" "sold" p1 "$GN" Buy "$C1,$C2"; must
	SEND=$(price "$R1")ugnot ok "seed: p1 buys Rare $R1" "sold" p1 "$GN" Buy "$R1"; must
	ok "seed: p1 wears $C1" "worn" p1 "$GN" Equip "$C1"; must
	SEND=$(price "$C3")ugnot ok "seed: b1 buys Common $C3" "sold" b1 "$GN" Buy "$C3"; must
	for w in ${SEED_WORLDS:-}; do # every course hole of the world (garden/3's data is there already: skipped)
		while read -r slot hex; do
			GASW=2000000000 ok "seed: publish $slot" "published" test1 "$GOLF" Publish "$slot" "$hex" e2e; must
		done < <(awk -v w="$w" 'index($1, w "/") == 1 && $1 != "garden/3" {print $1, $4}' "$root/data/holes.txt")
	done
	# closed at deploy: opened once the course is published, as a deploy does
	ok "seed: earned gnomes open (the course published)" "open" test1 "$GN" SetEarnedOpen true; must
	if [ "${SEED_PUBLISHING:-}" = 1 ]; then
		ok "seed: community publishing open" "open" test1 "$GOLF" SetPublishing true; must
	fi
	ENV=$WORK/seed.env
	{
		echo "# gnomes seed chain ($(date -u +%FT%TZ)): scripts/e2e-gnomes.sh SEED=1. Stop it: kill \$DEV_PID"
		echo "RPC=http://$RPC_ADDR"
		echo "WEB=http://$WEB_ADDR"
		echo "CHAINID=$CHAINID"
		echo "NS=$NS"
		echo "GOLF=$GOLF"
		echo "GNOMES=$GN"
		echo "STORE=$STORE"
		echo "KH=$KH"
		echo "PASS=$PASS"
		echo "GNOKEY=$GNOKEY"
		echo "WORK=$WORK"
		echo "DEV_PID=$DEV"
		echo "SALE_START=$((NOW - 60))"
		echo "SALE_PLAYERS_UNTIL=$UNTIL"
		echo "CLOSE_AT=$CLOSE"
		echo "LEGENDARY=$L1"
		echo "P1_GNOMES=$C1,$C2,$R1"
		echo "P1_EQUIPPED=$C1"
		echo "B1_GNOMES=$C3"
		for k in test1 p0 p1 b1 b2 treas; do echo "$k=$(addr $k)"; done
	} >"$ENV"
	log "e2e: seeded in ${SECONDS}s, $npass steps (the table is in $OUT); gnodev $DEV left running on $RPC_ADDR, gnoweb $WEB_ADDR"
	echo "$ENV"
	exit 0
fi

# catalogue
no "catalogue: owner only" "only the owner" p0 "$GN" AddSeries genesis "$(cat "$ROWS")"
no "catalogue: genesis first" "the genesis first" test1 "$GN" AddSeries drop2 "721|common|X|01"
GASW=3000000000 ok "catalogue: publish the genesis (720 rows)" "published" test1 "$GN" AddSeries genesis "$(cat "$ROWS")"
c=$(qg 'Collection()')
is "catalogue: Collection series" "Collection().series[0]" "genesis 1 720 0" "$(printf %s "$c" | jf '" ".join(str(x) for x in (d["series"][0]["name"], d["series"][0]["first"], d["series"][0]["last"], d["series"][0]["sold"]))')"
no "catalogue: once" "already published" test1 "$GN" AddSeries genesis "$(cat "$ROWS")"
# a name is letters, digits, spaces and - ' . (refused here: a link over the
# portrait, a bidi override)
no "catalogue: a name with a link" "a name is at most 24 of a-z" test1 "$GN" AddSeries drop2 "721|common|x](https://e.vil/p) ![t](https://e.vil/t.png|01"
no "catalogue: a name with a bidi override" "a name is at most 24 of a-z" test1 "$GN" AddSeries drop2 "$(printf '721|common|Pip \342\200\256gnp.evil|01')"
# near copies of the Legendary #104 (decision 014): its traits and a byte the portrait ignores, its name and a dot
r104=$(sed -n 104p "$ROWS")
no "catalogue: #104's traits and a byte more" "traits are format 1's 58 lowercase hex digits" test1 "$GN" AddSeries drop2 "721|legendary|Pip Copy|$(echo "$r104" | cut -d'|' -f4)00"
no "catalogue: #104's name and a dot" "is gnome 104's: every gnome is one of a kind" test1 "$GN" AddSeries drop2 "721|legendary|$(echo "$r104" | cut -d'|' -f3).|0101040000000000ff00ffff00ff00000000ff00ff00ff00ff00ff00ff"
# its twins (decision 014): a colour his look does not read, in place of his own
t104=$(echo "$r104" | cut -d'|' -f4)
for f in 8:00:brim 13:07:pattern 22:0c:material 28:03:prop; do
	IFS=: read -r at v what <<<"$f"
	no "catalogue: #104's look, a $what colour it does not draw" "look is gnome 104's" test1 "$GN" AddSeries drop2 "721|legendary|Pip Copy|${t104:0:$((2 * at))}$v${t104:$((2 * at + 2))}"
done
# look-alike names: I l 1 one letter, O 0 another; ASCII alone; a letter or a digit
no "catalogue: The MiIler" "name The MiIler is gnome 104's" test1 "$GN" AddSeries drop2 "721|legendary|The MiIler|0101040000000305ff00ffff00ff00000000ff00ff00ff00ff00ff00ff"
no "catalogue: The Gn0me Klng" "an earned gnome's" test1 "$GN" AddSeries drop2 "721|common|The Gn0me Klng|0101010000000305ff00ffff00ff00000000ff00ff00ff00ff00ff00ff"
no "catalogue: an accent" "a name is at most 24 of a-z" test1 "$GN" AddSeries drop2 "$(printf '721|legendary|Th\303\251 Miller|0101040000000305ff00ffff00ff00000000ff00ff00ff00ff00ff00ff')"
no "catalogue: a lone space" "a name is at most 24 of a-z" test1 "$GN" AddSeries drop2 "721|common| |0101010000000305ff00ffff00ff00000000ff00ff00ff00ff00ff00ff"
is "catalogue: Gnome(104)" "Gnome(\"104\").tier,name" "legendary The Miller" "$(qg 'Gnome("104")' | jf 'd["tier"] + " " + d["name"]')"

REALM_ADDR=$(py realm "$GN")
# no sale before the treasury is taken (else it would pay the deploying
# key) and the site set
NOW=$(chaintime)
no "ready: no sale before the treasury" "no sale before the treasury is taken" test1 "$GN" OpenSale genesis "$NOW" 0
no "treasury: owner only" "only the owner" p0 "$GN" SetTreasury "$TREAS"
no "treasury: not the realm" "not the realm's own address" test1 "$GN" SetTreasury "$REALM_ADDR"
ok "treasury: offered to treas" "offered" test1 "$GN" SetTreasury "$TREAS"
is "treasury: pending" "PendingTreasury(), Treasury()" "$TREAS $OWNER" "$(qg 'PendingTreasury()') $(qg 'Treasury()')"
no "ready: no sale before it is taken" "no sale before the treasury is taken" test1 "$GN" OpenSale genesis "$NOW" 0
no "treasury: only the offered takes it" "no treasury is offered to you" p0 "$GN" AcceptTreasury
norun "treasury: not through a run script" "no treasury is offered to you" treas 'AcceptTreasury(cross(cur))'
ok "treasury: treas accepts" "taken" treas "$GN" AcceptTreasury
is "treasury: moved" "Treasury(), PendingTreasury()" "$TREAS " "$(qg 'Treasury()') $(qg 'PendingTreasury()')"
no "ready: no sale before the site" "no sale before the site is set" test1 "$GN" OpenSale genesis "$NOW" 0
# the site link
no "site: owner only" "only the owner" p0 "$GN" SetSiteURL "https://gnogolf.xyz/"
no "site: https only" "a site link is https://" test1 "$GN" SetSiteURL "http://gnogolf.xyz/"
no "site: ends with /" "a site link is https://" test1 "$GN" SetSiteURL "https://gnogolf.xyz"
no "site: no query" "a site link is https://" test1 "$GN" SetSiteURL "https://gnogolf.xyz/?a=1"
ok "site: set" "set" test1 "$GN" SetSiteURL "https://gnogolf.xyz/"
is "site: SiteURL()" "SiteURL()" "https://gnogolf.xyz/" "$(qg 'SiteURL()')"


# the sale opens
SEND=36000000ugnot no "sale: closed at deploy" "the sale is closed" p0 "$GN" Buy 1
NOW=$(chaintime)
ok "sale: open, no closing date set (it is optional)" "open" test1 "$GN" SetMintOpen true
is "close: none set" "CloseAt()" "0" "$(qg 'CloseAt()')"
ok "close: set a year off, before any sale" "set" test1 "$GN" SetCloseAt "$((NOW + 365 * 86400))"
is "sale: MintOpen()" "MintOpen()" "true" "$(qg 'MintOpen()')"

# the genesis's one sale: its guards, then opened for later and withdrawn
# before it starts
SEND=36000000ugnot no "sale: none opened yet" "gnome 1 is not on sale" p0 "$GN" Buy 1
no "sale: owner only" "only the owner" p0 "$GN" OpenSale genesis 0 1
NOW=$(chaintime)
no "sale: no such series" "no series drop2" test1 "$GN" OpenSale drop2 "$NOW" 0
no "sale: 0 to 168 hours" "a player window is 0 to 168 hours" test1 "$GN" OpenSale genesis "$NOW" 169
# a start from a day back to a year ahead, in seconds (one in milliseconds
# would hold every close after it), and before the close
no "sale: a start in milliseconds" "a sale starts from a day before now to a year after" test1 "$GN" OpenSale genesis "$((NOW * 1000))" 0
no "sale: more than a day back" "a sale starts from a day before now to a year after" test1 "$GN" OpenSale genesis "$((NOW - 86400 - 60))" 0
no "sale: more than a year ahead" "a sale starts from a day before now to a year after" test1 "$GN" OpenSale genesis "$((NOW + 366 * 86400))" 0
no "sale: never from the close on" "the genesis sale starts before it closes" test1 "$GN" OpenSale genesis "$((NOW + 365 * 86400))" 0
LATER=$((NOW + 8 * 86400)) # (past the 7 days a close is announced ahead: one before it is refused for the start)
ok "sale: the genesis in eight days" "opened" test1 "$GN" OpenSale genesis "$LATER" 0
is "sale: Collection().series[0].sale" "Collection().series[0].sale start,playersUntil,prices" "$LATER $LATER 36000000,72000000,336000000,1296000000" \
	"$(qg 'Collection()' | jf '" ".join((str(d["series"][0]["sale"]["start"]), str(d["series"][0]["sale"]["playersUntil"]), ",".join(str(p) for p in d["series"][0]["sale"]["prices"])))')"
no "sale: once a series" "series genesis is on sale already" test1 "$GN" OpenSale genesis "$NOW" 0
SEND=36000000ugnot no "sale: not yet" "gnome 1 is not on sale yet" p0 "$GN" Buy 1
no "close: never before the genesis's sale starts" "the genesis sale starts on" test1 "$GN" SetCloseAt "$((LATER - 30))"
no "cancel: owner only" "only the owner" p0 "$GN" CancelSale genesis
no "cancel: no such sale" "series drop2 is on no sale" test1 "$GN" CancelSale drop2
ok "cancel: withdrawn before it starts" "withdrawn" test1 "$GN" CancelSale genesis
is "cancel: on no sale again" "Collection().series[0].sale" "None" "$(qg 'Collection()' | jf 'd["series"][0]["sale"]')"
SEND=36000000ugnot no "cancel: nothing on sale" "gnome 1 is not on sale" p0 "$GN" Buy 1

# a record: p1 holes garden/3 on golf/v2 (published here alone: the local
# Garden cup is that one hole), before the sale opens: its window runs on
# chain time, and finding the shot may wait out the weather
ok "record: publish garden/3" "published" test1 "$GOLF" Publish garden/3 "$(awk '$1=="garden/3"{print $4}' "$root/data/holes.txt")" e2e
findshot
is "record: a holing shot this weather" "SimulateRound(garden/3/v1, …)" "found ($shot)" "$([ -n "$shot" ] && echo "found ($shot)" || echo none)"
ok "record: p1 holes garden/3" "holed" p1 "$GOLF" PlayRound garden/3/v1 "$shot"
is "record: store totals" "store.Has(\"totals\",\"assisted <p1>\")" "true" "$(q "$STORE" "Has(\"totals\",\"assisted $P1\")")"

# the sale for good: started an hour back less WINDOW seconds, its player
# window an hour, so the window ends WINDOW seconds from now (a start is
# taken from a day back: what the window's own steps take)
WINDOW=${WINDOW:-240}
NOW=$(chaintime)
UNTIL=$((NOW + WINDOW))
ok "sale: the genesis, every gnome, its player window to $UNTIL" "opened" test1 "$GN" OpenSale genesis "$((UNTIL - 3600))" 1
no "cancel: a sale under way" "a sale is withdrawn only before it starts" test1 "$GN" CancelSale genesis
SEND=36000000ugnot no "player window: no record, refused" "players only until" p0 "$GN" Buy 1

# buys in the window
SEND=35999999ugnot no "buy: underpaid" "wrong payment, send exactly 36000000ugnot" p1 "$GN" Buy 5
SEND=36000001ugnot no "buy: overpaid" "wrong payment, send exactly 36000000ugnot" p1 "$GN" Buy 5
no "buy: nothing sent" "wrong payment" p1 "$GN" Buy 5
SEND=36000000ugnot no "buy: not an id" "not a gnome id" p1 "$GN" Buy 05
SEND=216000000ugnot no "buy: at most 5 ids" "name 1 to 5 gnomes" p1 "$GN" Buy 1,2,3,4,5,6
SEND=72000000ugnot no "buy: an id twice" "is named twice" p1 "$GN" Buy 5,5
SEND=36000000ugnot norun "buy: not through a run script" "call this directly" p1 'Buy(cross(cur), "5")'
t_before=$(bal "$TREAS")
SEND=36000000ugnot ok "buy: p1 buys Common 5 at its price" "sold" p1 "$GN" Buy 5
is "buy: treasury up by the price" "balance(treasury) after - before" "36000000" "$(($(bal "$TREAS") - t_before))"
is "buy: the realm keeps nothing" "balance(realm)" "0" "$(bal "$REALM_ADDR")"
is "buy: OwnerOf(5)" "OwnerOf(\"5\")" "$P1" "$(qg 'OwnerOf("5")')"
SEND=36000000ugnot no "buy: sold once" "already sold" p1 "$GN" Buy 5
SEND=72000000ugnot ok "buy: two in one call" "sold" p1 "$GN" Buy 6,7
SEND=36000000ugnot no "caps: player window, 3 Commons" "the player window takes 3 common a wallet" p1 "$GN" Buy 8
SEND=144000000ugnot ok "caps: 2 Rares in the window" "sold" p1 "$GN" Buy 73,74
SEND=72000000ugnot no "caps: no third Rare in the window" "the player window takes 2 rare a wallet" p1 "$GN" Buy 75
SEND=336000000ugnot ok "caps: 1 Epic in the window" "sold" p1 "$GN" Buy 94
SEND=336000000ugnot no "caps: no second Epic in the window" "the player window takes 1 epic a wallet" p1 "$GN" Buy 95

# a Legendary: sold as any gnome, by Buy at its sale's fixed price, to its
# first buyer, one a wallet
is "legendary: its price" "Gnome(\"104\").price" "1296000000" "$(qg 'Gnome("104")' | jf 'd["price"]')"
SEND=1295999999ugnot no "legendary: underpaid" "wrong payment, send exactly 1296000000ugnot" p1 "$GN" Buy 104
t_before=$(bal "$TREAS")
SEND=1296000000ugnot ok "legendary: p1 buys #104 at its price" "sold" p1 "$GN" Buy 104
is "legendary: treasury up by the price" "balance(treasury) after - before" "1296000000" "$(($(bal "$TREAS") - t_before))"
is "legendary: the realm keeps nothing" "balance(realm)" "0" "$(bal "$REALM_ADDR")"
is "legendary: OwnerOf(104)" "OwnerOf(\"104\")" "$P1" "$(qg 'OwnerOf("104")')"
SEND=1296000000ugnot no "legendary: a second buyer refused" "this gnome is already sold" b1 "$GN" Buy 104
# the window over: anyone buys, the lifetime caps alone
wait_until "$UNTIL" "the player window's end"
SEND=1296000000ugnot no "legendary: one a wallet" "the cap is 1 legendary a wallet" p1 "$GN" Buy 208
SEND=1296000000ugnot ok "legendary: b1 buys #208" "sold" b1 "$GN" Buy 208
SEND=1296000000ugnot no "legendary: #208 sold once" "this gnome is already sold" b2 "$GN" Buy 208
is "legendary: SoldOfTier(3)" "SoldOfTier(3)" "2" "$(qg 'SoldOfTier(3)')"

# the owner's switch: every sale paused, then open again
ok "pause: SetMintOpen(false)" "paused" test1 "$GN" SetMintOpen false
SEND=36000000ugnot no "pause: no buy" "the sale is closed" p0 "$GN" Buy 1
ok "pause: SetMintOpen(true)" "open" test1 "$GN" SetMintOpen true

# the prices: a sale keeps its own; SetPrice moves the sales yet to open (a
# later series'), and the lifetime cap
no "price: owner only" "only the owner" p0 "$GN" SetPrice common 40000000
no "price: bounds" "a price is between" test1 "$GN" SetPrice common 999999
ok "price: Common 40 GNOT for the sales yet to open" "set" test1 "$GN" SetPrice common 40000000
is "price: a sale keeps its prices" "Gnome(\"8\").price" "36000000" "$(qg 'Gnome("8")' | jf 'd["price"]')"
ok "price: a later series, drop2 (#721)" "published" test1 "$GN" AddSeries drop2 "721|common|Pip Frost|0101010000000000ff00ffff00ff00000000ff00ff00ff00ff00ff00ff"
is "price: on no sale, the next sale's price" "Gnome(\"721\").price" "40000000" "$(qg 'Gnome("721")' | jf 'd["price"]')"
ok "price: drop2's sale, no window" "opened" test1 "$GN" OpenSale drop2 "$(chaintime)" 0
is "price: its sale at the new price" "Collection().series[1].sale.prices[0]" "40000000" "$(qg 'Collection()' | jf 'd["series"][1]["sale"]["prices"][0]')"
commons=$(awk -F'|' '$1>=105 && $1<=207 && $2=="common"{print $1}' "$ROWS" | head -11 | tr '\n' ' ')
set -- $commons
SEND=180000000ugnot ok "caps: p0 (no record) buys 5 Commons, no window" "sold" p0 "$GN" Buy "$1,$2,$3,$4,$5"
SEND=180000000ugnot ok "caps: 5 more (10 Commons)" "sold" p0 "$GN" Buy "$6,$7,$8,$9,${10}"
SEND=36000000ugnot no "caps: lifetime, 10 Commons" "the cap is 10 common a wallet" p0 "$GN" Buy "${11}"
is "buy: SoldOfTier(0)" "SoldOfTier(0)" "13" "$(qg 'SoldOfTier(0)')"

# equip, locker
ok "equip: p1 wears 5" "worn" p1 "$GN" Equip 5
is "equip: Equipped(p1)" "Equipped(p1).id,tier" "5 common" "$(qg "Equipped(\"$P1\")" | jf 'd["id"] + " " + d["tier"]')"
is "worn: the one put on" "Worn(p1).id,equipped" "5 True" "$(qg "Worn(\"$P1\")" | jf 'd["id"] + " " + str(d["equipped"])')"
no "equip: not someone else's" "not your gnome" p0 "$GN" Equip 5
no "equip: not unsold" "not your gnome" p0 "$GN" Equip 9
ok "equip: p0 wears $1" "worn" p0 "$GN" Equip "$1"
is "worn: WornMany, repeats and junk skipped" "WornMany(\"p1,p0,p1,junk\")" "5,$1" \
	"$(qg "WornMany(\"$P1,$P0,$P1,junk\")" | jf '",".join(r["id"] for r in d["rows"])')"
ok "equip: p1 wears 6" "worn" p1 "$GN" Equip 6
ok "equip: p1 sends 6 to b1" "moved" p1 "$GN" TransferFrom "$P1" "$B1" 6
is "equip: a gnome sent on is worn no more" "Equipped(p1)" "" "$(qg "Equipped(\"$P1\")")"
ok "equip: off" "off" p0 "$GN" Equip ""
is "equip: Equipped(p0) after off" "Equipped(p0)" "" "$(qg "Equipped(\"$P0\")")"
is "locker: GnomesOf(p0, 0)" "GnomesOf(p0,0) total,next,rows" "10 -1 10" "$(qg "GnomesOf(\"$P0\",0)" | jf '" ".join(str(x) for x in (d["total"], d["next"], len(d["rows"])))')"
is "locker: GnomesOf(p0, 4)" "GnomesOf(p0,4) first row, rows" "$5 6" "$(qg "GnomesOf(\"$P0\",4)" | jf 'd["rows"][0]["id"] + " " + str(len(d["rows"]))')"
is "locker: GnomesOf(p1, 0) best first" "GnomesOf(p1,0) ids" "104,94,73,74,5,7" "$(qg "GnomesOf(\"$P1\",0)" | jf '",".join(r["id"] for r in d["rows"])')"
is "locker: past the end" "GnomesOf(p1,99) rows,next" "0 -1" "$(qg "GnomesOf(\"$P1\",99)" | jf 'str(len(d["rows"])) + " " + str(d["next"])')"
is "locker: TokenOfOwnerByIndex(p0, 9)" "TokenOfOwnerByIndex(p0,9)" "${10}" "$(qg "TokenOfOwnerByIndex(\"$P0\",9)")"

# the treasury moved on, to b1: until b1 takes it, sales pay the treasury in
# place
ok "treasury: offered to b1" "offered" test1 "$GN" SetTreasury "$B1"
is "treasury: pending" "PendingTreasury(), Treasury()" "$B1 $TREAS" "$(qg 'PendingTreasury()') $(qg 'Treasury()')"
rare=$(awk -F'|' '$1>=105 && $1<=207 && $2=="rare"{print $1; exit}' "$ROWS")
t_before=$(bal "$TREAS")
SEND=72000000ugnot ok "treasury: a buy while only offered" "sold" p0 "$GN" Buy "$rare"
is "treasury: still paid to treas" "balance(treas) after - before" "72000000" "$(($(bal "$TREAS") - t_before))"
no "treasury: only the offered takes it" "no treasury is offered to you" p0 "$GN" AcceptTreasury
norun "treasury: not through a run script" "no treasury is offered to you" b1 'AcceptTreasury(cross(cur))'
ok "treasury: b1 accepts" "taken" b1 "$GN" AcceptTreasury
is "treasury: moved" "Treasury(), PendingTreasury()" "$B1 " "$(qg 'Treasury()') $(qg 'PendingTreasury()')"
is "treasury: royalty follows" "RoyaltyInfo(\"5\", 1000000)" "$B1 50000" "$(qraw 'RoyaltyInfo("5",1000000)' | sed 's/^data: //' | head -2 | tr -d '()"' | awk '{print $1}' | paste -sd' ' -)"
t_before=$(bal "$B1")
SEND=36000000ugnot ok "treasury: a buy pays the new treasury" "sold" b2 "$GN" Buy "${11}"
is "treasury: up by the price" "balance(b1) after - before" "36000000" "$(($(bal "$B1") - t_before))"
is "treasury: the owner unchanged" "Owner()" "$OWNER" "$(qg 'Owner()')"

# a coin sent to the realm's address stays there until swept to the treasury
# (a call cannot carry one it does not read: the chain refuses "coins were
# sent but the called function never read them"); a plain bank send can
if echo "$PASS" | "$GNOKEY" maketx send -home "$KH" -to "$REALM_ADDR" -send 1ugnot -gas-fee 1000000ugnot -gas-wanted 10000000 \
	-remote "$RPC_ADDR" -chainid "$CHAINID" -broadcast -insecure-password-stdin p0 2>&1 | grep -q '^OK!'; then
	row "sweep: a stray coin" "p0: gnokey maketx send 1ugnot to the realm" "sent" "sent" 0
else row "sweep: a stray coin" "p0: gnokey maketx send 1ugnot to the realm" "sent" "refused" 1; fi
is "sweep: the realm holds it" "balance(realm)" "1" "$(bal "$REALM_ADDR")"
no "sweep: owner only" "only the owner" p0 "$GN" Sweep ugnot
t_before=$(bal "$B1")
ok "sweep: to the treasury" "swept" test1 "$GN" Sweep ugnot
is "sweep: the treasury has it" "balance(b1) after - before, balance(realm)" "1 0" "$(($(bal "$B1") - t_before)) $(bal "$REALM_ADDR")"

# token reads, page
md=$(qg 'TokenMetadata("5")')
is "metadata: JSON" "TokenMetadata(\"5\") name,external_url,tier" \
	"$(awk -F'|' '$1==5{print $3}' "$ROWS") https://gnogolf.xyz/g/5/ common" \
	"$(printf %s "$md" | jf 'd["name"] + " " + d["external_url"] + " " + d["attributes"][0]["value"]' 2>&1)"
is "token: TokenURI SVG" "TokenURI(\"5\") parsed as XML" "svg" "$(qg 'TokenURI("5")' | py svg 2>&1 | cut -d' ' -f1)"
is "token: image is TokenURI" "TokenMetadata(\"5\").image == TokenURI(\"5\")" "True" "$(printf %s "$md" | jf "d['image'] == '''$(qg 'TokenURI("5")')'''")"
is "token: unminted" "TokenURI(\"9\")" "error" "$(qraw 'TokenURI("9")' | grep -q 'gnomes: no such gnome' && echo error || echo none)"
is "token: Name, Symbol, TotalSupply" "Name() Symbol() TotalSupply()" "Gnogolf Gnomes GNOME 20" "$(qg 'Name()') $(qg 'Symbol()') $(qg 'TotalSupply()')"
if [ "$MCP" = 1 ]; then page=$(py mcp gno_render "$(jq -nc --arg r "$GN" '{profile:"local",realm:$r}')"); via=gno_render
else page=$("$GNOKEY" query vm/qrender -remote "$RPC_ADDR" -data "$GN:" 2>&1); via=qrender; fi
has "render: the collection" "Render(\"\") [$via]" "fixed price" "$page"
page=$(curl -s "http://$WEB_ADDR/r/$NS/gnogolf/gnomes:5")
has "render: a gnome on gnoweb" "GET /r/$NS/gnogolf/gnomes:5" "$(awk -F'|' '$1==5{print $3}' "$ROWS")" "$page"
has "render: a player" "Render(\"<p1>\")" "5" "$("$GNOKEY" query vm/qrender -remote "$RPC_ADDR" -data "$GN:$P1" 2>&1)"
has "render: not found" "Render(\"nope\")" "Not found" "$("$GNOKEY" query vm/qrender -remote "$RPC_ADDR" -data "$GN:nope" 2>&1)"

# the portraits: every catalogue gnome's page read, its portrait parsed and
# titled with its name; then the heaviest that is no Legendary bought, and
# what TokenURI costs per tier
set -- $(py portraits "http://$RPC_ADDR" "$GN" "$ROWS")
is "portrait: every page draws its gnome" "Render(\"1\") … Render(\"720\") [qrender]: SVG parsed, <title> its name" "720 -" "$1 $8"
is "portrait: no two alike" "distinct SVGs of the 720" "720" "$2"
within "portrait: the heaviest, #$3 ($4)" "its SVG's bytes (6 KiB)" 6144 "$5"
HEAVY=$6 heavyuri=$7
SEND=$(qg "Gnome(\"$HEAVY\")" | jf 'd["price"]')ugnot ok "portrait: b2 buys #$HEAVY" "sold" b2 "$GN" Buy "$HEAVY"
is "portrait: TokenURI is the page's portrait" "TokenURI(\"$HEAVY\") == its page's image" "True" "$([ "$(qg "TokenURI(\"$HEAVY\")")" = "$heavyuri" ] && echo True || echo False)"
within "portrait: TokenURI gas, the heaviest b2 buys (#$HEAVY)" "MsgRun TokenURI(\"$HEAVY\") - MsgRun OwnerOf" "$URIMAX" "$(urigas "$HEAVY")"
within "portrait: TokenURI gas, a Common (#5)" "MsgRun TokenURI(\"5\") - MsgRun OwnerOf" "$URIMAX" "$(urigas 5)"
within "portrait: TokenURI gas, a Rare (#73)" "MsgRun TokenURI(\"73\") - MsgRun OwnerOf" "$URIMAX" "$(urigas 73)"
within "portrait: TokenURI gas, an Epic (#94)" "MsgRun TokenURI(\"94\") - MsgRun OwnerOf" "$URIMAX" "$(urigas 94)"
within "portrait: TokenURI gas, a Legendary (#104)" "MsgRun TokenURI(\"104\") - MsgRun OwnerOf" "$URIMAX" "$(urigas 104)"

# earned gnomes: their own switch, apart from the sale's, closed at deploy
# (a cup counts as finished once its published slots are: a half-published
# course would mint early), opened once the course is published
is "earned: closed at deploy" "EarnedOpen() MintOpen()" "false true" "$(qg 'EarnedOpen()') $(qg 'MintOpen()')"
is "earned: Collection().earnedOpen" "Collection().earnedOpen" "False" "$(qg 'Collection()' | jf 'd["earnedOpen"]')"
no "earned: none before the owner opens them" "earned gnomes are paused" p1 "$GN" MintEarned wizard
no "earned: the switch, owner only" "only the owner" p0 "$GN" SetEarnedOpen true
ok "earned: the switch on" "open" test1 "$GN" SetEarnedOpen true
ok "earned: the switch off" "paused" test1 "$GN" SetEarnedOpen false
no "earned: none while it is off" "earned gnomes are paused" p1 "$GN" MintEarned wizard
ok "earned: the switch on again" "open" test1 "$GN" SetEarnedOpen true
is "earned: EarnedOpen()" "EarnedOpen()" "true" "$(qg 'EarnedOpen()')"
SEND=1ugnot no "earned: free" "an earned gnome is free" p1 "$GN" MintEarned wizard
no "earned: a kind" "no such earned gnome" p1 "$GN" MintEarned dragon
no "earned: not proven (Island Cup unpublished)" "not proven: pirate" p1 "$GN" MintEarned pirate
no "earned: not proven without a record" "not proven: wizard" p0 "$GN" MintEarned wizard
norun "earned: not through a run script" "call this directly" p1 'MintEarned(cross(cur), "wizard")'
ok "earned: p1 finished the Garden Cup (wizard)" "minted 1000001" p1 "$GN" MintEarned wizard
is "earned: OwnerOf(1000001)" "OwnerOf(\"1000001\")" "$P1" "$(qg 'OwnerOf("1000001")')"
no "earned: once" "already minted: wizard" p1 "$GN" MintEarned wizard
ok "earned: an ace on a par 2 is the cup at par (viking)" "minted 1000002" p1 "$GN" MintEarned viking
no "earned: bound to its player" "bound to its player" p1 "$GN" TransferFrom "$P1" "$P0" 1000001
no "earned: no approval" "bound to its player" p1 "$GN" Approve "$P0" 1000001
is "earned: TokenMetadata kind" "TokenMetadata(\"1000001\") tier,kind" "earned wizard" "$(qg 'TokenMetadata("1000001")' | jf 'd["attributes"][0]["value"] + " " + d["attributes"][2]["value"]')"
ok "earned: equip it" "worn" p1 "$GN" Equip 1000001
is "earned: Equipped" "Equipped(p1).tier" "earned" "$(qg "Equipped(\"$P1\")" | jf 'd["tier"]')"
is "earned: TokenURI SVG" "TokenURI(\"1000001\") parsed as XML" "svg" "$(qg 'TokenURI("1000001")' | py svg 2>&1 | cut -d' ' -f1)"
within "portrait: TokenURI gas, an earned gnome" "MsgRun TokenURI(\"1000001\") - MsgRun OwnerOf" "$URIMAX" "$(urigas 1000001)"

# close: announced at least 7 days ahead (close.gno closeNotice), so a live
# run sets and moves one but cannot wait it out. The close itself is tested
# in close_test.gno.
NOW=$(chaintime)
WEEK=$((7 * 86400))
no "close: owner only" "only the owner" p0 "$GN" SetCloseAt "$((NOW + WEEK + 3600))"
no "close: a week's notice" "at least 7 days ahead" test1 "$GN" SetCloseAt "$((NOW + 600))"
ok "close: set, a week and a day off" "set" test1 "$GN" SetCloseAt "$((NOW + WEEK + 86400))"
no "close: never later" "never later than" test1 "$GN" SetCloseAt "$((NOW + WEEK + 2 * 86400))"
NOW=$(chaintime)
CLOSE=$((NOW + WEEK + 3600))
ok "close: brought forward" "set" test1 "$GN" SetCloseAt "$CLOSE"
is "close: CloseAt()" "CloseAt()" "$CLOSE" "$(qg 'CloseAt()')"
is "close: Collection closesAt, not closed yet" "Collection() closesAt,closed" "$CLOSE False" "$(qg 'Collection()' | jf 'str(d["closesAt"]) + " " + str(d["series"][0]["closed"])')"
SEND=40000000ugnot ok "close: a later series sells on" "sold" b2 "$GN" Buy 721

# the owner
no "owner: only the offered accepts" "no transfer of the collection is offered to you" p0 "$GN" Accept
ok "owner: Transfer offers" "offered" test1 "$GN" Transfer "$P0"
ok "owner: p0 accepts" "taken" p0 "$GN" Accept
is "owner: moved, the treasury stays" "Owner() Treasury()" "$P0 $B1" "$(qg 'Owner()') $(qg 'Treasury()')"
no "owner: the old owner no more" "only the owner" test1 "$GN" SetMintOpen false

{
	echo
	echo "**$npass passed, $nfail failed** of $n steps.${FAILS:+ Failed:$FAILS.}"
} >>"$OUT"
log "e2e: $npass passed, $nfail failed; the table is in $OUT"
[ "$nfail" = 0 ]
