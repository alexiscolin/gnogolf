package gnomes

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/urequire/v0"
)

// The published genesis keeps the config's promise: ids 1 to 720 in order,
// each tier as many rows as its genesis supply, a name and traits on each.
func TestTheGenesisKeepsTheConfigsPromise(cur realm, t *testing.T) {
	fresh(t, cur)
	var count [len(tiers)]int64
	for id := int64(1); id <= genesisTotal(); id++ {
		g, ok := gnomeAt(id)
		urequire.True(t, ok, "row "+itoa(id))
		uassert.Equal(t, id, g.id)
		uassert.Equal(t, genesisName, g.series)
		uassert.NotEmpty(t, g.name, "a name, row "+itoa(id))
		uassert.NotEmpty(t, g.traits, "traits, row "+itoa(id))
		count[g.tier]++
	}
	for i, tr := range tiers {
		uassert.Equal(t, genesisSupply[i], count[i], tr.name)
	}
	uassert.Equal(t, genesisTotal(), lastID())
	_, ok := gnomeAt(0)
	uassert.False(t, ok)
	_, ok = gnomeAt(lastID() + 1)
	uassert.False(t, ok)
}

func TestTheFirstSeriesIsTheGenesisAsConfigured(cur realm, t *testing.T) {
	setUp(0, cur, deployer)
	uassert.ErrorContains(t, addSeries("winter", placeholderGenesis()), "genesis first")
	short := [len(tiers)]int64{504, 144, 65, 6}
	uassert.ErrorContains(t, addSeries(genesisName, placeholderRows(1, short)), "legendary")
	urequire.NoError(t, addSeries(genesisName, placeholderGenesis()))
}

// A drop is data: a later series, of any size, continues the ids, and its
// gnomes sell, in a sale of their own, like the genesis's.
func TestALaterDropContinuesTheIDs(cur realm, t *testing.T) {
	fresh(t, cur)
	drop := placeholderRows(721, [len(tiers)]int64{3, 2, 0, 1})
	testing.SetRealm(asUser(alice, nil))
	urequire.AbortsContains(t, cur, "only the owner", func() { AddSeries(cross(cur), "winter-2027", drop) })
	testing.SetRealm(asUser(deployer, nil))
	AddSeries(cross(cur), "winter-2027", drop)

	uassert.Equal(t, int64(726), lastID())
	g := mustGnome(721)
	uassert.Equal(t, "winter-2027", g.series)
	uassert.Equal(t, 0, g.tier, "the drop's first row is common")
	uassert.Equal(t, topTier, mustGnome(726).tier, "its last is legendary")

	testing.SetRealm(asUser(alice, ugnot(tiers[0].price)))
	urequire.AbortsContains(t, cur, "not on sale", func() { Buy(cross(cur), "721") })
	testing.SetRealm(asUser(deployer, nil))
	OpenSale(cross(cur), "winter-2027", now(), 0)
	testing.SetRealm(asUser(alice, ugnot(tiers[0].price)))
	uassert.Equal(t, "721", Buy(cross(cur), "721"))
}

func TestASeriesIsRefusedWhole(cur realm, t *testing.T) {
	fresh(t, cur)
	a, b := lookFor(721, 0), lookFor(722, 0)
	for name, c := range map[string][2]string{
		"empty":          {"spring", ""},
		"a gap":          {"spring", "722|common|A|" + a},
		"a known tier":   {"spring", "721|mythic|A|" + a},
		"a name":         {"spring", "721|common||" + a},
		"traits":         {"spring", "721|common|A|"},
		"the shape":      {"spring", "721|common|A"},
		"once":           {genesisName, "721|common|A|" + a},
		"a slug":         {"Spring Drop", "721|common|A|" + a},
		"no gap after":   {"spring", "721|common|A|" + a + "\n723|common|B|" + b},
		"a leading 0":    {"spring", "0721|common|A|" + a},
		"a control":      {"spring", "721|common|A\x01|" + a},
		"a long name":    {"spring", "721|common|" + strings.Repeat("a", maxGnomeName+1) + "|" + a},
		"long traits":    {"spring", "721|common|A|" + strings.Repeat("a", maxTraits+1)},
		"a trailing \\n": {"spring", "721|common|A|" + a + "\n"},
	} {
		uassert.Error(t, addSeries(c[0], c[1]), name)
	}
	uassert.Equal(t, genesisTotal(), lastID(), "nothing was added")
}

// Storage griefing: only the owner publishes, and a series is bounded.
func TestASeriesIsBounded(cur realm, t *testing.T) {
	fresh(t, cur)
	big := placeholderRows(721, [len(tiers)]int64{maxSeriesRows + 1})
	uassert.ErrorContains(t, addSeries("big", big), "at most")

	for i := len(catalogue); i < maxSeries; i++ {
		id := lastID() + 1
		urequire.NoError(t, addSeries("drop-"+itoa(id), itoa(id)+"|common|A "+itoa(id)+"|"+lookFor(id, 0)))
	}
	id := lastID() + 1
	uassert.ErrorContains(t, addSeries("one-too-many", itoa(id)+"|common|A "+itoa(id)+"|"+lookFor(id, 0)), "series")
}

// A name is shown as Markdown, as text and as JSON: plain ASCII letters
// only, so none can turn into a link, an image, markup or text running
// backwards, nor pass for another with a letter from another script.
func TestANameIsLettersAndPlainMarks(cur realm, t *testing.T) {
	fresh(t, cur)
	for _, name := range []string{
		"x](https://e.vil/p) ![t](https://e.vil/t.png",
		"Pip \u202egnp.evil",
		"Pip \xff\xfe\"bad",
		"Pip <script>alert(1)</script>",
		"Pip [1]", "Pip (1)", "Pip & Co", "Pip #1", "Pip *", "Pip_1", "Pip `x`", "Pip \\", "Pip ~", "Pip !",
		"\u202aPip", "\u202bPip", "\u202cPip", "\u202dPip", "\u2066Pip", "\u2067Pip", "\u2068Pip", "\u2069Pip",
		"\u200ePip", "\u200fPip", "Pi\u200bp", "Pi\ufeffp", "Pip\u00ad", "Pip\u0301", "Pip\x7f", "Pip\u0085", "Pip\u00a0",
		"Pip \xc3", "Pip \xe2\x80", "Pip \xed\xa0\x80", "Pip \xc0\xaf",
		"Пип", "Πιπ", "Pip ×", "Pip ÷",
		"Zoë Brambleföot", "Ñandú", "Łucja Øster", "THE GNOME K\u0130NG", "Thé Miller",
		"", " ", "- ' .", strings.Repeat("x", maxGnomeName+1),
	} {
		uassert.ErrorContains(t, addSeries("spring", "721|common|"+name+"|"+lookFor(721, 0)), "gnomes: a name is", strconv.Quote(name))
	}
	for _, name := range []string{
		"Juniper Troutbridge", "Heat-Suit Hal", "O'Brien", "Pip Jr.", "Gnome 722", "x", strings.Repeat("x", maxGnomeName),
	} {
		urequire.NoError(t, addSeries("s"+itoa(lastID()+1), itoa(lastID()+1)+"|common|"+name+"|"+lookFor(lastID()+1, 0)), name)
		uassert.Equal(t, name, mustGnome(lastID()).name)
	}
}

// A row's traits are one look in its one form, its tier the row's: each of
// these is drawn as a look in range is (readLook ignores a byte past the
// 29th, draws a code past its table as the first, a colour past the palette
// as none, an earned tier as the earned gnome), so a near copy could pass
// for new. The verifier's: a Legendary's traits and one more byte.
func TestTraitsAreOneLookInItsOneForm(cur realm, t *testing.T) {
	fresh(t, cur)
	l := mustGnome(legend())
	g := lookFor(5000, topTier)
	put := func(at int, hex string) string { return g[:2*at] + hex + g[2*at+len(hex):] }
	for name, traits := range map[string]string{
		"a byte more":               l.traits + "00",
		"a byte less":               g[:len(g)-2],
		"capitals":                  strings.ToUpper(g),
		"not hex":                   put(fHat, "0g"),
		"not ASCII":                 g[:len(g)-2] + "é",
		"another format":            put(0, "02"),
		"another tier":              put(fTier, "01"),
		"an earned gnome's tier":    put(fTier, "00"),
		"an earned gnome's traits":  earnedTraits(3),
		"a hat past its table":      put(fHat, hexByte(artHatsN)),
		"a prop past its table":     put(fProp, hexByte(artPropsN)),
		"a colour past the palette": put(fBody, hexByte(int(paletteN))),
		"a thing worn past":         put(fWear, "00400000"),
	} {
		uassert.ErrorContains(t, addSeries("spring", itoa(lastID()+1)+"|legendary|Pip Shape|"+traits), "gnomes: traits", name)
	}
	uassert.Equal(t, genesisTotal(), lastID(), "nothing was added")
	for _, traits := range []string{put(fHat, hexByte(artHatsN-1)), put(fBody, hexByte(int(paletteN)-1)), put(fWear, "003fffff"), put(fHatColour, "ff")} {
		urequire.NoError(t, addSeries("s"+itoa(lastID()+1), itoa(lastID()+1)+"|legendary|Pip "+itoa(lastID()+1)+"|"+traits), traits)
		g = lookFor(lastID()+5000, topTier)
	}
}

// The earned nine's looks and the genesis's (svg_test's samples, its real
// rows) are each one look in its one form, none another's: so the genesis
// loads, and a row drawn as an earned gnome is refused.
func TestTheEarnedAndGenesisLooksAreFigures(t *testing.T) {
	seen := map[string]string{}
	for k := 0; k < artEarnedN; k++ {
		look, err := figureOf(artEarned(k), 0)
		uassert.NoError(t, err, earnedNames[k])
		seen[look] = earnedNames[k]
	}
	for _, s := range samples {
		if s.tier == "earned" {
			continue
		}
		look, err := figureOf(s.traits, tierAt(s.tier))
		uassert.NoError(t, err, s.name)
		uassert.Equal(t, "", seen[look], s.name)
		seen[look] = s.name
	}
}

// A look the chain takes as new is drawn as no gnome is. Each byte of the
// earned nine's and the genesis samples' traits, set to values of each kind
// (a code, a colour, none, past the palette, one off), makes a variant; each
// figureOf takes, under a key none of them has, must draw a figure none of
// them is (drawn on one frame, with no name: a twin across tiers counts). The
// widest run, every genesis row and every value of every byte, is
// docs/decisions/014-one-of-a-kind.md's.
func TestANewLookIsANewPicture(t *testing.T) {
	bases := []string{}
	for k := 0; k < artEarnedN; k++ {
		bases = append(bases, artEarned(k))
	}
	for _, s := range samples {
		if s.tier != "earned" {
			bases = append(bases, s.traits)
		}
	}
	keys, pictures := map[string]bool{}, map[string]bool{}
	for _, b := range bases {
		key, err := figureOf(b, int(b[5]-'1'))
		urequire.NoError(t, err, b)
		keys[key], pictures[draw(b)] = true, true
	}
	tried, taken := 0, 0
	for _, b := range bases {
		for f := 0; f < lookBytes; f++ {
			for _, v := range []byte{0, 1, 2, 7, 30, 81, 82, 254, 255, fromHex(b[2*f:2*f+2]) + 1, fromHex(b[2*f:2*f+2]) - 1} {
				tr := with(b, f, v)
				tried++
				tier := int(fromHex(tr[4:6])) - 1
				if tier < 0 || tier >= len(tiers) {
					continue
				}
				key, err := figureOf(tr, tier)
				if err != nil || keys[key] {
					continue
				}
				taken++
				uassert.False(t, pictures[draw(tr)], "a new key, an old picture: "+tr)
			}
		}
	}
	uassert.True(t, taken*4 > tried, "the test takes looks: "+itoa(int64(taken))+" of "+itoa(int64(tried)))
}

func fromHex(s string) byte { return byte(hexValue[s[0]]<<4 | hexValue[s[1]]) }

// The verifier's twins of genesis #104, The Miller (svg_test's samples):
// colours his look does not read are his look. So is a colour a part draws
// unset anyway: the Classic's brim as his hat, his beard white.
func TestATwinInUnreadColoursIsRefused(cur realm, t *testing.T) {
	setUp(0, cur, deployer)
	miller := "0101040401011131ff01062600ff000000080000ff00ff080b130b45ff"
	urequire.NoError(t, addSeries(genesisName, placeholderGenesis()))
	urequire.NoError(t, addSeries("s1", itoa(lastID()+1)+"|legendary|The Miller|"+miller))
	for name, f := range map[string][2]int{
		"a brim colour, his hat has no brim": {fBrim, 0x00},
		"a pattern colour, no pattern":       {fPatColour, 0x07},
		"a material colour, not neon":        {fMatColour, 0x0c},
		"a prop colour, his prop reads none": {fPropColour, 0x03},
	} {
		err := addSeries("s2", itoa(lastID()+1)+"|legendary|Other Pip|"+with(miller, f[0], byte(f[1])))
		uassert.ErrorContains(t, err, "look is gnome "+itoa(lastID())+"'s", name)
	}
	plain, _ := figureOf(classic, 0)
	for name, f := range map[string][2]int{
		"the brim the hat's red": {fBrim, 0x00},
		"the hat red":            {fHatColour, 0x00},
		"the beard white":        {fHair, 0x03},
	} {
		key, err := figureOf(with(classic, f[0], byte(f[1])), 0)
		urequire.NoError(t, err, name)
		uassert.Equal(t, plain, key, name)
		uassert.Equal(t, draw(classic), draw(with(classic, f[0], byte(f[1]))), name)
	}
}

// Every gnome is one of a kind across the whole catalogue: AddSeries refuses
// a row whose name (folded: foldName) or whose look (what the portrait draws
// of its traits: figureOf) another gnome has, in an earlier series, earlier
// in its own, or among the earned nine. So the owner cannot sell a second
// genesis Legendary under a new series, nor a near copy of one.
func TestEveryGnomeIsOneOfAKind(cur realm, t *testing.T) {
	fresh(t, cur)
	l := mustGnome(legend())
	next := itoa(lastID() + 1)
	for name, c := range map[string][2]string{
		"a genesis Legendary, whole":     {"its name", next + "|legendary|" + l.name + "|" + l.traits},
		"its name, other traits":         {"its name", next + "|legendary|" + l.name + "|" + lookFor(5000, topTier)},
		"its name and a dot":             {"its name", next + "|legendary|" + l.name + ".|" + lookFor(5000, topTier)},
		"its name in capitals, spaced":   {"its name", next + "|legendary|" + strings.ToUpper(l.name) + " |" + lookFor(5000, topTier)},
		"its traits, another name":       {"look", next + "|legendary|Pip Newname|" + l.traits},
		"its look, no hat colour":        {"look", next + "|legendary|Pip Newname|" + l.traits[:2*fHatColour] + "ff" + l.traits[2*fHatColour+2:]},
		"its look, bytes not drawn":      {"look", next + "|legendary|Pip Newname|" + l.traits[:2] + "ff" + l.traits[4:6] + "ffffff" + l.traits[12:50] + "07ff" + l.traits[54:]},
		"twice in the series":            {"gnome " + next + "'s", next + "|common|Pip Once|" + lookFor(5000, 0) + "\n" + itoa(lastID()+2) + "|common|Pip Once|" + lookFor(5001, 0)},
		"an earned gnome's name":         {"an earned gnome's", next + "|common|" + earnedNames[2] + "|" + lookFor(5000, 0)},
		"an earned gnome's look":         {"an earned gnome's", next + "|common|Pip Gold|" + artEarned(2)},
		"a later series copies the last": {"its name", next + "|common|Gnome 720|" + lookFor(5000, 0)},
		"I for 1":                        {"is gnome 1's", next + "|common|Gnome I|" + lookFor(5000, 0)},
		"l for 1":                        {"is gnome 1's", next + "|common|gnome l|" + lookFor(5000, 0)},
		"O for 0":                        {"is gnome 10's", next + "|common|Gnome 1O|" + lookFor(5000, 0)},
		"0 for o":                        {"an earned gnome's", next + "|common|The Gn0me King|" + lookFor(5000, 0)},
	} {
		err := addSeries("copies", c[1])
		uassert.ErrorContains(t, err, c[0], name)
		uassert.ErrorContains(t, err, "one of a kind", name)
	}
	uassert.ErrorContains(t, addSeries("copies", next+"|legendary|"+l.name+"|"+l.traits), "gnome "+itoa(l.id)+"'s", "names the gnome it copies")
	uassert.Equal(t, genesisTotal(), lastID(), "nothing was added")

	urequire.NoError(t, addSeries("winter", next+"|legendary|Pip Newname|"+lookFor(5000, topTier)))
	id := itoa(lastID() + 1)
	uassert.ErrorContains(t, addSeries("spring", id+"|common|Pip Other|"+lookFor(5000, 0)), "look is gnome "+next+"'s", "a later series' rows count too")
	urequire.NoError(t, addSeries("spring", id+"|common|Pip Other|"+lookFor(5001, 0)))
}
