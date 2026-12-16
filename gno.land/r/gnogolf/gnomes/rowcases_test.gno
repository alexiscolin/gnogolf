package gnomes

import (
	"strconv"
	"strings"
	"testing"
)

// rowCases is what a row's name and a Common's traits may be (plainName,
// figureOf), a case a line: its field, "ok" or "no", and the text Go-quoted.
// web/test/gnomes.test.ts reads this list to hold the client's rule
// (lib/gnomes/rows.ts) to this one.
const rowCases = `
name ok "Heat-Suit Hal"
name ok "O'Brien Jr."
name ok "Gnome 721"
name ok "721"
name ok "x"
name ok "xxxxxxxxxxxxxxxxxxxxxxxx"
name no ""
name no " "
name no "- ' ."
name no "xxxxxxxxxxxxxxxxxxxxxxxxx"
name no "Zo\u00eb Bramblef\u00f6ot"
name no "\u0141ucja \u00d8ster"
name no "THE GNOME K\u0130NG"
name no "Th\u00e9 Miller"
name no "x](https://e.vil/p) ![t](https://e.vil/t.png"
name no "Pip \u202egnp.evil"
name no "Pip <script>alert(1)</script>"
name no "Pip \ufffd"
name no "Pi\u200bp"
name no "Pip \u00d7"
name no "\u041f\u0438\u043f"
name no "Pip_Pip"
name no "Pip|Pip"
name no "Pip\tPip"
name no "e\u0301"
traits ok "0101010001020716ff01083000ff000200010700ff00ff00ff00ff00ff"
traits ok "01010100010207ffff01083000ff000200010700ff00ff00ff00ff00ff"
traits ok "0101010001021216ff01083000ff000200010700ff00ff00ff00ff00ff"
traits ok "0101010001020716ff01085100ff000200010700ff00ff00ff00ff00ff"
traits ok "0101010001020716ff01083000ff003fffff0700ff00ff00ff00ff00ff"
traits no ""
traits no "0101010001020716ff01083000ff000200010700ff00ff00ff00ff00ff00"
traits no "0101010001020716ff01083000ff000200010700ff00ff00ff00ff00"
traits no "0101010001020716FF01083000FF000200010700FF00FF00FF00FF00FF"
traits no "0201010001020716ff01083000ff000200010700ff00ff00ff00ff00ff"
traits no "0101000001020716ff01083000ff000200010700ff00ff00ff00ff00ff"
traits no "0101020001020716ff01083000ff000200010700ff00ff00ff00ff00ff"
traits no "0101010001021316ff01083000ff000200010700ff00ff00ff00ff00ff"
traits no "0101010001020716ff01085200ff000200010700ff00ff00ff00ff00ff"
traits no "0101010001020716ff01083000ff004000000700ff00ff00ff00ff00ff"
traits no "x"
traits no "0101010001020716ff01083000ff000200010700ff00ff00ff00ff00f\u00e9"
`

func TestRowCasesAgree(t *testing.T) {
	for _, line := range strings.Split(strings.TrimSpace(rowCases), "\n") {
		f := strings.SplitN(line, " ", 3)
		s, err := strconv.Unquote(f[2])
		if err != nil {
			t.Error("unquoted: " + line)
			continue
		}
		got := plainName(s)
		if f[0] == "traits" { // a Common's
			_, err := figureOf(s, 0)
			got = err == nil
		}
		if got != (f[1] == "ok") {
			t.Error("not as the list says: " + line)
		}
	}
}
