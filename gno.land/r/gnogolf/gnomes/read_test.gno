package gnomes

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/urequire/v0"
)

// The screens' reads: JSON, one query each, every answer versioned.

func TestCollectionSaysWhatTheMintPageShows(cur realm, t *testing.T) {
	fresh(t, cur)
	s := sales[0]
	uassert.Equal(t,
		`{"version":1,"open":true,"earnedOpen":false,"closesAt":`+itoa(closeAt)+`,"owner":"`+deployer.String()+`","treasury":"`+deployer.String()+
			`","pendingTreasury":"","site":"`+testSite+`","royaltyBps":500,`+
			`"tiers":[{"name":"common","price":36000000,"cap":10,"playerCap":3,"sold":0},`+
			`{"name":"rare","price":72000000,"cap":5,"playerCap":2,"sold":0},`+
			`{"name":"epic","price":336000000,"cap":2,"playerCap":1,"sold":0},`+
			`{"name":"legendary","price":1296000000,"cap":1,"playerCap":1,"sold":0}],`+
			`"series":[{"name":"genesis","first":1,"last":720,"sold":0,"closed":false,`+
			`"sale":{"start":`+itoa(s.start)+`,"playersUntil":`+itoa(s.playersUntil)+
			`,"prices":[36000000,72000000,336000000,1296000000]}}]}`,
		Collection())
}

func TestGnomeSaysWhoOwnsItAndItsPrice(cur realm, t *testing.T) {
	fresh(t, cur)
	id := common()
	row := func(owner string, sold bool) string {
		return `{"version":1,"id":"` + itoa(id) + `","series":"genesis","name":"Gnome ` + itoa(id) +
			`","tier":"common","traits":"` + lookFor(id, 0) + `","owner":"` + owner + `","price":36000000,"sold":` + strconv.FormatBool(sold) + `,"closed":false}`
	}
	uassert.Equal(t, row("", false), Gnome(itoa(id)))
	testing.SetRealm(asUser(alice, ugnot(priceOf(id))))
	Buy(cross(cur), itoa(id))
	uassert.Equal(t, row(alice.String(), true), Gnome(itoa(id)))
	for _, none := range []string{itoa(lastID() + 1), "007", "0", "", "1000001"} {
		uassert.Equal(t, `{"version":1,"id":""}`, Gnome(none), none)
	}
}

// Sold is the gallery's one query: a bit per id, set once it is sold.
func TestSoldIsABitmapOfTheCatalogue(cur realm, t *testing.T) {
	fresh(t, cur)
	uassert.Equal(t, strings.Repeat("0", 180), Sold(), "90 bytes for the genesis, two hex digits each")
	testing.SetRealm(asUser(alice, ugnot(priceOf(1)+priceOf(8))))
	Buy(cross(cur), "1,8")
	s := Sold()
	uassert.Equal(t, "81", s[0:2], "bit id-1: the first byte's first and last")
	uassert.Equal(t, strings.Repeat("0", 178), s[2:])
}

func lockerRow(id int64) string {
	g := mustGnome(id)
	return `{"id":"` + itoa(id) + `","tier":"` + tiers[g.tier].name + `","traits":"` + g.traits + `"}`
}

func TestGnomesOfIsTheLocker(cur realm, t *testing.T) {
	fresh(t, cur)
	uassert.Equal(t, `{"version":1,"owner":"`+alice.String()+`","total":0,"next":-1,"rows":[]}`, GnomesOf(alice, 0))
	id := common()
	testing.SetRealm(asUser(alice, ugnot(priceOf(id))))
	Buy(cross(cur), itoa(id))
	uassert.Equal(t, `{"version":1,"owner":"`+alice.String()+`","total":1,"next":-1,"rows":[`+lockerRow(id)+`]}`, GnomesOf(alice, 0))

	// it follows a transfer
	testing.SetRealm(asUser(alice, nil))
	TransferFrom(cross(cur), alice, bob, itoa(id))
	uassert.Equal(t, `{"version":1,"owner":"`+alice.String()+`","total":0,"next":-1,"rows":[]}`, GnomesOf(alice, 0))
	uassert.Equal(t, `{"version":1,"owner":"`+bob.String()+`","total":1,"next":-1,"rows":[`+lockerRow(id)+`]}`, GnomesOf(bob, 0))
}

// GnomesOf pages a wallet best first, 100 rows a page: a holder of many cannot
// make a read unbounded.
func TestGnomesOfPagesAWallet(cur realm, t *testing.T) {
	fresh(t, cur)
	// 205 Commons: one tier, so their rows come in id order (best first is worn_test's)
	var c []int64
	for id := int64(1); len(c) < 205; id++ {
		if g := mustGnome(id); g.tier == 0 {
			mintTo(alice, g)
			c = append(c, id)
		}
	}
	p0 := GnomesOf(alice, 0)
	uassert.True(t, strings.HasPrefix(p0, `{"version":1,"owner":"`+alice.String()+`","total":205,"next":100,"rows":[`+lockerRow(c[0])+","+lockerRow(c[1])+","))
	uassert.Equal(t, 100, countRows(p0))
	uassert.True(t, strings.Contains(GnomesOf(alice, 100), `"next":200,"rows":[`+lockerRow(c[100])+","))
	p2 := GnomesOf(alice, 200)
	uassert.True(t, strings.Contains(p2, `"next":-1`))
	uassert.Equal(t, 5, countRows(p2))
	uassert.True(t, strings.HasSuffix(p2, lockerRow(c[204])+"]}"))
	uassert.Equal(t, 0, countRows(GnomesOf(alice, 205)))
	uassert.Equal(t, p0, GnomesOf(alice, -3), "a negative offset reads from the start")
}

func countRows(s string) int { return strings.Count(s, `{"id":`) }

func TestReadsAreBounded(t *testing.T) {
	urequire.True(t, pageSize <= 100)
	urequire.True(t, maxPlayers <= 50)
}

// Each series counts its own sold ids, kept as it sells (a series' rows are
// read only for its own gnomes): a burn does not unsell one, and the counts
// match the gallery's bitmap.
func TestEachSeriesCountsItsOwnSold(cur realm, t *testing.T) {
	fresh(t, cur)
	testing.SetRealm(asUser(deployer, nil))
	AddSeries(cross(cur), "winter", placeholderRows(721, [len(tiers)]int64{3}))
	OpenSale(cross(cur), "winter", now(), 0)
	testing.SetRealm(asUser(alice, ugnot(priceOf(1)+priceOf(2))))
	Buy(cross(cur), "1,2")
	testing.SetRealm(asUser(alice, ugnot(priceOf(722))))
	Buy(cross(cur), "722")
	testing.SetRealm(asUser(alice, nil))
	Burn(cross(cur), "2")
	c := Collection()
	uassert.True(t, strings.Contains(c, `{"name":"genesis","first":1,"last":720,"sold":2,`), c)
	uassert.True(t, strings.Contains(c, `{"name":"winter","first":721,"last":723,"sold":1,`), c)
	uassert.True(t, strings.Contains(Render(""), "| winter | 721–723 |"), "the sale's table")
	uassert.True(t, strings.Contains(Render(""), "1 of 3 |"))
	uassert.True(t, strings.Contains(Render(""), "2 of 720 |"))
}
