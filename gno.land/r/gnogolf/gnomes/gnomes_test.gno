package gnomes

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

var (
	deployer = testutils.TestAddress("deployer")
	alice    = testutils.TestAddress("alice")
	bob      = testutils.TestAddress("bob")
	selfAddr = chain.PackageAddress("gno.land/r/gnogolf/gnomes")
)

const testSite = "https://golf.example.org/"

// fresh is a new collection owned by the deployer: the placeholder genesis
// published and on sale with no player window, no closing date, the mint open.
func fresh(t *testing.T, rlm realm) {
	noSale(t, rlm)
	if err := openSale(genesisName, now(), 0); err != nil {
		panic(err)
	}
}

// published is a new collection with the placeholder genesis published,
// ready to sell.
func published(_ *testing.T, rlm realm) {
	setUp(0, rlm, deployer)
	ready()
	if err := addSeries(genesisName, placeholderGenesis()); err != nil {
		panic(err)
	}
}

// ready is a treasury taken and a site set, as no sale opens before.
func ready() { treasuryTaken, siteURL = true, testSite }

// skip moves block time on by at least seconds (a block is 5 seconds).
func skip(seconds int64) { testing.SkipHeights(seconds/5 + 1) }

// placeholderGenesis stands in for the designer's catalogue
// (data/gnomes.json), laid out as it is: seven worlds, each its 72 Commons,
// then its Rares, Epics and Legendary (the first worlds take the remainder).
// Names "Gnome <id>", traits lookFor(id).
func placeholderGenesis() string {
	var b strings.Builder
	id := int64(1)
	for w := int64(0); w < genesisWorlds; w++ {
		var world [len(tiers)]int64
		for i, s := range genesisSupply {
			world[i] = s / genesisWorlds
			if w < s%genesisWorlds {
				world[i]++
			}
		}
		b.WriteString(placeholderRows(id, world) + "\n")
		id += world[0] + world[1] + world[2] + world[3]
	}
	return strings.TrimSuffix(b.String(), "\n")
}

const genesisWorlds = 7

// placeholderRows is a series' rows from id first, each tier's in turn,
// Commons first.
func placeholderRows(first int64, supply [len(tiers)]int64) string {
	var b strings.Builder
	id := first
	for i := range tiers {
		for n := int64(0); n < supply[i]; n++ {
			b.WriteString(itoa(id) + "|" + tiers[i].name + "|Gnome " + itoa(id) + "|" + lookFor(id, i) + "\n")
			id++
		}
	}
	return strings.TrimSuffix(b.String(), "\n")
}

// lookFor is a look of tier's own for id (under 87,248): its hat, hat
// colour, beard and pattern from id, the rest plain, so no earned gnome's.
func lookFor(id int64, tier int) string {
	return "0101" + hexByte(tier+1) + "000000" + hexByte(int(id%19)) + hexByte(int(id/1064%82)) + "ff" + hexByte(int(id/19%8)) +
		"ffff" + hexByte(int(id/152%7)) + "ff00000000ff00ff00ff00ff00ff00ff"
}

func hexByte(n int) string { return string(hexDigits[n>>4]) + string(hexDigits[n&15]) }

// genesisTotal is the size of the genesis: its tiers added up.
func genesisTotal() int64 {
	n := int64(0)
	for _, s := range genesisSupply {
		n += s
	}
	return n
}

func TestThePlaceholderIsLaidOutAsTheCatalogue(cur realm, t *testing.T) {
	fresh(t, cur)
	for _, w := range [][5]int64{ // first, last Common, last Rare, last Epic, the Legendary
		{1, 72, 93, 103, 104}, {105, 176, 197, 207, 208}, {209, 280, 301, 310, 311},
		{312, 383, 404, 413, 414}, {415, 486, 506, 515, 516}, {517, 588, 608, 617, 618}, {619, 690, 710, 719, 720},
	} {
		for i, id := range w {
			want := []int{0, 0, 1, 2, topTier}[i]
			uassert.Equal(t, want, mustGnome(id).tier, "id "+itoa(id))
		}
	}
}

// testing.IssueCoins is not reverted when a call aborts: the realm's balance
// carries over between tests, so the tests check what a call changes.

// asUser readies a direct call by who with sent as its -send envelope,
// unspent, and returns who's realm. The test itself must pass it to
// testing.SetRealm: SetRealm acts on the frame that calls it, so in here it
// would be lost on return.
func asUser(who address, sent chain.Coins) runtime.Realm {
	testing.SetOriginCaller(who)
	testing.SetOriginSend(sent)
	testing.SetOriginSpend(nil)
	if len(sent) > 0 {
		testing.IssueCoins(selfAddr, sent)
	}
	return testing.NewUserRealm(who)
}

func ugnot(n int64) chain.Coins { return chain.Coins{{"ugnot", n}} }

func balance(a address) int64 {
	return banker.NewReadonlyBanker().GetCoin(a, "ugnot")
}

func mustGnome(id int64) gnome {
	g, ok := gnomeAt(id)
	if !ok {
		panic("no gnome " + itoa(id))
	}
	return g
}

// nthOfTier returns the n-th (from 0) catalogue id of tier i.
func nthOfTier(i, n int) int64 {
	for id := int64(1); id <= lastID(); id++ {
		if mustGnome(id).tier == i {
			if n == 0 {
				return id
			}
			n--
		}
	}
	panic("no such gnome of tier " + itoa(int64(i)))
}

// priceOf is what Buy charges for id now.
func priceOf(id int64) int64 {
	si := saleAt(id)
	if si < 0 {
		panic("on no sale: " + itoa(id))
	}
	return sales[si].prices[mustGnome(id).tier]
}

func common() int64 { return nthOfTier(0, 0) }

func legend() int64 { return nthOfTier(topTier, 0) }

// topTier is the last tier, the Legendaries'.
const topTier = len(tiers) - 1

func TestTheGenesisIs720Gnomes(t *testing.T) {
	want := map[string]int64{"common": 504, "rare": 144, "epic": 65, "legendary": 7}
	total := int64(0)
	for i, tr := range tiers {
		uassert.Equal(t, want[tr.name], genesisSupply[i], tr.name)
		total += genesisSupply[i]
	}
	uassert.Equal(t, int64(720), total, "10x a par-72 course")
}

func TestThePricesAtDeployAreTheDecidedOnes(t *testing.T) {
	want := map[string]int64{"common": 36_000_000, "rare": 72_000_000, "epic": 336_000_000, "legendary": 1_296_000_000}
	for _, tr := range tiers {
		uassert.Equal(t, want[tr.name], tr.price, tr.name)
		uassert.True(t, tr.price >= minPrice && tr.price <= maxPrice, tr.name+": within SetPrice's bounds")
	}
	uassert.Equal(t, "legendary", tiers[topTier].name)
}

func TestTheTiersGetDearerAndScarcer(t *testing.T) {
	for i := 1; i < len(tiers); i++ {
		uassert.True(t, tiers[i].price > tiers[i-1].price, tiers[i].name+": dearer than the tier below")
		uassert.True(t, genesisSupply[i] < genesisSupply[i-1], tiers[i].name+": scarcer than the tier below")
	}
}

func TestEveryTierHasItsCaps(t *testing.T) {
	uassert.Equal(t, int64(1), lifetimeCap[topTier], "one Legendary a wallet")
	for i := range tiers {
		uassert.True(t, playerCap[i] > 0 && playerCap[i] <= lifetimeCap[i], tiers[i].name)
	}
}
