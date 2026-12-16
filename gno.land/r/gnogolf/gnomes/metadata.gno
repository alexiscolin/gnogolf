package gnomes

import (
	"errors"

	"gno.land/p/gnogolf/jsonq"
	"gno.land/p/nt/grc721/v0"
)

// TokenMetadata returns a minted gnome as a wallet or a market reads it,
// computed from its row on every read: nothing is stored per token. Each key
// with two spellings is written in both: OpenSea's snake_case (trait_type,
// external_url), which markets and the site read, and Adena's camelCase
// (traitType, externalUrl: its GRC721MetadataModel parses the JSON as is).
// The link is set once the owner has set the site (SetSiteURL). An error
// when tid is not minted.
//
//	{"name":"…","description":"…","image":"data:image/svg+xml;base64,…",
//	 "external_url":"<site>g/1/","externalUrl":"<site>g/1/",
//	 "attributes":[{"trait_type":"Tier","traitType":"Tier","value":"common"},…]}
func TokenMetadata(tid string) (string, error) {
	if _, err := token.OwnerOf(grc721.TokenID(tid)); err != nil {
		return "", errors.New(errNoGnome)
	}
	g, ok := tokenAt(parseID(tid))
	if !ok {
		return "", errors.New(errNoGnome)
	}
	image, _ := TokenURI(tid)
	attrs := trait("Tier", tierName(g.tier)) + "," + trait("Series", g.series)
	if g.tier == earnedTier {
		attrs += "," + trait("Kind", earnedKinds[g.kind-1])
	}
	if testnet {
		attrs += "," + trait("Network", "testnet")
	}
	link := ""
	if siteURL != "" {
		page := tid // an earned gnome's page is its kind's: /g/<kind>/
		if g.tier == earnedTier {
			page = earnedKinds[g.kind-1]
		}
		url := `"` + siteURL + "g/" + page + `/"`
		link = `,"external_url":` + url + `,"externalUrl":` + url
	}
	return `{"name":` + jsonq.Quote(g.name) + `,"description":` + jsonq.Quote(describe(g)) + `,"image":"` + image + `"` +
		link + `,"attributes":[` + attrs + `]}`, nil
}

// trait is one attribute, its type under both spellings. Its words are the
// realm's own (a tier, a series slug, a kind): nothing to escape.
func trait(kind, value string) string {
	return `{"trait_type":"` + kind + `","traitType":"` + kind + `","value":"` + value + `"}`
}

// describe is a gnome's line: what it is, never what it is worth.
func describe(g gnome) string {
	if g.tier == earnedTier {
		return g.name + ", earned in play: " + earnedNeeds[g.kind-1] + ". Bound to its player, cosmetic only."
	}
	return g.name + " of the " + collectionName() + ": a " + tierName(g.tier) + " of the " + g.series +
		" series. A ball to play with, cosmetic only."
}
