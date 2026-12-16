package gnomes

import (
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/urequire/v0"
)

// What a wallet or a market reads of a token: the keys OpenSea and Adena
// read, computed from the row on every read.
func TestTokenMetadataIsTheRowsAsAWalletReadsIt(cur realm, t *testing.T) {
	fresh(t, cur)
	siteURL = "" // as at deploy: a sale cannot open so, an earned gnome can be minted so
	_, err := TokenMetadata("1")
	uassert.Error(t, err, "not minted")
	_, err = TokenMetadata("nope")
	uassert.Error(t, err)

	testing.SetRealm(asUser(alice, ugnot(priceOf(1))))
	Buy(cross(cur), "1")
	md, err := TokenMetadata("1")
	urequire.NoError(t, err)
	uri, _ := TokenURI("1")
	uassert.Equal(t,
		`{"name":"Gnome 1","description":"Gnome 1 of the Gnogolf Gnomes: a common of the genesis series. A ball to play with, cosmetic only.",`+
			`"image":"`+uri+`",`+
			`"attributes":[{"trait_type":"Tier","traitType":"Tier","value":"common"},{"trait_type":"Series","traitType":"Series","value":"genesis"}]}`,
		md, "no site set: no external_url, and the image is on chain whatever the site")

	testing.SetRealm(asUser(deployer, nil))
	SetSiteURL(cross(cur), "https://golf.example.org/")
	md, _ = TokenMetadata("1")
	uassert.True(t, strings.Contains(md, `"image":"`+uri+`","external_url":"https://golf.example.org/g/1/","externalUrl":"https://golf.example.org/g/1/","attributes"`), md)

	// an earned gnome's page is its kind's (the site builds /g/<kind>/: its ids are not known at build)
	k := mintEarnedFor(alice, 1)
	md, _ = TokenMetadata(itoa(k))
	uassert.True(t, strings.Contains(md, `"external_url":"https://golf.example.org/g/`+earnedKinds[0]+`/"`), md)
}

// The owner sets the site, held to golf's play link rule (p/gnogolf/weblink)
// and a final "/".
func TestTheOwnerMovesTheSite(cur realm, t *testing.T) {
	setUp(0, cur, deployer)
	uassert.Equal(t, "", SiteURL(), "none at deploy")
	testing.SetRealm(asUser(alice, nil))
	urequire.AbortsContains(t, cur, "only the owner", func() { SetSiteURL(cross(cur), "https://example.org/") })
	testing.SetRealm(asUser(deployer, nil))
	for _, bad := range []string{"http://example.org/", "https://", "https://x.org/?a=1", "https://x.org/)[x](y",
		"javascript:alert(1)", "https://example.org", "https://" + strings.Repeat("x", 100) + "/"} {
		urequire.AbortsContains(t, cur, "a site link is https://", func() { SetSiteURL(cross(cur), bad) }, bad)
	}
	SetSiteURL(cross(cur), "https://golf.example.org/")
	uassert.Equal(t, "https://golf.example.org/", SiteURL())
	uassert.True(t, strings.Contains(Collection(), `"site":"https://golf.example.org/"`))
	owner = ""
	urequire.AbortsContains(t, cur, "only the owner", func() { SetSiteURL(cross(cur), "https://example.org/") })
}

func TestAnEarnedTokensMetadataNamesItsKind(cur realm, t *testing.T) {
	f := withRows(t, cur)
	for _, id := range cupHoles(f, "garden", 18) {
		best(f, id, "assisted", alice.String(), 3)
	}
	testing.SetRealm(asUser(alice, nil))
	id := MintEarned(cross(cur), "viking")
	md, err := TokenMetadata(id)
	urequire.NoError(t, err)
	uassert.True(t, strings.Contains(md, `"name":"The Viking"`), md)
	uassert.True(t, strings.Contains(md, `{"trait_type":"Kind","traitType":"Kind","value":"viking"}`), md)
	uassert.True(t, strings.Contains(md, `"description":"The Viking, earned in play: Garden Cup at par or under. Bound to its player, cosmetic only."`), md)
	uri, err := TokenURI(id)
	urequire.NoError(t, err)
	uassert.True(t, strings.HasPrefix(uri, svgDataPrefix))
}

// A test's deploy (testnet, which stage.sh sets off mainnet) says so in the
// collection's name, its gnoweb page, every gnome's metadata and picture;
// mainnet's says none of it (the other tests, testnet off: TestTheTokenIsNamed,
// TestTokenMetadataIsTheRowsAsAWalletReadsIt, the portraits' goldens).
func TestATestnetDeploySaysItIsATest(cur realm, t *testing.T) {
	testnet = true
	defer func() { testnet = false }()
	fresh(t, cur)
	testing.SetRealm(asUser(alice, ugnot(priceOf(1))))
	Buy(cross(cur), "1")
	md, _ := TokenMetadata("1")
	uri, _ := TokenURI("1")
	uassert.Equal(t, "Gnogolf Gnomes (testnet)", Name())
	has(t, md, `"description":"Gnome 1 of the Gnogolf Gnomes (testnet): a common`)
	has(t, md, `{"trait_type":"Network","traitType":"Network","value":"testnet"}]}`)
	has(t, Render(""), "# Gnogolf Gnomes (testnet)\n")
	// the ribbon over the same picture, last: the look under it is the gnome's, unchanged
	g, _ := tokenAt(1)
	testnet = false
	off := drawGnome(g)
	uassert.False(t, strings.Contains(off, "TESTNET"))
	uassert.Equal(t, strings.TrimSuffix(off, "</svg>")+testnetMark+"</svg>", decodeDataURI(t, uri))
	has(t, decodeDataURI(t, uri), ">TESTNET</text>")
}
