// PKGPATH: gno.land/r/test/portraitread
package portraitread

import (
	"chain"
	"strconv"
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	gnomes "gno.land/r/gnogolf/gnomes"
)

// What a portrait costs to read: z_portrait_base buys gnome 199, Figurehead
// Fen, the dearest picture of the Genesis to draw (an Epic: its look and its
// tier's two rings, 7,610 bytes of data URI), at its real row: its tier, its
// name, its traits; z_portrait_read buys it and reads its TokenURI. The
// difference of their gas is the read as `gno test` counts it: 74.1M.
//
// A chain counts 7.1M more for the same TokenURI on a local chain built
// from this toolchain. `gno test` runs on a store with no gas meter, so it
// never charges what a fresh call pays to load each object it reads from
// the chain's store (per object 59,000 to read, then 17 a byte, and amino's
// decoding a byte), the catalogue's 60 KB string and the ledger's nodes
// among them. Budget a TokenURI call from the chain's figure, not this one.
func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(gnomes.Owner()))
	gnomes.AddSeries(cross(cur), "genesis", genesis())
	ready(cur)
	gnomes.OpenSale(cross(cur), "genesis", time.Now().Unix(), 0)
	gnomes.SetMintOpen(cross(cur), true)

	buyer := testutils.TestAddress("buyer")
	price := chain.Coins{{"ugnot", 336_000_000}}
	testing.SetOriginCaller(buyer)
	testing.SetOriginSend(price)
	testing.IssueCoins(chain.PackageAddress("gno.land/r/gnogolf/gnomes"), price)
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/gnogolf/gnomes"))
	testing.SetRealm(testing.NewUserRealm(buyer))
	tid := gnomes.Buy(cross(cur), "199")
	uri, err := gnomes.TokenURI(tid)
	println(tid, err == nil, len(uri))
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

// genesis is z_storage_genesis's, gnome 199 at its real row (an Epic of
// the second world, Figurehead Fen, its traits as data/gnomes.json has them).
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
				name, traits := "Pip Seedwell "+s, look(ti, s)
				if id == 199 {
					name, traits = "Figurehead Fen", "0101030002040932ff06345100ff000000000100ff02330c0302330cff"
				}
				b.WriteString(s + "|" + t.name + "|" + name + "|" + traits + "\n")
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
// 199 true 7610

// Gas:
// 1485013446
