// PKGPATH: gno.land/r/test/setterevents
package setterevents

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	gnomes "gno.land/r/gnogolf/gnomes"
)

// The owner's setters emit an event for an indexer to follow, with the new
// value: here the closing date's, the genesis's sale opened then withdrawn,
// the site's, and the earned gnomes' switch.
func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(gnomes.Owner()))
	gnomes.AddSeries(cross(cur), "genesis", genesis())
	ready(cur)
	gnomes.SetCloseAt(cross(cur), 4102444800)
	gnomes.OpenSale(cross(cur), "genesis", time.Now().Unix()+3600, 0)
	gnomes.CancelSale(cross(cur), "genesis")
	gnomes.SetSiteURL(cross(cur), "https://gnogolf.xyz/site/")
	gnomes.SetEarnedOpen(cross(cur), true)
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

// genesis is the genesis's 720 rows, each tier's in a run.
func genesis() string {
	var b strings.Builder
	id := 1
	for ti, t := range []struct {
		name string
		n    int
	}{{"common", 504}, {"rare", 144}, {"epic", 65}, {"legendary", 7}} {
		for i := 0; i < t.n; i++ {
			s := strconv.Itoa(id)
			b.WriteString(s + "|" + t.name + "|Pip " + s + "|" + look(ti, s) + "\n")
			id++
		}
	}
	return strings.TrimSuffix(b.String(), "\n")
}

// look is a row's traits: a format 1 look of tier ti's (from 0), its id s
// written in its things worn, so each its own.
func look(ti int, s string) string {
	return "01010" + strconv.Itoa(ti+1) + strings.Repeat("0", 30-len(s)) + s + "0000000000000000000000"
}

// Events:
// [
//   {
//     "type": "SeriesAdded",
//     "attrs": [
//       {
//         "key": "series",
//         "value": "genesis"
//       },
//       {
//         "key": "first",
//         "value": "1"
//       },
//       {
//         "key": "last",
//         "value": "720"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "SiteURLSet",
//     "attrs": [
//       {
//         "key": "url",
//         "value": "https://gnogolf.xyz/"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "TreasuryOffered",
//     "attrs": [
//       {
//         "key": "treasury",
//         "value": "g1v3jhqmr009jhyh6lta047h6lta047h6lur0t0x"
//       },
//       {
//         "key": "to",
//         "value": "g1wesh2mr5ta047h6lta047h6lta047h6ldvq8pf"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "RoyaltyUpdate",
//     "attrs": [
//       {
//         "key": "token",
//         "value": "gno.land/r/gnogolf/gnomes.GNOME.0000000"
//       },
//       {
//         "key": "scope",
//         "value": "default"
//       },
//       {
//         "key": "tokenId",
//         "value": ""
//       },
//       {
//         "key": "receiver",
//         "value": "g1wesh2mr5ta047h6lta047h6lta047h6ldvq8pf"
//       },
//       {
//         "key": "bps",
//         "value": "500"
//       }
//     ],
//     "pkg_path": "gno.land/p/nt/grc721/royalty/v0"
//   },
//   {
//     "type": "TreasurySet",
//     "attrs": [
//       {
//         "key": "from",
//         "value": "g1v3jhqmr009jhyh6lta047h6lta047h6lur0t0x"
//       },
//       {
//         "key": "to",
//         "value": "g1wesh2mr5ta047h6lta047h6lta047h6ldvq8pf"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "CloseAtSet",
//     "attrs": [
//       {
//         "key": "at",
//         "value": "4102444800"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "SaleOpened",
//     "attrs": [
//       {
//         "key": "series",
//         "value": "genesis"
//       },
//       {
//         "key": "start",
//         "value": "1234571490"
//       },
//       {
//         "key": "playersUntil",
//         "value": "1234571490"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "SaleCancelled",
//     "attrs": [
//       {
//         "key": "series",
//         "value": "genesis"
//       },
//       {
//         "key": "start",
//         "value": "1234571490"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "SiteURLSet",
//     "attrs": [
//       {
//         "key": "url",
//         "value": "https://gnogolf.xyz/site/"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   },
//   {
//     "type": "EarnedOpen",
//     "attrs": [
//       {
//         "key": "open",
//         "value": "true"
//       }
//     ],
//     "pkg_path": "gno.land/r/gnogolf/gnomes"
//   }
// ]
