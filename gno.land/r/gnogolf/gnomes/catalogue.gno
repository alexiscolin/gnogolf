package gnomes

import (
	"chain"
	"crypto/sha256"
	"errors"
	"strings"
)

// A series is one drop of the catalogue, published whole by the owner and
// never changed: its gnomes may be owned. The genesis comes first; a later
// drop is one more AddSeries, with no new code. Its rows are one gnome a
// line,
//
//	id|tier|name|traits
//
// ids following on from the last series with no gap. They are kept as one
// string and read in place (rows.gno): as structs they would cost several
// times the deposit.
//
// A series is a small object: its rows and their keys are objects of their
// own, read only when a gnome of it is (gnomeAt) or a series is published
// (addSeries). Kept inline, each walk of the catalogue (seriesAt, Collection)
// read every series' 85 KB of rows: about 2M gas a series walked.
type series struct {
	name        string
	first, last int64 // the ids of its first and last rows
	sold        int64 // its ids ever sold (a burn does not unsell one)
	rows        *text // written once, never rewritten: a sale writes sold, not rows
	keys        *text // its rows' names and looks as keys (keyOf), 2 a row, for AddSeries' uniqueness
}

// text is a string kept as an object of its own.
type text struct{ s string }

// A gnome is one row of the catalogue, or an earned gnome (earned.gno).
type gnome struct {
	id     int64
	series string
	tier   int // index in tiers, earnedTier for an earned one
	kind   int // an earned one's: 1 to 9 (earnedKinds); 0 otherwise
	name   string
	traits string
}

// Bounds: every read walks the series, and AddSeries checks a series' rows in
// one call.
const (
	maxSeries     = 64
	maxSeriesRows = 720 // the genesis's size: with maxSeries, AddSeries' worst case under 2.7e9 gas (decision 014)
	maxSeriesName = 32
	maxGnomeName  = 24 // the catalogue's own rule (web/lib/gnomes/validate.ts): the genesis's longest is 19
	maxTraits     = 256
)

// AddSeries publishes the next series of the catalogue from its rows.
// Refused whole if any row is wrong. Owner only.
func AddSeries(cur realm, name, data string) {
	assertOwner(0, cur)
	if err := addSeries(name, data); err != nil {
		panic(err)
	}
	s := catalogue[len(catalogue)-1]
	chain.Emit("SeriesAdded", "series", name, "first", itoa(s.first), "last", itoa(s.last))
}

func addSeries(name, data string) error {
	if len(catalogue) >= maxSeries {
		return errors.New("gnomes: at most " + itoa(maxSeries) + " series")
	}
	if !validSlug(name) {
		return errors.New("gnomes: a series name is 1 to " + itoa(maxSeriesName) + " of [a-z0-9-]")
	}
	if seriesNamed(name) >= 0 {
		return errors.New("gnomes: series " + name + " is already published")
	}
	if (len(catalogue) == 0) != (name == genesisName) {
		return errors.New("gnomes: the genesis first, and once")
	}
	if data == "" {
		return errors.New("gnomes: a series has rows")
	}
	first := lastID() + 1
	next := first
	var count [len(tiers)]int64
	var keys strings.Builder
	seen := map[string]int64{} // a key of this series -> its row's id
	for k := 1; k <= len(earnedKinds); k++ {
		look, _ := figureOf(artEarned(k-1), 0) // each valid: TestTheEarnedAndGenesisLooksAreFigures
		seen[keyOf('n', foldName(earnedNames[k-1]))], seen[keyOf('t', look)] = -1, -1
	}
	for start := 0; start <= len(data); {
		end := lineEnd(data, start)
		g, err := parseRow(data[start:end])
		if err != nil {
			return errors.New(err.Error() + ", row " + itoa(next))
		}
		if g.id != next {
			return errors.New("gnomes: row " + itoa(g.id) + " where " + itoa(next) + " was due")
		}
		look, err := figureOf(g.traits, g.tier)
		if err != nil {
			return errors.New(err.Error() + ", row " + itoa(next))
		}
		for _, k := range []string{keyOf('n', foldName(g.name)), keyOf('t', look)} {
			if was, ok := seen[k]; ok {
				return errUnique(g, k, was)
			}
			seen[k] = g.id
			keys.WriteString(k)
		}
		count[g.tier]++
		next++
		if next-first > maxSeriesRows {
			return errors.New("gnomes: a series has at most " + itoa(maxSeriesRows) + " rows")
		}
		start = end + 1
	}
	// every earlier series' keys, read once each: a gnome is one of a kind
	// across the whole catalogue, not only within its series
	for i := range catalogue {
		ks := catalogue[i].keys.s
		for j := 0; j < len(ks); j += keySize {
			if id, ok := seen[ks[j:j+keySize]]; ok {
				g, _ := parseRow(rowOf(data, id))
				return errUnique(g, ks[j:j+keySize], catalogue[i].first+int64(j/keySize/2))
			}
		}
	}
	if name == genesisName {
		for i, tr := range tiers {
			if count[i] != genesisSupply[i] {
				return errors.New("gnomes: the genesis has " + itoa(count[i]) + " " + tr.name +
					", the config says " + itoa(genesisSupply[i]))
			}
		}
	}
	catalogue = append(catalogue, series{name: name, first: first, last: next - 1, rows: &text{data}, keys: &text{keys.String()}})
	ends = append(ends, next-1)
	// the sold bitmap's bytes for these ids, paid here by the owner: not by
	// whoever buys first in this series (nor in it after a series skipped)
	for int64(len(sold))*8 < next-1 {
		sold = append(sold, 0)
	}
	return nil
}

// ends is each series' last id, in publishing order: seriesAt walks it, one
// small object, not the series.
var ends []int64

// keySize is a key's length: its kind byte, then 7 bytes of a SHA-256. Two
// different names (or looks) share a key once in 2^56: among 46,080 rows (64
// series of 720), a refusal that should not be under one chance in 10^7, which a renamed row
// answers.
const keySize = 8

// keyOf is the key of a row's name (kind 'n', folded: foldName) or look
// (kind 't': figureOf).
func keyOf(kind byte, s string) string {
	h := sha256.Sum256([]byte(s))
	h[0] = kind
	return string(h[:keySize])
}

// foldName is a name as AddSeries compares it: capitals lowered, its spaces
// and - ' . dropped, I l 1 one letter and O 0 another (plainName lets only
// ASCII in). So "The Miller.", "the  miller" and "The MiIler" are one name.
func foldName(s string) string {
	var b [maxGnomeName]byte // a name is at most as long: plainName
	n := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c <= '.': // space, ' - and .: all plainName allows under '0'
			continue
		case c >= 'A' && c <= 'Z':
			c += 'a' - 'A'
		}
		switch c {
		case 'i', '1':
			c = 'l'
		case '0':
			c = 'o'
		}
		b[n] = c
		n++
	}
	return string(b[:n])
}

// figureOf checks a row's traits are one look in its one form, and returns
// its key as drawn (lookKey): so a byte the portrait does not read (the
// series, tier, number, home, archetype and holing bytes; a colour no layer
// of the look reads), or a colour its slot draws unset anyway, makes no new
// look. Refused: other than format 1's 29 bytes in lowercase hex, a tier byte
// other than the row's (an earned look's 0 among them), a code past its
// table, a colour past the palette, a thing worn past artWearN. Each of those
// is drawn as some look in range is (readLook).
func figureOf(traits string, tier int) (string, error) {
	var b look
	bad := len(traits) != len(b)*2
	for i := 0; i < lookBytes && !bad; i++ {
		hi, lo := hexValue[traits[2*i]], hexValue[traits[2*i+1]]
		bad = hi|lo > 15
		b[i] = hi<<4 | lo
	}
	if bad || b[0] != 1 || int(b[fTier]) != tier+1 {
		return "", errors.New("gnomes: traits are format 1's " + itoa(2*lookBytes) + " lowercase hex digits, the row's tier in them")
	}
	if b[fHat] >= artHatsN || b[fBeard] >= artBeardsN || b[fPattern] >= artPatternsN || b[fPiece] >= artPiecesN ||
		b[fMaterial] >= artMaterialsN || b[fTrail] >= artTrailsN || b[fProp] >= artPropsN {
		return "", errors.New("gnomes: traits: a code past its table")
	}
	for _, c := range [...]byte{b[fHatColour], b[fBrim], b[fHair], b[fBody], b[fPatColour], b[fAccent], b[fPieceCol], b[fMatColour], b[fTrailCol], b[fPropColour]} {
		if c >= paletteN && c != noColour {
			return "", errors.New("gnomes: traits: a colour past the palette")
		}
	}
	if (uint32(b[fWear])<<24|uint32(b[fWear+1])<<16|uint32(b[fWear+2])<<8|uint32(b[fWear+3]))>>artWearN != 0 {
		return "", errors.New("gnomes: traits: a thing worn past " + itoa(artWearN))
	}
	return lookKey(b), nil
}

// paletteN is how many colours the palette has.
const paletteN = byte(len(artPalette) / 6)

// hexValue is each byte's value as a lowercase hex digit, 255 for none: a
// table, for figureOf's loop, at a third of the gas of strings.IndexByte.
const hexValue = no16 + no16 + no16 +
	"\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\xff\xff\xff\xff\xff\xff" + // 0 to 9
	no16 + no16 +
	"\xff\x0a\x0b\x0c\x0d\x0e\x0f\xff\xff\xff\xff\xff\xff\xff\xff\xff" + // a to f
	no16 + no16 + no16 + no16 + no16 + no16 + no16 + no16 + no16

const no16 = "\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff"

// errUnique refuses row g, whose key k gnome was has (-1: an earned gnome).
func errUnique(g gnome, k string, was int64) error {
	what := "name " + g.name + " is"
	if k[0] == 't' {
		what = "look is"
	}
	whose := "an earned gnome's"
	if was > 0 {
		whose = "gnome " + itoa(was) + "'s"
	}
	return errors.New("gnomes: row " + itoa(g.id) + ": its " + what + " " + whose + ": every gnome is one of a kind")
}

// lastID is the id of the catalogue's last gnome, 0 before the genesis.
func lastID() int64 {
	if len(catalogue) == 0 {
		return 0
	}
	return catalogue[len(catalogue)-1].last
}

// gnomeAt returns gnome id from the catalogue, false when there is none.
func gnomeAt(id int64) (gnome, bool) {
	si := seriesAt(id)
	if si < 0 {
		return gnome{}, false
	}
	g, err := parseRow(rowOf(catalogue[si].rows.s, id))
	if err != nil {
		return gnome{}, false
	}
	g.series = catalogue[si].name
	return g, true
}

// seriesAt returns the index of the series gnome id is in, -1 when none.
func seriesAt(id int64) int {
	if id < 1 {
		return -1
	}
	for i, last := range ends {
		if id <= last {
			return i
		}
	}
	return -1
}

// seriesNamed returns the index of series name, -1 when none.
func seriesNamed(name string) int {
	for i := range catalogue {
		if catalogue[i].name == name {
			return i
		}
	}
	return -1
}

func validSlug(s string) bool {
	if s == "" || len(s) > maxSeriesName {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return true
}
