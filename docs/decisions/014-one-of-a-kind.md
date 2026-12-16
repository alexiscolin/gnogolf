# Decision 014: Every gnome one of a kind, and a series read only for its own gnomes

## Status

Accepted, 2026-12-15; amended 2026-12-16 (the look keyed as drawn, names
ASCII and folded further, the bounds; see "Amended"). Built in
`gno.land/r/gnogolf/gnomes` (`catalogue.gno`: `series`, `keyOf`,
`addSeries`, `figureOf`, `foldName`; `svg.gno`: `layersOf`, `lookKey`;
`rows.gno` `plainName`; `gnomes.gno` `mintTo`; `read.gno` `Collection`;
`render.gno`). Amends decision 007 (its storage and
gas table) and 013 (a drop is still `AddSeries` then `OpenSale`). Nothing is
deployed, so the realm's layout changes in place.

## Context

Two findings of the pre-mainnet end-to-end run, both in what the realm
cannot change once deployed.

1. **The owner could copy the rarest gnomes.** `SetPrice legendary 1 GNOT`,
   an `AddSeries` reusing the genesis Legendaries' names and traits, and
   `OpenSale` sold a copy for 1 GNOT whose `TokenURI` was byte for byte the
   original's but for its Series attribute. Nothing on chain said a gnome is
   one of a kind; the shop's words ("each gnome is one of a kind") did.
2. **Every read and buy got dearer with each series.** A series kept its
   85 KB of rows inline, so each walk of the catalogue (`seriesAt` for any
   gnome, `Collection`, `seriesNamed`) loaded every series it passed, rows
   and all: about 2M gas a series (59,000 a read, 17 a byte, amino's
   decoding). `Collection` also counted each series' sold ids bit by bit
   (1,000 a series). Measured on a local v1.8.1 chain (the table below):
   `Collection` +12.4M a series, a buy of a gnome of the last series +3.4M a
   series, `Gnome` of the last series +2M a series. Rewriting the walks as
   index loops (`catalogue[i].first`) changes nothing: the element is loaded
   all the same (measured: see Measured).

## Decision

**A series is small; its rows and keys are objects apart.** `series` holds
its name, ids, a `sold` count, and two pointers, `rows` and `keys`, each a
`text` object of its own. A walk of the catalogue loads the small series
objects only; a gnome's rows are read for that gnome's series alone. The
count of sold ids is kept per series as it sells (`mintTo`): the series
object is rewritten, never its rows.

**A row's name and look are unique across the catalogue.** `AddSeries`
refuses a row whose name, or whose look, another gnome has: an earlier row
of the same series, any earlier series, or one of the nine earned gnomes.
The refusal names the row and the gnome it copies. Each series keeps its
rows' keys: 8 bytes a name and 8 a look (a kind byte and 7 bytes of
SHA-256), 16 KB a series of 1,000 rows, paid by the owner with the series.
A new series' keys go in a map; the earlier series' keys are walked once
each.

- **A name is plain ASCII, compared folded.** `plainName`: at most 24
  bytes of `a-z`, `A-Z`, `0-9`, space and `-` `'` `.`, one letter or digit
  at least (24 is the catalogue's own rule, `validate.ts`; the genesis's
  longest is 19). `foldName`: capitals lowered, spaces and `-` `'` `.`
  dropped, `I` `l` `1` one letter, `O` `0` another. "The Miller.", "the
  miller", "The MiIler" and "The Mi11er" are one name. No accent, no letter
  of another script (`İ`, Cyrillic `а`) can enter. The 720 genesis names and
  the nine earned ones stay apart under the fold (checked: 729 folds, 729
  distinct).
- **A look is what the portrait draws, from traits in their one form**
  (`figureOf`, then `lookKey`). A row's traits must be format 1's 29 bytes in lowercase hex
  (58 digits: `svg.gno` `lookBytes`), the row's tier in their tier byte (so
  never an earned gnome's 0), each code within its table (`art*N`), each
  colour within the palette or none (255), nothing worn past `artWearN`.
  Each of those the portrait would draw as some look in range: a byte past
  the 29th is ignored, a code past its table is the first, a colour past
  the palette is none, an earned tier is that earned gnome. The key is then
  the look as `drawGnome` draws it but its frame and name (`lookKey`): its
  layers (`layersOf`, the list `drawGnome` itself paints: trail, body or a
  material's own, the whites of the eyes on a dark body, pattern,
  material, hat, beard, each thing worn, piece, prop), the colour each slot
  those layers read is drawn in (`slotColour` over `palette`: a slot's own
  colour, else its default, an unset hat as its red, lava's lit eyes), and
  the ink line (`inkStyle`). Which slots a layer reads comes from art.gno
  itself, parsed at deploy by the drawing's own parser (`slotsOfLayers`:
  `layerShapes`, `splitShape`), never written by hand. So the series,
  tier, number, home, archetype and holing bytes, a colour no layer of the
  look shows (a brim colour on a hat with no brim), and a colour that draws
  as the slot's unset one, make no new look; and the same figure under two
  tiers is one look. The earned nine are keyed by their own looks
  (`artEarned`), so a Common drawn as the Gnome King is refused.

**The scarcity policy, as the chain holds it:** a gnome's name (folded) and
look (as above) are never sold twice. The genesis's counts per tier are fixed (504, 144,
65, 7). A later series may hold gnomes of any tier, Legendaries included,
designs of its own. Prices are the owner's (`SetPrice`, for sales not yet
opened); an opened sale never changes. gnoweb's collection page says so.

## Alternatives

- **Index loops** over the inline series: measured, no saving (above).
- **A bptree of every key**: a get and a set a key, each loading tree
  nodes at 59,000 a read; about as dear as the walk at 64 series, dearer
  below, and a deposit per node.
- **One sorted global key string, binary search**: flat cost, but a 1 MB
  string rewritten by every `AddSeries`, and a sort in the VM. More code
  for a saving that matters only past 40 series.
- **Scanning earlier rows instead of keys**: parsing 1,000 rows a series in
  the VM, about 1.4M gas a row: out of reach.
- **Folding a name's case** with `strings.ToLower`: 520M gas for 1,000
  names. `foldName` is one byte loop instead.
- **Keying the drawn SVG itself**: exact, but drawing a portrait costs tens
  of millions of gas: out of reach for 720 rows.
- **Refusing a row whose unread colours are not "none"** (stricter than
  canonicalising them in the key): 350 of the 720 genesis rows set a colour
  their look does not show, so the genesis would not load.
- **Reading the art's shapes for each row**: about 2M gas a row. The
  slots each layer reads are derived once, at deploy (0.53e9 gas, 1.1 KB),
  so a row costs a table walk (0.4M to 0.7M gas).
- **Full names and traits stored for the check**: 70 bytes a row against 16,
  with no collision to think of; refused for the deposit.

## Consequences

- What the chain enforces is exactly the above: no two gnomes share a
  folded name, nor a look as drawn (its layers, the colour each shows, its
  ink). What it does not: two different sets of layers that happen to paint
  the same picture (a thing worn wholly hidden behind another, say; none
  among single-byte changes of the genesis, see Amended), and two different
  palette colours lit alike (none in the palette: same test). The
  catalogue's own check (`npm run gnomes -- --check`,
  `web/lib/gnomes/validate.ts`) still refuses two looks fewer than three
  drawn fields apart across `data/gnomes.json`; `web/lib/gnomes/rows.ts`
  holds a series' rows to `plainName` and `figureOf`'s form before they are
  sent (`rowcases_test.gno`, read by both).
- The check's gas, on a local v1.8.1 chain with mainnet's parameters, the
  same rows before and after it (genesis rows renumbered, names
  "<name> <series> <row>", the things worn made each row's own): the
  genesis's `AddSeries` 1.0837e9 → 1.0645e9 (`parseRow` no longer checks
  the traits byte by byte: `figureOf` does, once, at `AddSeries`); a
  1,000-row series +13.6M (+0.5%) at every count, 2.5382e9 → 2.5518e9 at
  the 64th (asked with a tenth more, 2.81e9, under the 3e9 a block takes).
  The same bytes stored; the realm's deploy 239,356 → 240,646 bytes.
- Two different names share a key once in 2^56: among 64,000 rows a false
  refusal is about one chance in 10^7, and a renamed row answers it.
- Gas and deposit (below; decision 007's table carries the chain's
  figures): the genesis's `AddSeries` 1.39e9 gas from 1.34e9 in `gno
  test` (1.41e9 since the amendment), +14 KB (1.4 GNOT) of the owner's deposit; a 1,000-row series
  about 111 KB (11.1 GNOT) from 93 KB (before the amendment; now at most
  720 rows: about 86 KB, 8.6 GNOT), and its gas bounded as Amended says.
- The sold bitmap is sized by `AddSeries` (the owner pays its 125 bytes a
  series), not by the first buyer of a series, who paid up to 2 KB more.
- Reads and buys no longer grow with the series count: see the table.
  `ends` (the series' last ids) and `saleNames` (the sales' series) are
  small slices kept beside `catalogue` and `sales` so a lookup loads one
  object; both are written only by `AddSeries`, `OpenSale` and
  `CancelSale`.

## Measured

Gas used, in millions, before → after, on a local v1.8.1 chain with
mainnet's parameters: the mainnet set deployed by `scripts/e2e-gnomes.sh`
(SEED=1), the genesis, then series of 1,000 fresh rows, each on sale with no
player window; at each count, the buys in the newest series (b1 holds a
gnome already; a fresh wallet; a fresh wallet buying five Commons), the reads
as `maketx run` less an empty run. Before, at 30 series a 1,000-row
`AddSeries` paid 1.68e9 (it was not run further). Each series' rows were
the genesis's, renumbered, each name and traits made unique.

| call | 1 series | 3 series | 14 series | 30 series | 64 series |
|---|---|---|---|---|---|
| Buy 1, a later gnome | 27.9 → 28.5 | 37.0 → 31.9 | 75.0 → 34.1 | 129.6 → 34.0 | - → 36.3 |
| Buy 1, a wallet's first | 27.4 → 28.8 | 33.9 → 31.2 | 58.3 → 34.9 | 92.2 → 33.9 | - → 34.7 |
| Buy 5, a wallet's first | 56.3 → 57.5 | 66.2 → 62.1 | 89.8 → 65.6 | 128.6 → 70.0 | - → 69.1 |
| Gnome("1") | 13.2 → 13.6 | 13.3 → 13.7 | 13.4 → 13.8 | 13.5 → 14.0 | - → 14.3 |
| Gnome(first of last series) | 13.2 → 13.6 | 18.3 → 15.3 | 41.1 → 15.8 | 74.4 → 16.1 | - → 16.6 |
| TokenURI | 54.4 → 54.7 | 64.8 → 61.9 | 88.8 → 65.1 | 112.3 → 57.9 | - → 58.1 |
| Collection() | 8.9 → 2.3 | 32.6 → 3.4 | 169.3 → 9.8 | 369.3 → 19.8 | - → 43.0 |
| GnomesOf(b1, 0) | 20.0 → 20.3 | 31.4 → 29.9 | 60.1 → 39.8 | 99.0 → 50.7 | - → 60.6 |
| AddSeries 1,000 rows (gas, bytes) | - → - | 1549172092/91270 → 1685418564/109115 | 1627691936/93271 → 1876697171/111116 | 1684653466/93274 → 2096838639/111131 | - → 2564635971/111135 |
| bytes: later / first / five | 2502/5421/15371 → 2502/5433/15359 | 2735/5439/15429 → 2520/5433/15405 | 3873/5441/15403 → 2552/5501/15521 | 4586/5484/25230 → 2556/5460/25230 | -/-/- → 2628/5467/15513 |

Read as: everything flat with the series count but `Collection` (it lists
every series: 0.6M a series, 43M at 64) and `GnomesOf` (it reads the rows of
each series the holder holds gnomes in: b1 holds one more series at each
count). `Gnome("1")` keeps about 12K a series (the walk of the sales'
names). Index loops alone ("for i := range catalogue") were measured too:
the same as before to the 0.1M, so the cost was the series' loading, not
the copy.

The uniqueness check makes a 1,000-row `AddSeries` dearer as series add up,
about 14.5M a series (each earlier series' 2,000 keys): 1.69e9 at the 3rd,
2.10e9 at the 30th, 2.56e9 at the 64th, for rows with short names. That was
not the worst case: with 48-byte names a 1,000-row series paid 2.9986e9 at
the 39th and ran out of gas at the 40th (about 3 GNOT burnt). The bounds are
now 720 rows a series and 24-byte names: see Amended. The genesis (720 rows): 1.41e9 in `gno test` against
1.34e9 before.

## Amended (2026-12-16)

An adversarial check of the above found three holes, each reproduced on a
local v1.8.1 chain with mainnet's parameters before the fix.

1. **Twins in colours the portrait does not show.** An `AddSeries` of
   #104 The Miller's traits with the brim colour `ff`→`00` (his hat has no
   brim) was taken and sold; its `TokenURI` was #104's byte for byte but
   the title. Every genesis gnome had 246 to 574 such single-byte twins (3
   to 7 colour bytes his look does not read, 82 values each). The key is
   now the look as drawn (above). Brute force, off-chain, the realm's own
   `svg.gno`, `art.gno` and `figureOf` run as Go: every byte of the 720
   genesis rows' and the nine earned looks' traits set to each of its 256
   values, 5,390,955 variants; 2,232,927 pass `figureOf`; 790,706 of those
   have a key no gnome has, and **none** draws a figure any of the 729
   draws (the old key let 324,605 through); and none of the variants
   sharing a gnome's key draws anything else. `TestANewLookIsANewPicture`
   runs a slice of it in `gno test` (the earned nine and svg_test's
   samples, 11 values a byte).
2. **Look-alike names.** "The MiIler", "The Mi11er", "Thé Miller", "THE
   GNOME KİNG" and a lone space were taken. Names are now ASCII and folded
   as above.
3. **`AddSeries` out of gas.** The worst case is now measured, not
   estimated: 720 rows, each a Legendary with a 24-byte name, every thing
   worn and every colour set (the most layers and slots a row can make
   `lookKey` read), each new, at the 64th and last series: **2.2158e9**
   (2.4566e9 at the 2nd with 1,000 such rows and 32-byte names, +20M a
   series: out of reach at 64). With 720 rows: 1.5538e9 at the 2nd,
   1.7511e9 at the 20th, 1.9613e9 at the 40th, 2.2158e9 at the 64th; the
   65th refused. Under 2.7e9 by 18%. `maxSeries` stays 64.

The new key costs a row about 0.36M gas (0.7M for a row wearing all 22
things); `parseRow` reading its fields with three `IndexByte` in place of
`strings.Split` saves about 0.5M a row, on every read too. The genesis's
`AddSeries` on chain: 1.0645e9 → 1.0660e9 gas, 74,948 bytes both. The
deploy: `slotsOfLayers` at init, 0.53e9 gas more at the enable
(45.0M → 578.2M), 256,638 bytes stored from 240,646 (+1.6 GNOT of
deposit).

No sale opens before the treasury has been taken (`SetTreasury`, then
`AcceptTreasury` from it) and the site set (`SetSiteURL`): `openSale`
refuses until both, so no sale pays the deploying key.

