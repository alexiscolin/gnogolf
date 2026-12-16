package gnomes

import (
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
)

func has(t *testing.T, page, want string) {
	t.Helper()
	uassert.True(t, strings.Contains(page, want), "wants "+want+" in:\n"+page)
}

func TestThePagesGnowebShows(cur realm, t *testing.T) {
	fresh(t, cur)
	home := Render("")
	has(t, home, "# Gnogolf Gnomes")
	has(t, home, "unless one is announced later (at least 7 days ahead).")
	has(t, home, "Every gnome is one of a kind: the chain refuses a new series' row whose name or whose look another gnome has, in any series or among the earned. "+
		"A name is plain ASCII letters, digits, spaces and - ' ., compared with capitals, spaces and - ' . aside and I, l and 1 as one letter, O and 0 as another; "+
		"a look by what its portrait draws, its parts and the colour each shows, so a colour it does not show, or shows as if unset, and its tier make no new look.")
	has(t, home, "## Sale")
	has(t, home, "| genesis | 1–720 | "+dateOf(sales[0].start)+" | 36 / 72 / 336 / 1296 GNOT | 0 of 720 |")

	g := Render("104")
	has(t, g, "# Gnome 104")
	has(t, g, "![Gnome 104](data:image/svg+xml;base64,")
	has(t, g, "legendary")
	has(t, g, "Unsold")

	has(t, Render("viking"), "Garden Cup at par or under")
	has(t, Render("nope"), "Not found")
	has(t, Render("0"), "Not found")

	testing.SetRealm(asUser(alice, ugnot(priceOf(1))))
	Buy(cross(cur), "1")
	Equip(cross(cur), "1")
	p := Render(alice.String())
	uassert.Equal(t, "/r/gnogolf/gnomes", hub)
	has(t, p, "Equipped: [Gnome 1](/r/gnogolf/gnomes:1)")
	has(t, p, "[#1](/r/gnogolf/gnomes:1)")
	has(t, Render("1"), "Owner: "+alice.String())
	has(t, Render(""), "| genesis | 1–720 | "+dateOf(sales[0].start)+" | 36 / 72 / 336 / 1296 GNOT | 1 of 720 |")
}

func TestTheHomeSaysTheClose(cur realm, t *testing.T) {
	fresh(t, cur)
	testing.SetRealm(asUser(deployer, nil))
	SetCloseAt(cross(cur), now()+30*24*3600)
	home := Render("")
	has(t, home, "to the first who buys it")
	has(t, home, "The genesis sale closes on "+dateOf(closeAt))
}

func TestGNOTIsWrittenPlainly(t *testing.T) {
	uassert.Equal(t, "36", gnot(36_000_000))
	uassert.Equal(t, "815.85", gnot(815_850_000))
	uassert.Equal(t, "0.000001", gnot(1))
}

// The page escapes a name as Markdown wherever it goes: even a name the rows'
// rule had let by could not close the brackets and swap the portrait for
// another image.
func TestANameOnThePageIsMarkdownEscaped(cur realm, t *testing.T) {
	fresh(t, cur)
	g := mustGnome(1)
	g.name = "x](https://e.vil/p) ![t](https://e.vil/t.png"
	page := renderGnome("1", g)
	uassert.False(t, strings.Contains(page, "](https://e.vil"), page)
	has(t, page, `# x\]\(https\:\/\/e\.vil\/p\) \!\[t\]\(https\:\/\/e\.vil\/t\.png`+"\n")
	has(t, page, `![x\]\(https\:\/\/e\.vil\/p\) \!\[t\]\(https\:\/\/e\.vil\/t\.png](data:image/svg+xml;base64,`)
	g.name = "Pip <script>alert(1)</script> & co"
	has(t, renderGnome("1", g), `# Pip \<script\>alert\(1\)\<\/script\> \& co`+"\n")
	uassert.Equal(t, `Heat\-Suit O\'Brien Jr\.`, markdownEscape("Heat-Suit O'Brien Jr."))
	uassert.Equal(t, "Zoë Brambleföot", markdownEscape("Zoë Brambleföot"))
}
