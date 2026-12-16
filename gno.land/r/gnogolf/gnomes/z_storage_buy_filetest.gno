// PKGPATH: gno.land/r/test/storedbuy
package storedbuy

import (
	"chain"
	"strconv"
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	gnomes "gno.land/r/gnogolf/gnomes"
)

// What a first buy stores, which its buyer pays: this file is
// z_storage_genesis and one common bought, so the bytes below less that
// file's are the buy's: 3,552 bytes, 0.36 GNOT of deposit (10,465 with
// grc721/enumerable); AddSeries sized the sold bitmap. Most of it is the
// ledger's own two rows for a new holder, its owner and its balance. On a
// v1.8.1 chain a wallet's first gnome stores more, about 5,400 bytes
// (gnokey's STORAGE DELTA; decision 007's table).
// Its gas less z_storage_genesis's is the buy's, 7.3M: a sale writes nothing
// beside the catalogue's rows, so it never rewrites them. The -send
// envelope lands on the realm called, as on chain: the test names gnomes its
// payee.
func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(gnomes.Owner()))
	gnomes.AddSeries(cross(cur), "genesis", genesis())
	ready(cur)
	gnomes.OpenSale(cross(cur), "genesis", time.Now().Unix(), 0)
	gnomes.SetMintOpen(cross(cur), true)
	println(gnomes.Gnome("720"))

	buyer := testutils.TestAddress("buyer")
	price := chain.Coins{{"ugnot", 36_000_000}}
	testing.SetOriginCaller(buyer)
	testing.SetOriginSend(price)
	testing.IssueCoins(chain.PackageAddress("gno.land/r/gnogolf/gnomes"), price)
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/gnogolf/gnomes"))
	testing.SetRealm(testing.NewUserRealm(buyer))
	println(gnomes.Buy(cross(cur), "1"))
}

// ready takes the treasury and sets the site, as a deploy does before its
// first sale (no sale opens before).
func ready(cur realm) {
	gnomes.SetSiteURL(cross(cur), "https://gnogolf.xyz/")
	vault := testutils.TestAddress("vault")
	gnomes.SetTreasury(cross(cur), vault)
	testing.SetOriginCaller(vault)
	testing.SetRealm(testing.NewUserRealm(vault))
	gnomes.AcceptTreasury(cross(cur))
	testing.SetOriginCaller(gnomes.Owner())
	testing.SetRealm(testing.NewUserRealm(gnomes.Owner()))
}

// genesis is z_storage_genesis's.
func genesis() string {
	var b strings.Builder
	id := 1
	for w := 0; w < 7; w++ {
		rares, epics := 20, 9
		if w < 4 {
			rares = 21
		}
		if w < 2 {
			epics = 10
		}
		for ti, t := range []struct {
			name string
			n    int
		}{{"common", 72}, {"rare", rares}, {"epic", epics}, {"legendary", 1}} {
			for i := 0; i < t.n; i++ {
				s := strconv.Itoa(id)
				b.WriteString(s + "|" + t.name + "|Pip Seedwell " + s + "|" + look(ti, s) + "\n")
				id++
			}
		}
	}
	return strings.TrimSuffix(b.String(), "\n")
}

// look is a row's traits: a format 1 look of tier ti's (from 0), its id s
// written in its things worn, so each its own.
func look(ti int, s string) string {
	return "01010" + strconv.Itoa(ti+1) + strings.Repeat("0", 30-len(s)) + s + "0000000000000000000000"
}

// Output:
// {"version":1,"id":"720","series":"genesis","name":"Pip Seedwell 720","tier":"legendary","traits":"0101040000000000000000000000000007200000000000000000000000","owner":"","price":1296000000,"sold":false,"closed":false}
// 1

// Storage:
// gno.land/r/gnogolf/gnomes: 82072
// gno.land/r/test/storedbuy: 0

// Gas:
// 1416996202
