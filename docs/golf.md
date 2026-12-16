# `gno.land/r/gnogolf/golf/v2`

The game realm. It holds the holes, every player's round on each hole, the
records and the rankings. It routes shots to holes. It knows nothing about any
particular course: `golf` only understands a hole through
[`course.Simple`](course.md), decoded from its data.

Every hole is **data**: a GG1 string ([course.md](course.md#holes-as-data-gg1))
that `golf` stores and decodes afresh for every call, and plays with the
physics package. No hole runs code of its own. The course's own holes are data
the owner publishes into **slots** (`garden/7`), each publish a new **version**
(`garden/7/v1`, `garden/7/v2`, …). Anyone can publish data of their own the
same way (`PublishMine`), once the owner opens publishing (`SetPublishing`).

Only the versions the owner publishes into slots are **course holes**
(`"official":true`): they make up the cups and count in the course-wide
ranking. Everything else is a **community hole**: playable, recorded, with its
own records and board, but in no cup and out of the course ranking.

## Who can change what

The realm has one role, its **owner**: the account that deployed it (captured
once, when the realm is created). The web client sends its tips (Support) to
this address, as `Owner()` reads it, so a new owner receives the next ones. Every owner check is on the immediate caller
(`cur.Previous().Address()`), never on the transaction's signer, so a realm the
owner happens to call can't act in the owner's name.

The owner can:

- **Publish a new version into a slot** (`Publish`). The old version is
  archived: still playable, its records kept, but its bests leave the
  course-wide ranking, and the new version starts that hole's ranking from
  zero. A version identical to the current one is refused, but nothing checks
  that a new version is playable: a hole can be replaced, never taken down.
- **Add slots** (`Publish` into a slot that has none yet), in any world, with
  an order from 1 to 999.
- **Move the play link** (`SetPlayURL`): where every page sends a player for
  the 3D game.
- **Name a successor, once** (`SetSuccessor`): the realm the course has moved
  to. It only adds a banner to the pages and a field to `Holes`; it blocks
  nothing.
- **Say these rules are ready to take store over** (`Ready`), once store's
  owner has proposed them: they write three days later. It is how new rules
  take over, and how these take store back after other rules did
  ([development.md](development.md#new-rules-and-back)).
- **Take a community hole off the lists** (`Hide`), and put it back: a scam or
  abuse in its name or note. It stays playable, its page and data kept.
- **Open community publishing, and close it again** (`SetPublishing`). It is
  closed at deploy: the first 3D game has no hole builder, and publishing
  opens with the one that does, without a redeploy. Closed, nobody can add a
  hole or a version; every hole already published plays on, listed.
- **Copy v1's course holes and records** (`ImportHole`, `ImportRecord`; onyx
  only, see [Updating after the deploy](#updating-after-the-deploy)): a v1
  course hole into a slot that has none, and v1's records of it onto its
  boards and the standings, read from v1 in the same call. v1 has no
  near-copy rule, so a record sent again there and copied ranks here. The
  hub says so where the import is deployed.
- **Hand the role on** (`Transfer`, then `Accept` by the new owner) or **give it
  up for good** (`Renounce`). After `Renounce` there is no owner, nobody can
  become one, and the course is frozen.

So the owner shapes the course, and through it the ranking. A stolen owner key
could archive every slot, and what that does to the rankings can't be undone.
When a version is published decides its id, and the id seeds its weather.
Whoever holds the namespace can also deploy lookalike realms under it; they
aren't holes of this realm at all, but their URLs look like the course's.

The owner can't edit or delete a version, a round, a record, a best, a board
or a standing, can't touch a community hole, the weather, the physics or the
code. The records are kept in `store`, apart from these rules: store's own
owner may propose new rules (they take over three days after their code is
on chain) and pause every save for a bug (see [Updating after the
deploy](#updating-after-the-deploy)). Everyone else can play, reset
their own round, publish holes of their own while publishing is open, and
settle the ranking sooner (`Drain`). The hub page says the same, with the current owner's name
(see [Render](#renderpath-string-string)).

For how a client calls all this (the `vm/qeval` query, the double unwrap,
animating a path, the rules a client must follow), see
[CLIENT.md](../CLIENT.md). This page is the API reference.

## Ids

| Form | Example | What it is |
|---|---|---|
| version | `garden/7/v2` | one published version of a course hole |
| slot | `garden/7` | alias for the slot's current version |
| community version | `g1…/my-hole/v1` | one version of someone's own data hole |
| community alias | `g1…/my-hole` | alias for its current version |

**Reads take an id or an alias. Writes take the exact id only**, the one
`HoleState` or `Holes` gave: a round can't be replayed on a version it wasn't
played on. A write given an alias panics with
`golf: garden/7 is an alias: play its version by id, garden/7/v2`, and an
unknown hole with `golf: unknown hole: <id>`. Every JSON answer names the
version's exact id, never the alias.

The course was once 74 realms, `gno.land/r/gnogolf/hole1` and so on. They are
now only the source of the data: they don't call golf, and their paths are not
ids. `data/holes.txt` maps each slot to the realm its data was built from.

## Units and formats

- **Angle**: degrees, 0 = +X, 90 = +Y (down). `golf` turns it into radians. It
  goes through `math.Mod(angle, 360)` and is rounded to 4 decimals, so a
  negative angle stays negative. Both work the same in the physics.
- **Power**: rounded to 4 decimals, then it must be above 0 and at most 10.
  NaN, infinities and anything out of range panic.
- **Steps of 0.01**: the angle and the power, so rounded, must be whole
  hundredths, as the game sends them. A finer one (`12.345`) panics with
  `golf: a shot's angle and power go in steps of 0.01, as the game sends them`.
- **Shot list**: `"angle,power;angle,power;…"`, and each shot can have a third
  field, `"angle,power,tick"`. The tick is where the timed pieces were when the
  player let go: a whole number, clamped to `0..1023`, and a missing tick is 0.
  A string is used because `MsgCall` can't carry a slice. Empty entries are
  skipped, an empty list panics, and one commit takes at most 12 shots (fewer
  on a heavy hole, see [the work budget](#the-work-budget)).
- **A round** has at most 60 strokes, then it must be `Reset`.
- **A ball off the board**: a stroke whose ball comes to rest outside the
  hole's board (a leak in its walls) brings it back to where the stroke
  started, as a hazard does (water, the sea, a fall off a roof: back to
  where the stroke was played from). The stroke counts, with no penalty. Play,
  every simulation and the replayed last shot (whose path ends with that
  point) agree.
- **Mode**: `"assisted"` (or `""`) or `"pro"`. Anything else panics. Each mode
  has its own records, boards and ranking.
- **Numbers in JSON** are printed with three decimals. NaN and Inf are printed
  as `0`. A vector is `[x,y]`. `rest` is the exception: the exact ball, as the
  shortest decimals that read back as the same float64.
- **Text** from a hole author (names, notes) is cleaned once, when it's
  published: one line, no control, bidi, zero-width or blank-looking
  characters (U+00AD, U+115F, U+1160, U+3164, U+FFA0, U+2800, the variation
  selectors, the tag characters and the like), none of ``|[]<>`*_#\&~@$``
  (`$…$` is a formula on gnoweb). A
  name is at most 40 characters and falls back to `"Untitled hole"` when no
  letter or digit is left; a note is at most 140. Skins are cut down to
  `[a-z0-9 _-]`, at most 24 bytes. Every string in JSON is escaped.
- **Every JSON object** a read returns starts with `"version":1`. The rows
  inside a list don't.
- **Coins**: golf takes no payment. A write sent straight from an account
  with coins (`maketx call -send`) panics with
  `golf: golf takes no coins: send nothing with a call`, first, before any
  work, so none are kept where nothing could send them on. `store` refuses them the same way.

## Writes

### `Publish(cur realm, slot, hexData, note string) string`

Owner only. Puts a course hole's data into its slot as the slot's next version
and returns the new version's id (`"garden/7/v2"`).

- `hexData` is the hole as `course.Encode` wrote it, in hex, at most 32 KB of
  data (a hole at every limit of the format is about 41 KB, 21 KB with short
  skins and title and its walls in one style run).
- The data must decode within the format's limits, its stored wall lengths
  must be its walls' own (`course.DecodeChecked`: `Decode`, then `Exact`),
  and it must be exactly the bytes `course.Encode` would write for the hole
  it decodes to. So the same hole can't come back under another sha.
- The ball's radius must be 0.5, the ball every client draws
  (`golf: a hole's ball radius is 0.5`).
- The slot must be the data's own world and order (`"garden/7"` for world
  `garden`, order 7), so a mis-edited file can't replace the wrong hole. The
  order must be a whole number from 1 to 999, and the course holds at most
  9,999 slots (what the ranking's key has room for).
- Data identical to the current version's is refused: it would reset the
  hole's ranking for nothing.
- The name, par, world and order are frozen with the version. `note` is
  cleaned and shown on the version's data page and in `Versions`.
- The version it replaces is archived (see [Archived holes](#archived-holes)).

Emits `HolePublished` (`hole`, `slot`, `sha`, `by`, `official` `"true"`), then
`HoleRetired` (`hole`, `next`) if a version was replaced.

### `PublishMine(cur realm, slug, hexData, note string) string`

Anyone, while the owner has publishing open (`Publishing()`; closed, it panics
`golf: publishing community holes is not open yet`). Publishes a hole of one's
own as data and returns its id: `"<caller>/<slug>/v1"` the first time, then
`v2` and on. Only the same address can add versions to it. `slug` is 1 to 32
of `a-z`, `0-9` and `-`.

The data is held to what `Publish` holds it to, but its world and order are
its author's business. It's a community hole: playable, recorded and on its
own board, in no cup and out of the course ranking. A new version archives the
old one (which never counted anywhere). The publisher pays the storage deposit
for the bytes it adds, and nothing published can be deleted. Its name and note
carry no web address: `www.`, a dot between a letter or digit and two letters
(`claim.xyz`, `t.me`; not `e.g.`), or an IP address, look-alike dots read as
dots and letters in any case, is refused. It is strict on purpose: a dot
between letters is what a domain looks like, so `St.Andrews` is refused with
`claim.xyz`, and its author writes `St. Andrews`. A new version of a hidden
hole stays hidden. Emits `HolePublished` (`official` `"false"`).

### `Transfer(cur realm, to address)`, `Accept(cur realm)`, `Renounce(cur realm)`

The owner role, handed on in two steps.

- `Transfer` (owner only) offers the role to `to`, which must be a valid
  address. Offering it to the owner themselves cancels the offer. Emits
  `OwnershipOffered` (`owner`, `to`) or `OwnershipOfferCancelled` (`owner`).
- `Accept` takes the role, when the caller is the address offered it. Emits
  `OwnershipTransfer` (`from`, `to`).
- `Renounce` (owner only) gives the role up for good: no owner, no offer, and
  none possible. Emits `OwnershipRenounced` (`from`).

### `Hide(cur realm, slot string, hide bool)`

Owner only. Takes a community hole (`"<address>/<slug>"`, every version of
it) off the lists: the hub and `Holes`, so the 3D game's too. Its rounds, page
and data stay, `Community` still has it, and anyone can still play it by id,
but its pages (the hole's and its data page), `HoleState`, `Community` and
`Versions` show its name as `Hidden hole` and no note.

Hiding is a lists-and-pages measure, not an erasure. What stays readable:
the slug, in every id (`<address>/<slug>/vN`), in `Hidden` (which lists the
hidden holes by alias), in `Community`, the events and the data page's links;
the title as published, inside the GG1 data (`HoleData`'s hex, the hex on
the data page, and any client that decodes it); the name and note in the
rows store keeps (anyone can read store), and the publishing transaction
itself.
A hidden hole takes none of its author's 3 places on the lists (their next
newest shows instead), a new version of it stays hidden, and the lists never
read it: it leaves the index they walk, so hiding any number costs them
nothing. `hide` false puts it back, as its current version. A version's id
(`…/v2`) is refused with the hole to hide instead; a hole already as asked is
left alone, with no event. Emits `HoleHidden` (`slot`, `hidden`).

### `SetPublishing(cur realm, open bool)`

Owner only. Opens community publishing (`PublishMine`) or closes it again;
`Publishing()` reads it. It is closed at deploy, because the first 3D game
has no hole builder: it opens with the one that does, without a redeploy, and
can be closed again. Closing it stops new holes and new versions only: every
hole published stays playable, listed and on its boards. Setting it as it is
does nothing, with no event. Emits `PublishingSet` (`open`).

### `SetPlayURL(cur realm, url string)`

Owner only. Moves the link every page gives to the 3D game (at deploy,
`https://gnogolf.xyz/`). `url` is `https://` and up to 100 of `a-z`,
`A-Z`, `0-9` and `-._~/:%`, with no query or fragment of its own: a hole's
link adds `?cup=…&hole=…` or `?hole=<id>` to it. Emits `PlayURLSet` (`url`).

### `SetSuccessor(cur realm, pkgpath string)`

Owner only, once. Names the realm this course has moved to: a pkgpath under
`gno.land/r/`, up to 100 of `a-z`, `0-9` and `_-/.`, not golf itself. Once set
it never changes. It moves nothing and blocks nothing: the hub, cup, author
and hole pages show a "This course has moved" banner and `Holes` gives
`"successor"`, while every
play, record and publish here goes on as before. Emits `SuccessorSet`
(`successor`). `Successor()` reads it (`""` if none).

### `Ready(cur realm)`

Owner only, no coins. Tells store these rules are on chain: store's
`Ready`, called by golf itself, which store takes from the realm its owner
proposed alone (`Propose`), once a proposal. store's three days start then
(`DELAY`; `Proposed()` reads when they end), after which these rules' first
write takes over. With no proposal for golf, or a second time, store
refuses it. store emits `WriterReady` (`writer`, `at`).

### `Launch(cur realm, hole string, angle, power float64) string`

One shot, one transaction, with tick 0. It's how gnoweb plays, with no aim
preview, so a round started with `Launch` is always a **pro** round, and a
round started in assisted mode can't be continued with it. The first stroke
fixes the round's weather period to `Period()`. It answers with the version's
id and, for gnoweb, where the cup is:

```
Stroke 2 on garden/3/v1: the ball stopped 7.4 from the cup, which is at 12° from it. Your round: /r/gnogolf/golf/v2:garden/3/v1/g1…
Holed in 3 on garden/3/v1! Your best there: /r/gnogolf/golf/v2:garden/3/v1/g1…
```

### `PlayRound(cur realm, hole, shots string) string`

### `PlayRoundAt(cur realm, hole, shots string, period int64) string`

### `PlayRoundPro(cur realm, hole, shots string, period int64) string`

Commit several shots in one transaction by replaying them. The client sends
decisions, never outcomes. They **continue the caller's round under way**
from where it is, or start a new one from the tee if there is none. A holed
round is not kept (its best is), so the next commit after a finish starts
afresh with no `Reset`. To record what `SimulateRound` showed over a round
left under way, send `Reset` and `PlayRoundAt` in the same transaction (the
web client does this through Adena when the chain holds one; its gnokey paste,
plain `maketx call`s, one message each, always starts with a `Reset` call of
its own).

- `PlayRoundAt` plays in the weather of `period`, assisted. `PlayRoundPro` is
  `PlayRoundAt` in pro mode: the aim preview cut short, on the player's word.
  `PlayRound` is `PlayRoundAt` for a caller with no period to give (a form, a
  script): a round's first stroke takes the current period, a round under
  way its own. Prefer `PlayRoundAt`: a commit included after the weather
  turned is then played in the weather its shots were chosen in.
- On a round's first stroke, the period has to be the current one or the one
  before, or it panics. The mode is fixed there too.
- On a round that's already under way, the period and the mode have to be the
  round's own, or it panics.
- A round can be played on until the period after its own is over. After
  that, every stroke panics until the round is `Reset`.
- It stops at the shot that holes the ball. Returns `"holed in N strokes"` or
  `"K shots replayed, ball at X.X,Y.Y after N strokes"`: the transaction's
  result is how a client knows its round was holed, since a holed round is
  not kept (its best is, if it is one: `BestOf`, `Ghost`).
- A round is stored from its first commit that does not hole it, and removed
  when it is holed.

### `Reset(cur realm, hole string)`

Abandons the caller's round under way on that hole (and frees its storage).
The next stroke starts a new one from the tee. Their bests are kept. A holed
round is not kept, so it needs none. Emits `RoundReset` (`hole`, `player`)
when there was a round to drop, nothing otherwise.

### `Claim(cur realm) int`

For a player who took a gno.land name after saving rounds. Those rounds are
kept but on no board, because only named players rank; without this they'd
only count from the player's next finish. `Claim` puts them on the boards now:
the caller's bests on the course's current holes, in both modes, and their
course standing. It returns how many of the caller's bests it found there,
those already on a board included (a record sent again stays off), and panics
if the caller has no name yet. Calling it twice changes nothing, and answers
the same. The game sends it in
the same transaction as the name's `Register`, and offers a "Rank them" button
to anyone who took their name elsewhere. It looks the player up in each
course hole's bests in both modes, then seats each best it finds, so its gas
grows with those bests and with how full the boards are: on a local chain
with the 90 holes published and boards of 50 to 1,000 players, 111M for 1
best, 176M for 10, 691M for 115. The game sizes it by simulating the
transaction first. Its storage grows with what it
seats: 504 bytes a best, and about 620 once for each mode it ranks the player
in, so about `620 + 504 × n` a mode with `n` bests (none for none).
`Rank(mode, player)`'s `holes` gives a client `n` beforehand; it can be more
than Claim seats while an archived hole is draining, never less. A best on a
community or archived
hole is not Claim's: a finish there once named puts it on that hole's board.

### `ClaimHoles(cur realm, holes string) int`

`Claim` without its walk of the course: about 80M of its gas on a chain,
whatever the player holds (180 reads of the shared bests, 22M in `gno
test`), the rest being the bests it seats. `holes` lists the current course
holes where the caller holds a best (exact ids, space-separated, ascending,
once each); it seats those as `Claim` would and returns the same count. The
list is checked against the caller's standing: `Rank`'s `holes` per mode,
less the archived holes the drain has not taken out yet, must all be in it,
or it panics ("the list misses course holes…"), as it does for a list out of
order, a hole twice, one that is no current course hole, or a caller with no
name. A short list cannot pass, and a `Claim` after it changes nothing.
Measured in `gno test`: 0.56M for no best, 5.3M for 1, 43M for 10, 128M for
30, against `Claim`'s 22M, 26M, 63M, 142M. The game still sends `Claim`
(docs/backlog-mainnet.md).

### `Drain(cur realm, n int) int`

Anyone. Takes up to `n` players (clamped to 1..400) of archived course holes
out of the course standings, oldest archived hole first, and returns how many
archived holes still have players in them. A standing it empties stays, at 0
holes, and its ranking key is kept aside, out of the ranking, so the storage
it would free (the player's deposit) is not refunded to the caller. See [Archived holes](#archived-holes).

### Events

The names are exported constants (`golf.EventHolePublished` and so on). A
hole is always `hole`, a player `player`.

| Event | Keys |
|---|---|
| `HolePublished` | `hole`, `slot`, `sha`, `by`, `official` (`"true"` for `Publish`, `"false"` for `PublishMine`) |
| `HoleRetired` | `hole`, `next` |
| `Shot` | `hole`, `player`, `strokes`, `mode`, `shot` (the stroke as recorded, `"angle,power,tick"`) |
| `Holed` | `hole`, `player`, `strokes`, `mode`, `shots` (the whole round, as `Round` gives it) |
| `CopyNotRanked` | `hole`, `player`, `mode`: a record sent again, kept, not ranked (see [Records and rankings](#records-and-rankings)) |
| `RoundReset` | `hole`, `player` |
| `OwnershipOffered` | `owner`, `to` |
| `OwnershipOfferCancelled` | `owner` |
| `OwnershipTransfer` | `from`, `to` |
| `OwnershipRenounced` | `from` |
| `PlayURLSet` | `url` |
| `SuccessorSet` | `successor` |
| `HoleHidden` | `slot`, `hidden` (`"true"`/`"false"`) |
| `PublishingSet` | `open` (`"true"`/`"false"`) |
| `Imported` | `hole`, `player`, `mode`, `strokes`: a v1 record copied in (onyx only) |
| `NotImported` | `hole`, `player`, `mode`, `shot`: a v1 record left on v1, `shot` finer than 0.01 (onyx only) |

`Shot` is the stroke that did not hole, `Holed` the one that did: together
they are every stroke, which is all that outlives a `Reset`.

## Archived holes

A version stops being current when a newer one takes its alias. It stays
playable, keeps its rounds, records, board and wear, and says `"next"`: the
version that took its place.

On the course, an archived version's bests also leave the course-wide
standings. That's done in batches, because it costs one standing update per
player who finished the hole: the `Publish` that replaces it takes the first
150, every finish on a course hole takes 4 more (a community hole's finish
takes none), and anyone can take up to 400 with `Drain`. Until the last one is
out, a player not yet reached still counts the old version, and a better
finish there still moves their standing. Taking a player out takes their best
there and the version's own par off their standing. A first finish on a version after it
was archived never counts. A standing the drain empties is kept at 0 holes,
out of the ranking; the owner's playbook is to `Drain(400)` after a
republish until it returns 0.

Each player taken out costs a standing read and write and a ranking key:
about 0.43M gas of compute and 2 to 4M on chain. So a `Publish` stays under
about 0.8e9 however many played the version it archives, and a course finish
pays 8 to 16M more while a drain is under way.

## Reads

These are all free as `vm/qeval` queries and return JSON strings (except
`Current`, `HoleData`, `BestOf`, `Owner`, `Pending`, `Successor`,
`Publishing` and `Period`, which return plain values).

### Holes and versions

#### `Holes() string`

The holes, for a client building a menu, at most 120 in all: the course's
current holes in course order (world by world, then by order), then at most
20 of its archived versions (leaving at least 20 places for the rest), then
everyone's current community versions, newest first: each address's 3
newest at most, so however many one address publishes, it fills 3 rows and
pushes nobody else further down. A hidden hole (`Hide`) is not listed and
takes none of those 3 places. The rest are in `Community`, and every version
of a slot is on its data page. It decodes nothing, and its cost does not grow
with what anyone publishes or the owner hides.

```json
{"version":1,"play":"https://gnogolf.xyz/","successor":"","holes":[
  {"id":"garden/1/v1","name":"The Shelf","official":true,"plays":12,"best":3,"proBest":4,
   "par":3,"world":"garden","order":1.000,"next":"","slot":"garden/1"}, …]}
```

`play` is the 3D game's link (`SetPlayURL`), `successor` the realm the course
moved to, `""` if none (`SetSuccessor`). In a row, `best` and `proBest` are
the fewest strokes anyone has holed it in, assisted and pro, or 0 if nobody
has. `next` is the version that replaced it, `""` while it's current. `slot`
is its alias. The world order is `garden`, `island`, `town`, `mountain`,
`mines`, then any other world.

#### `Community(after string, limit int) string`

A page of every community hole, every version of each, by id: all that
`Holes` leaves out. Paged like `Records`.

```json
{"version":1,"rows":[<a Holes row>, …],"next":"g1…/my-hole/v2"}
```

#### `Hidden(after string, limit int) string`

The community holes the owner hid (`Hide`), by alias, paged like `Records`.

```json
{"version":1,"rows":["g1…/my-hole", …],"next":""}
```

#### `DayCandidates(after string, limit int) string`

The community holes a hole of the day is picked from: each alias's current
version, in alias order after the alias `after` (`""` from the first), as
`Holes` lists it, with `born`, the block height its alias's first version
was published at, however many came after (`0` when its first came from
v1: long before). A hidden hole is not in
it. A page walks `limit` aliases at most (1 to 100), a hidden one among
them, so it may hold fewer rows; `next` is the alias to go on from, `""` at
the end. The game reads it from the UTC day's point round to it and takes
the first hole published before the day began that the Builder's rules
pass: whatever is published, versioned or hidden that day, the others keep
their order.

```json
{"version":1,"rows":[<a Holes row, with "born":1204>, …],"next":"g1…/my-hole"}
```

#### `Current(alias string) string`

The id of the version an alias (`"garden/7"`, `"g1…/my-hole"`) plays now, or
`""` if the alias has none.

#### `Versions(alias string) string`

Every version of an alias, oldest first (the newest 100 if there are more). An
alias with no version gives `"slot":""` and an empty list: the answer never
echoes the argument.

```json
{"version":1,"slot":"garden/7","versions":[
  {"id":"garden/7/v1","v":1,"height":1204,"by":"g1…","sha":"9f2c…","note":"","next":"garden/7/v2"},
  {"id":"garden/7/v2","v":2,"height":5310,"by":"g1…","sha":"41ab…","note":"closed a shortcut","next":""}]}
```

`height` is the block it was published at, `by` its publisher, `sha` the
sha256 of its data in hex.

#### `HoleData(hole string) string`

A version's GG1, in hex, as it was published (an alias gives its current
version's): what a successor realm or an auditor reads back.

### Drawing a hole

#### `HoleState(hole string) string`

Everything needed to draw the hole and aim: its geometry, weather and wear.

```json
{"version":1,"hole":"garden/3/v1","name":"Down the Tunnel","official":true,
 "slot":"garden/3","v":1,
 "board":{"w":50,"h":15},"par":3,"world":"garden","order":3.000,
 "timed":false,
 "period":5920000,
 "weather":{"period":5920000,"kind":"wind","wind":[0.1,-0.04],"zones":[…]},
 "start":[5,6],"cup":[44,6],"cupR":1.2,"ballR":0.5,
 "work":{"walls":48,"pieces":61,"setup":0},
 "walls":[{"a":[0,0],"b":[32,0],"skin":""},
          {"a":[…],"b":[…],"skin":"plank","every":8,"on":4,"phase":0}],
 "posts":[{"c":[12,6.3],"r":0.7,"skin":"stump"}],
 "zones":[{"kind":"surface","min":[…],"max":[…],"vec":[0,0],"scale":0.55,"round":false,"skin":"sand"},
          {"kind":"slope","min":[…],"max":[…],"vec":[0.2,0],"scale":0,"round":false,"air":true,"skin":"cannon"},
          {"kind":"hazard","min":[0,0],"max":[50,18],"vec":[5,6],"scale":0,"round":false,
           "poly":[[…],…],"outside":true,"skin":"sea"}],
 "wear":{"w":16,"h":8,"cells":[0,0,1,…]}}
```

(The values are illustrative, not from one real hole.)

- `hole` is always the version's id, the one to write with, with its `slot`
  and `v` (its number), and an archived one `next`.
- `timed`: the hole changes from stroke to stroke. Read `Extras` for each
  stroke.
- `cupR` and `ballR` are the cup's and the ball's radii: 1.2 and 0.5 on the
  course (the cup 1.1 on `mines/13` to `mines/17`, 1.0 on `mines/18`),
  anything the format allows on a community hole.
- `work` (`{"walls":…,"pieces":…,"setup":…}`) is what a
  commit counts on the hole before the weather: its walls and pieces, every
  pulse's as if always there, and each shot's share of setting the pulses up.
  The web client splits a round's save into commits and sets their gas by it
  (see [The work budget](#the-work-budget)).
- `walls[].every/on/phase` only appear on timed walls, and
  `zones[].every/on/phase` only on timed zones. `zones[].poly` and `outside`
  only appear on polygon zones.
- `zones[].air` and `zones[].capped` only appear when true: the zone is moving
  air (a cannon's gust), and capped air never speeds the ball up. Draw moving
  air as air, whatever its skin.
- `zones[].kind` is `surface`, `slope`, `tunnel`, `hazard` or `loop`. For what
  `vec` and `scale` mean for each kind, see [physics.md](physics.md#zone).
- `weather` is the forecast for the current period. See `Weather`. Its zones
  never carry `air` or `capped`: the wind is always both.
- A player's round under way is `Round`'s.

#### `Extras(hole string, stroke int) string`

What a timed hole adds at stroke N of a round (0 = first shot):

```json
{"version":1,"walls":[…],"posts":[…],"zones":[…]}
```

All three lists are empty for a hole with no pulses, and for
`stroke < 0`.

#### `Weather(hole string, period int64) string`

The hole's weather in a period, as the zones a client draws and the chain
plays under, and `gas`: what a commit on the hole spends in that weather
before its first shot (decoding the hole, drawing its forecast and keeping
its rows in store, see [The work budget](#the-work-budget)), counted against
the commit's budget: 40.7M on `garden/2` in the clear, 184M on `garden/1` in
the rain, whose puddles take the most tries. A period still to come panics.

```json
{"version":1,"gas":184140000,"period":5920000,"kind":"storm","wind":[0.09,0.05],
 "zones":[{"kind":"surface",…,"skin":"storm"},{"kind":"surface",…,"skin":"rain"},
          {"kind":"slope",…,"every":6,"on":3,"phase":0,"skin":"wind"}, …]}
```

`kind` is `""` when it's clear, and `wind` is `[0,0]` unless the kind is wind
or storm.

#### `Period() int64` and `PeriodSeconds`

`PeriodSeconds = 5 * 60`. `Period()` is the block time in Unix seconds divided
by it. The weather is `course.ForecastFor(id, world, h, period)` (see
[course.md](course.md#weather)), seeded by the version's id: the same for
everyone, different from hole to hole and version to version, and nobody
chooses it.

### Rounds and previews

#### `Round(hole string, player address) string`

One player's round under way with its last stroke's path, or `null` if they
have none: never started, holed (the best is kept: `Ghost`) or `Reset`. It costs one stroke of gas, whatever the size of the hole's
history.

```json
{"version":1,"player":"g1…","ball":[26,0.04],"rest":[26,0.0412345],
 "strokes":2,"period":5920000,"mode":"assisted",
 "shots":"12.0000,6.5000,0;350.0000,3.0000,4",
 "path":[[3,13],…],"air":"000110…0","cause":"--bbw…-"}
```

`ball` is where it lies, rounded; `rest` is the same ball exactly, which
`SimulateFrom` and `SimulateCommit` take. `shots` is the round as played,
which is enough to replay it. `path`, `air` and `cause` are the last stroke,
replayed from where it started. `air` has one `0`/`1` per
path point (the ball is off the ground), and `cause` one letter per point for
what most acted on the ball: `b` a bounce, `s` a hill, `w` wind or a gust, `i`
a slippery surface, `-` nothing but friction.

#### `SimulateFrom(hole string, ballX, ballY float64, shot string, stroke int, period int64) string`

One shot from an exact ball, with every input given: `shot` is
`"angle,power,tick"`, `stroke` the stroke number it would be (0 to 59; timed
and pulse holes change with it), `period` the weather (not one still to come).
The ball must be on the board. Changes nothing.

```json
{"version":1,"holed":false,"bounces":1,"path":[[3,8],[9,8],…,[4.301,8]],
 "air":"000…0","cause":"--b…-","work":15520,"rest":[4.3012…,8]}
```

`work` is the shot's `Shot.Work` (see [The work budget](#the-work-budget)).
It's exactly what `PlayRoundAt` would play for that stroke, for one shot's
gas. Unlike the other previews it takes an old period too, to replay a stroke
of an old round.

#### `SimulateRound(hole, shots string) string`

#### `SimulateRoundAt(hole, shots string, period int64) string`

Replay a shot list **from the tee**, read-only (stroke numbers, ticks and the
period's weather included), and return the last shot. They stop at the first
holed shot. `SimulateRound` uses `Period()`; `SimulateRoundAt` takes the
current period or the one before, as a round's first stroke does. They refuse
the lists `PlayRoundAt` would refuse (too many shots, too much work).

```json
{"version":1,"holed":false,"strokes":2,"bounces":0,"period":5920000,
 "path":[…],"air":"00…0","cause":"-…-","work":15520,"rest":[…]}
```

#### `SimulateRoundIn(hole, shots string, period int64) string`

The same replay in the weather of **any period gone by**, however old. It's
there to check a recorded round the way the chain played it: the bot check
nudges a record's shots and replays them here. Only weather still to come is
refused. It gives nothing away: the forecast is a public function, and
`SimulateFrom` already took any past period.

#### `SimulateCommit(hole string, ballX, ballY float64, stroke int, shots string, period int64) string`

One commit of a round under way, read-only: the shots the next `PlayRoundAt`
or `PlayRoundPro` would take, from the exact ball (`rest`) at stroke number
`stroke`, in the weather of `period`. It refuses what that commit would refuse
(too much work, past 60 strokes, a weather over: at stroke 0 the current
period or the one before, later a period not two behind), so a client can
check every commit of a long round before it signs any. Its JSON is `SimulateRound`'s, and `strokes` is the
round's count after the commit.

Use `SimulateCommit` or `SimulateFrom` after the first stroke, from the `rest`
the previous answer gave. Positions in paths are rounded to three decimals, and
after a bounce or two a rounding error is a different ball.

### Records and rankings

Only players with a gno.land name (`r/sys/users`) enter the boards and the
course ranking: an address is free, a name is not, so a script can't fill the
boards with a thousand accounts. Every finish is still kept, named or not. A
player who takes a name later ranks at their next finish, or at once with
[`Claim`](#claimcur-realm-int). `Bests`, `Standings`, `Records`, `Players` and
`Ghost` read anyone. A hole's own record (`best`, shown on the hub and its pages) is a
named player's too: its board's top, set by a finish or a `Claim`.

A tie goes to whoever got there first (in the same block, to the address). A
best's shots are public (`Ghost`), so one sent again is not ranked: a round
of three shots or more, one of them not keyed (a whole degree or a power on
0.5 is keyed), shot for shot within 0.05° and 0.02 of power of another
player's record among the first ten of either of the hole's boards, is kept
as the player's best and ghost, on no board and in no standing
(`CopyNotRanked`). It never replaces a best of their own, and a round of
their own replaces it, better or not. A round of one or two shots is never
taken for a copy: two players can send the same rounded shot honestly, so an
ace or a two copied from a ghost ranks (docs/backlog-mainnet.md).

The course ranking adds up each player's best on each **current course hole**:
most holes first, then the best **score against par** (each hole's strokes
less its par, added up), then the first there, then the address. One board
with the difficulty built in: a hole at par counts
the same on a par 2 as on a par 5, and a Crystal Mines hole counts like any
other, weighted by its par. It's kept in order as rounds finish, so reading it
doesn't get slower as more people play.

**The first there**, exactly: level on holes and score, the player whose
standing last moved earlier ranks first. A standing moves at a finish that
adds a hole or lowers its score (its height, the block, is kept: `Players`'
`height`); a worse or equal round does not move it, and neither does an
archived hole taken out of it (the drain), which is no finish of theirs. So
of two players level at -3 over 12 holes, the one who reached their -3 (or
their twelfth hole) in an earlier block ranks first, whatever their strokes,
and in the same block the lower address does.

A standing keeps its holes, its strokes and its `par` (those holes' pars,
added up): `strokes - par` is its score against par ("E" in the game,
"even" on gnoweb, at 0). Its ranking
key is `99999 - holes` in five digits, the score plus 1,000,000 in seven
(a hole's score is -18 to +59: 1 to 60 strokes, par 1 to 19; the seven
digits hold 55,555 holes), the height and the address. The course holds at
most 9,999 slots, but the holes get a digit more: while a republished hole
drains, a standing can count its old version's best and its new one's both,
so for a moment more holes than the course has slots. A hole's own board
still ranks by strokes: its par is the same for everyone on it. `ranking_test.gno` holds every read of the standings to a
reference model of this rule over random runs (finishes better, worse and
level in both modes at 1 to 60 strokes on par 1 to 19, late names and
`Claim`, community finishes, holes archived at another par), and the key to
the rule at its extremes.

#### `Leaderboard(mode string) string`

A mode's course-wide top ten.

```json
{"version":1,"mode":"assisted","holes":90,"rows":[{"player":"g1…","name":"birdie","holes":18,"strokes":61,"par":57}, …]}
```

`holes` at the top is the number of slots in the course. Each row has its
player's name; a name deleted since is skipped.

#### `Rank(mode string, player address) string`

A player's place in a mode's course ranking.

```json
{"version":1,"mode":"pro","player":"g1…","rank":7,"of":213,"holes":18,"strokes":64,"par":57}
```

`rank` 1 is the top, out of `of` ranked players. It's 0 for a player the
ranking doesn't hold (unnamed, or no current course hole finished); `holes`,
`strokes` and `par` are still their standing. A ranked name deleted since keeps its
place until its next change, so a rank can be that many too low.

#### `CourseLeaderboard(mode string, offset, limit int) string`

The whole course ranking, a page at a time, the way `HoleLeaderboard` pages a
hole: from rank `offset+1`, at most `limit` rows (1..100).

```json
{"version":1,"mode":"pro","holes":90,"players":213,"offset":0,
 "rows":[{"player":"g1…","name":"birdie","holes":18,"strokes":61,"par":57}, …],"next":20}
```

`players` is how many the ranking holds, `next` the offset of the next page (0
at the end). A page reads its own rows only, however long the ranking.

#### `HoleRank(hole, mode string, player address) string`

A player's place on one hole's board.

```json
{"version":1,"hole":"garden/3/v1","mode":"pro","player":"g1…","rank":4,"of":57,"strokes":2}
```

`rank` 0 means the board doesn't hold them: no name, no finish there, or a
record sent again.

#### `HoleLeaderboard(hole, mode string, offset, limit int) string`

A page of one hole's board: each named player's best there, with their name,
fewest strokes first, then the first to make them, from rank `offset+1` (clamped to 0..players), at most `limit` rows
(clamped to 1..100).

```json
{"version":1,"hole":"garden/3/v1","mode":"assisted","par":3,"players":57,"finished":80,
 "offset":0,"rows":[{"player":"g1…","name":"birdie","strokes":2}, …],"next":10}
```

`players` is how many named players the board holds, `finished` how many
players finished the hole, named or not. `next` is the offset of the next page,
0 once there is none. A name deleted since is skipped, so a page can hold
fewer rows than it covers.

#### `Bests(hole, mode, players string) string`

The best finished round on one hole of each of the given players
(comma-separated addresses, named or not; at most 50, repeats and junk
skipped): a board of friends, where no stranger can push anyone off.

```json
{"version":1,"hole":"garden/3/v1","mode":"assisted","par":3,"rows":[{"player":"g1…","strokes":3}, …]}
```

#### `Standings(mode, players string) string`

Each given player's course-wide standing, with the same list rules as
`Bests`.

```json
{"version":1,"mode":"assisted","holes":90,"rows":[{"player":"g1…","holes":12,"strokes":40,"par":38}, …]}
```

#### `BestOf(hole, mode string, player address) int`

The same as a plain value: a player's best on a hole (0 if none). Their
holes, strokes and pars over the current course are `Rank`'s, `Standings`'
and `Players'`.

#### `Ghost(hole, mode string, player address) string`

A player's best on a hole in a mode with the round that made it, named or
not, or `null`: what a duel races ([decision 004](decisions/004-duels.md)). A best
keeps its period and shots from the save that set it; a worse round or a tie
leaves them. It replays in its own weather however old: its first stroke with
`SimulateRoundIn`, each later one with `SimulateFrom` from the `rest` before.
`height` is the block of the save that set it, which ranks it before a later
tie.

```json
{"version":1,"hole":"garden/3/v1","mode":"pro","player":"g1…","height":81234,"strokes":2,"period":5912345,"shots":"12.5000,6.2000,0;0.0000,1.0000,0"}
```

#### `Records(hole, mode, after string, limit int) string`

A page of every player's best on a hole, named or not, with the `height`
that ranks it before a later tie: a board can be rebuilt in its order.

```json
{"version":1,"hole":"garden/3/v1","mode":"assisted","rows":[{"player":"g1…","strokes":3,"height":81234}, …],"next":"g1…"}
```

`Records`, `Players` and `Community` walk everything by key, so
anyone (an indexer, a successor realm carrying the records over) can read all
of it a page at a time: `after` is the last key of the page before (`""` for
the first), `limit` is clamped to 1..100, and `next` is the `after` of the next
page (`""` once there is none).

#### `Players(mode, after string, limit int) string`

A page of every course standing in a mode, named or not: its holes, strokes
and par (all its ranking key reads) and the `height` of the finish that last
improved it (the tie-break).

```json
{"version":1,"mode":"assisted","rows":[{"player":"g1…","holes":12,"strokes":40,"par":38,"height":81234}, …],"next":""}
```

### The owner

#### `Owner() address` and `Pending() address`

The owner, `""` once renounced, and the address a `Transfer` offered the role
to, `""` if none.

#### `Publishing() bool`

Whether `PublishMine` is open (`SetPublishing`).

## `Render(path string) string`

The gnoweb page, a second client that plays the same physics. `<hole>` is a
version's id or an alias.

| path | page |
|---|---|
| `""` | the hub: how to play, a few records to beat today, the cups in a table, a column each (its name to its page, its holes and par, its most played hole), the community holes (with their authors), at most 20 archived course holes, both leaderboards (by name, one under the other), fair play, and who can change what (folded) |
| `<world>` | a cup: its holes by number (par, best by name, plays); a word that is no cup is "No such hole" |
| `<address>` | the community holes that address published, as their current versions (a hidden one left out) |
| `<hole>` | the hole as a text board, its weather (a wind's heading in degrees), a `Launch` form, a `Reset` form, a link to `Claim` (on the course's current holes, the only ones it seats), and its best rounds per mode, each with a `race` link: the 3D game against that best's ghost (its dare link, `&by=`) |
| `<hole>/<address>` | the same, drawn for that player's next stroke (on timed holes) and with their ball marked: their round under way (one the `Launch` form would refuse, its weather over, at the stroke limit or assisted, says what to do) and their best in each mode, each linking its ghost |
| `<hole>/data` | a version's provenance, every version of its alias, and its data in hex |

On gnoweb that's `/r/gnogolf/golf/v2`, `/r/gnogolf/golf/v2:garden`,
`/r/gnogolf/golf/v2:g1…`, `/r/gnogolf/golf/v2:garden/3`,
`/r/gnogolf/golf/v2:garden/3/v1/g1…` and `/r/gnogolf/golf/v2:garden/3/v1/data`:
every segment of gnoweb's breadcrumb leads somewhere. A query string
(`?ref=…`) is ignored. A course hole's page names its cup; a community hole's
page names its author, never a cup, whatever world its data says. A board
whose drawing would cost more than about 0.6e9 gas says "too detailed to draw
here" and links the 3D game instead (none of the course's comes near: the
heaviest is a seventh of that; the worst the format allows would be about five
times it, and a query may use 3e9). The estimate (`boardWork`) weighs, in
thousands of gas measured on 96×96 boards (the largest GG1 allows), 32 a board
cell (the wear, the flood fill, the blanking); per row of a zone's box, 5 a
cell and 16 a polygon edge; 10 a step along a wall; 20 a cell of a post's box.
The hub, a cup's, an author's and a hole's pages open with a banner when
these rules stop saving or the course has moved: "Saves are paused" while
store's saves are paused, "New rules play this course" once store takes
another realm's writes, "This course has moved" once a successor is set.

Every link golf prints follows its own path, so the same code serves under any
namespace.

## The work budget

A commit's gas is mostly the physics, and a heavy hole can't replay 12 full
shots in one transaction. The physics counts what a stroke does as it goes,
`Shot.Work`: its substeps, moves, the walls and posts each move is swept
against and tested and every square root those tests take, every zone any
check looks at and every polygon edge it tests, in units of about a thousand
gas (see physics.md, MaxWork); and it ends a stroke once that reaches
`physics.MaxWork` (1e6), or the lower cap golf gives it. A commit's estimate
of its work is, per shot, the larger of `10M + 150K × walls + points × (1.2M +
15K × pieces)` (by its path) and `10M + 150K × walls + 1000 × Shot.Work` (by
its work; walls: the hole's and its pulses'), plus `700K × pulse walls + 200K
× pulse posts`: a pulse's pieces are set up afresh for each shot, outside its
`Shot.Work` (806K a wall and 175K a post measured). The weights are measured so
that a unit costs at most about 0.87K gas; a course shot runs at 0.6K to
0.83K a unit. The path estimate (a fixed part, a set-up per wall, then per
path point, one per substep with the roll-on, a cost of its own and a test
per piece, each polygon edge a piece) was fitted on the 592 full-power shots
of the 74 holes the course had then and raised by a fifth. A client can work
it out from the path alone: `web/lib/adena.ts` mirrors the model, and
`scripts/selfcheck.ts` checks its constants and formulas against `golf.gno`.

It is an estimate, not a gas meter (gno has none). If the physics gets
cheaper, the constants only err on the safe side; refit them if it gets
dearer.

What a commit spends before its first shot is counted in too: decoding the
hole (at most `6M + 4K ×` its data's bytes; 3.4K to 3.9K a byte measured)
and drawing its forecast (`Forecast.Work` units, counted as it is drawn: the
rain's puddle tries test every post, zone, polygon edge and wall, up to 0.14e9
on the course as drawn; at its dearest, every try failing after testing
everything, `course.WorstForecastWork`: 0.04e9 to 0.30e9 on the course, and
bounded at publish on any hole, below), and 25M for keeping its rows in
store (`storeGas`: reading the hole and the round across the realm, and the
writes in one batch). `Weather` gives this part as `gas`, and every
`Simulate*` answer its shot's `work`, so a client adds up a commit as the
chain does.

A hole's heaviest shot is bounded: `shotBound = 10M + 150K × walls + 1000 ×
(MaxWork + MaxWorkStep)`, and its pulses' set-up, 1.24e9 to 1.26e9 for the
course holes. A hole whose bound passes 1.3e9 (`maxShotGas`) is refused when
it is published. So is a hole whose dearest weather would leave a commit's
first shot less than `minShotWork` (four fifths of `MaxWork`): decoding, the
forecast at its dearest, `storeGas` and a shot's fixed part, its walls, its
pulses' set-up and `MaxWorkStep + minShotWork` must fit the 1.4e9 budget
(`worstGas`; `golf: in its dearest weather, a commit on this hole would
leave too little room for a shot`). On a published hole every shot of less
than `minShotWork` then plays out in its worst weather (as a commit's first,
if need be), and an author whose board is too heavy is told at publish, not
by a hole that misbehaves in the rain. A shot past it may be cut short, and
none is known: on the course that room is 839K (mountain/7, 39K over the
floor) to 1,115K units (town/11); the heaviest course shot does 441,737 on
the 42,624 grid shots of the 74 holes the course had then (mountain/16, full
power, in a storm) and the heaviest found 0.74 of `MaxWork` in the
adversarial search below.
It also bounds a page: one forecast (two for a round begun in the period
before, whose last shot the board draws in its own), at most
`maxBoardWork` of board and one shot, far under a query's 3e9 (the
worst pages golf takes cost 0.54e9, `z_worst_render_filetest`). Before the
first shot of a commit the bound must fit the 1.4e9 budget. Before each later shot,
a commit that would pass 1.4e9 with one more shot as heavy as its heaviest so
far is refused:
`golf: more shots than one transaction can replay on this hole: commit the
first N, then the rest`. And every shot, a Launch's too, is played with a
work cap of its own (`physics.Field.Cap`): what is left of the 1.4e9 once the
decoding, the forecast and the shots before it are counted, less
`MaxWorkStep` for its overshoot, `MaxWork` at the most. A shot that reaches a
cap under `MaxWork` is refused the same way (the first shot of a commit with
`golf: one shot on this hole could cost more than a transaction can
replay`), before anything is kept, so a commit never costs more than the
budget, whatever its shots: eleven taps and a full shot on a hostile hole is
cut after the taps, and the full shot, first in the next commit, has the
whole budget. A course shot never comes near its cap: 0.74 of `MaxWork` at the most (an
adversarial search over angle, power, tick, weather and start), and a course
hole's first shot has 0.95 of `MaxWork` or more, even in its heaviest rain.
`SimulateRound*` and `SimulateCommit` refuse the same list the same way, so a
client learns it before it signs. The rest of the 2e9 a wallet lets a
transaction simulate is left for the package loads and the bookkeeping.

The heaviest Launches the probes found (`z_worst_shot_filetest`), decode,
forecast and shot, measured end to end on a local chain (the qeval filler
method), at the format's limits:

| Probe | Launch |
|---|---|
| 160 bumper walls across the board, the steepest hill, 31 ice zones, 8 of them 64-point circles | 0.87e9 |
| 8 zigzag ice polygons (64 points, every edge across the ball) under 23 more ice zones, a board-wide hill, bumper walls, in the rain (the ice doubled): refused at its cap | 1.07e9 |
| 8 zigzag polygons as hills (the ground, scanned several times a substep), in a storm | 1.00e9 |
| 160 bumper walls across the board, 8 zigzag ice polygons, a hill, in the rain: the forecast alone 0.54e9 to 0.63e9, refused at its cap | 1.03e9 |
| 38 timed bars (the ball pushed out of each as it comes back), in the rain | 0.72e9 |
| 30 loop mouths rolled across, a storm's gusts | 0.87e9 |
| 15 tunnels and 8 zigzag polygons, in the rain | 1.04e9 |
| 160 short walls stacked beside a ball of radius 1, a hill holding it there (each test two square roots; a ball other than 0.5 is refused now) | 0.57e9 (1.00e9 in the rain, refused) |
| the same above their faces (both round caps hit: four roots a wall) | 1.00e9 (1.01e9 in the rain, refused) |
| 32 posts stacked, 4 walls round them, the ball beside them (`gno test`, publish included) | 0.28e9 in the rain; on the island 0.35e9 in a storm, up to 0.58e9 in another period's wind or storm |
| 160 bumper walls and 32 posts caged in a corner round the ball, 8 thin hazard polygons along the far edge, in the rain: the forecast alone 1.1e9, the shot refused with no room left | 1.19e9 |
| the same in the dry | 0.77e9 |
| a commit of 11 taps and a full shot on 160 bumper walls round a board of ice: refused at the full shot's cap, "commit the first 11" (7 or 8 in the rain) | 0.80e9 (0.89e9) |

Every one is under 1.6e9, however its shots are split.

## Gas and storage

Measured on the course holes; treat them as orders of magnitude:

- **Decoding a data hole** happens on every call. It measured 3.8M to 11.6M
  gas on its own, and a data hole's call costs 95–99% of the same hole held
  as a stored object. On a local node, decoding plus one full-power shot came
  to about 45–47M on the heaviest holes. A hole at every limit of the format
  decodes in about 71M.
- **Publishing** is where the checks land: on the two heaviest holes, decoding
  the hex argument measured 32–45M and the length check (`course.Exact`)
  21–36M, once per version.
- **Storage**, all of it in store: a publish stores the data (0.6 to 8 KB for
  the course holes) and its entry and index rows (a 2 KB hole: about 3.1 KB in
  all), nothing for rounds or records until someone plays. A version's
  rounds, bests and board are rows of B+ trees every version shares (32 a
  leaf), seeded when store is deployed: no version pays for trees of its own,
  and a player's first finish pays for their own rows, not for the round,
  which is not kept once holed: under 1 KB for an unnamed player, with the
  wear its ball leaves (a row a cell played). A round left under way stores about 1.6 KB
  until it is holed or `Reset`; a replay that holes stores nothing. The
  decoded hole is never stored.
  A best keeps its round for `Ghost`: about 30 bytes and 18 to 23 a stroke,
  written only when it improves (a shorter best frees the longer one).
- **A community publish** (`PublishMine` under golf/v2, its records in
  store), measured by golf/v2's `z_builder_publish_*` filetests (each
  publishes a warm-up hole first; store made the indexes' first leaves when it
  was deployed, so the chain's very first publish stores only 139 bytes more
  than another): a plain lane of 364 bytes of data stores 2,557 bytes and
  spends 16.9M gas; an author new to golf adds 454 bytes (their row in the
  authors' index); a later version stores 960 bytes less; the heaviest hole
  v2 takes from the Builder's worlds (5,346 bytes of data: more and v2's work
  check refuses it) stores 7,550 and spends 128M; a name and a note at their
  longest, in four-byte runes, add 884 bytes and 52M (each rune cleaned and
  checked for links). So a publish stores its data, its name and note and
  about 2.2 KB more; the Builder asks for that at the chain's byte price, a
  tenth more, and the gas fitted on these with a quarter more
  (`web/lib/builder/publish.ts`).
- **Reads** are free as queries, within the node's query gas limit.

## Updating after the deploy

Nothing on gno.land is edited in place: a published package is frozen at its
path. An update is a new package at a new path, and the rules below keep every
score honest through it.

- **The physics never changes under a hole.** A hole plays on the physics
  golf imports, which is frozen, so scores stay comparable forever. A new physics goes to a new path
  (`p/gnogolf/physics/v2`).
- **A broken hole is replaced by a new version.** The owner publishes the fixed
  data into the same slot (`Publish("island/7", hexData, note)`), and it plays
  as `island/7/v2`. Data identical to the current version is refused.
- **No score is ever erased.** The old version is archived: still playable, its
  records and leaderboard kept and shown (under "Archived course holes"). Its
  bests leave the course-wide ranking, and the new version starts a fresh
  leaderboard. Unlocked gnomes and grand slams stay earned.
- **Say what changed.** The version's note (on its data page, and in
  `Versions`), and the dapp's changelog, name the fix ("Hole 7 v2: closed a
  shortcut, v1 records archived").
- **The rules change, the records stay (from v2).** The data (every record,
  best, board, standing, round in play and hole) lives in its own realm,
  `r/<ns>/gnogolf/store`, apart from the rules (`r/<ns>/gnogolf/golf/v2`, then
  v3…). store takes writes from one realm only, the rules it names, checked on
  every write; anyone reads it. New rules take over **three days after** their
  code is on chain, on their own: the owner proposes their path (`Propose`),
  and once deployed they say so (their own crossing call of store's `Ready`,
  which only they can make: golf's `Ready`, owner only), so anyone reads the code that will run for three
  days before it does; the owner can cancel them before, **stop every save at
  once** (Pause, for a bug: the reads go on), start the same rules again at
  once (Resume: nothing new runs), and give the role up for good (Renounce,
  never while paused: the rules can then never change). store's page says which rules are in force and
  what is proposed. Nothing is reset at a switch: the next rules read the data
  on from where it is. The earned gnomes' proof (r/<ns>/gnogolf/gnomes)
  pauses at the switch, until its owner checks that the new rules keep
  `bests`, `copies` and `holes` as golf/v2 writes them and calls
  `AcceptRules` with their path (decision 012).
- **v1's records come over to v2 (onyx),** read on chain from v1 itself (its
  `HoleData`, `Versions`, `Ghost`, `Records`) in the transaction that writes
  them, so nobody can change one: `ImportHole` (the owner: a course hole keeps
  its v1 id, so its weather and its records fit it), then `ImportRecord`
  (the owner too: v1 plays on with no near-copy rule, so a round played there
  later is not one to rank here; it copies what v1 holds, once, onto the hole
  with v1's data). `scripts/importv1.sh` runs it after finishing v1's drain,
  twenty records a transaction, and checks every board against v1's. A
  record with a
  shot finer than 0.01, which the game never sends, stays on v1: its ghost
  would not replay under v2's rules. v1's owner then calls `SetSuccessor`
  once: every v1 page says where the course went, and v1 goes on playing.
  Mainnet has no v1: its stage leaves `import_v1.gno` out.
- **The dapp** (the web client) is not on-chain and can be updated at any time.
  It lists the current holes (`"next"` is empty in `Holes()`) and links the
  archived ones.
