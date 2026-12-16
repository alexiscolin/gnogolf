package gnomes

import (
	"errors"
	"strings"
)

// A series' rows are read in place. Ids follow on with no gap, so an id's row
// is found by bisection on byte offsets, stepping back to the line's start:
// about ten steps for the genesis.

// rowOf returns the line of gnome id in rows, "" when there is none.
func rowOf(rows string, id int64) string {
	lo, hi := 0, len(rows)
	for lo < hi {
		mid := lo + (hi-lo)/2
		start := lineStart(rows, mid)
		end := lineEnd(rows, start)
		at := idOf(rows[start:end])
		switch {
		case at == id:
			return rows[start:end]
		case at < id:
			lo = end + 1
		default:
			hi = start
		}
	}
	return ""
}

// lineStart is the first byte of the line containing offset i.
func lineStart(rows string, i int) int {
	return strings.LastIndexByte(rows[:i], '\n') + 1
}

// lineEnd is the offset of the newline ending the line starting at start,
// or len(rows) for the last line.
func lineEnd(rows string, start int) int {
	if n := strings.IndexByte(rows[start:], '\n'); n >= 0 {
		return start + n
	}
	return len(rows)
}

// idOf reads the id at the start of a row, 0 when there is none.
func idOf(row string) int64 {
	n := strings.IndexByte(row, '|')
	if n < 0 {
		return 0
	}
	return parseID(row[:n])
}

// parseRow reads "id|tier|name|traits", checking every field but the traits:
// AddSeries checks those (figureOf: hex digits alone, so no | in them), and a
// row is written by it alone. Three IndexByte, not strings.Split: a third of
// the gas, on every read of a gnome.
func parseRow(row string) (gnome, error) {
	var f [4]string
	for i := 0; i < 3; i++ {
		n := strings.IndexByte(row, '|')
		if n < 0 {
			return gnome{}, errors.New("gnomes: a row is id|tier|name|traits")
		}
		f[i], row = row[:n], row[n+1:]
	}
	f[3] = row
	id := parseID(f[0])
	if id == 0 {
		return gnome{}, errors.New("gnomes: a row starts with its id")
	}
	ti := tierAt(f[1])
	if ti < 0 {
		return gnome{}, errors.New("gnomes: unknown tier " + f[1])
	}
	if !plainName(f[2]) {
		return gnome{}, errors.New("gnomes: a name is at most " + itoa(maxGnomeName) + " of a-z, A-Z, 0-9, space and - ' ., with a letter or digit")
	}
	return gnome{id: id, tier: ti, name: f[2], traits: f[3]}, nil
}

// plainName reports whether s may be a gnome's name, wherever it is shown
// (gnoweb's Markdown, a wallet's text, a market's JSON, the portrait's SVG):
// 1 to maxGnomeName bytes, each an ASCII letter, a digit, a space or one of
// - ' . and one letter or digit at least. So nothing a page reads as markup
// or a link, nothing unseen, and no look-alike letter from another script
// (foldName folds the ASCII ones). web/lib/gnomes/rows.ts keeps the same rule
// (rowcases_test.gno).
func plainName(s string) bool {
	if len(s) > maxGnomeName {
		return false
	}
	named := false
	for i := 0; i < len(s); i++ {
		switch c := s[i]; {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
			named = true
		case c == ' ', c == '-', c == '\'', c == '.':
		default:
			return false
		}
	}
	return named
}
