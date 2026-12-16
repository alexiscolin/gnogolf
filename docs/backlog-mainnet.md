# Backlog: before mainnet

What the game still needs before it goes to mainnet, the first of it a new
golf realm (v3), deployed and tried on a local chain and on the testnet first.
The Builder opens on onyx's golf/v2 as it is: everything here is on top of
what the site already prevents (the Builder's rules, E1–E17, and a community
hole listed only once its author holds a best on chain).

## The golf realm v3

| What | Why | Priority |
|---|---|---|
| **`PublishMine` requires a holing proof round** | Today the chain checks a hole's format, limits and gas only: a hole published by hand (gnokey) skips the Builder's rules and its proof. The site hides it until its author holds a best, but gnoweb and any other client still show it. Replay one proof round on publish (its gas measured: a heavy hole's round must fit a transaction). | High |
| **A pushed ball's way back is where it was before the push** | A piece that comes back (pulsed or timed) pushes a resting ball out of it with `UnstickIn`, which only avoids the hole's walls: into water, the stroke's "back to where it started" is then the water. The Builder refuses such pieces near water (E17); the physics should not need it. A physics change: a rules version. | Medium |
| **`DayCandidates`** | Missing from onyx's golf/v2 (deployed before it): no community hole of the day there until the redeploy below. | Medium |
| **A best keeps the block of its first holing** | The hole of the day counts a hole only if its author's best was set before the day began; the chain keeps only the current best's block, so an author who beats their own best that day takes the hole out for browsers that load later (each browser keeps its own pick for the day meanwhile). Keep the first holing's height, or answer the day's pick on chain. | Low |
| **No puddles on slopes** | The chain can set a rain puddle on a slope; the site now draws it at the ground's height, but a puddle on a hill is odd play. Not a data fix: it moves the rain of every hole with a slope (their fingerprints and wasm parity), and dryLand's slope test raises `WorstForecastWork`, which can refuse a heavy hole at publish. | Low |
| **A copy of a one- or two-shot record ranks** | The near-copy rule (`copyOf`) only looks at rounds of three shots or more, so an ace or a two copied from a ghost ranks. Tried and taken back: checking short rounds shot for shot took an ace finish from 25.9M to 65.5M gas (a walk of the first ten rows of both boards), a nudge of 0.01 on one shot (the client sends 4 decimals) got past it, and two honest players landing on the same rounded shot would have lost their ranking with no word. Needs a rule that tells a copy from a tie (when the ghost was read, a commit-reveal, or a shot finer than the ghost's) at a bounded cost. | Medium |
| **A hidden hole is hidden from the lists, not erased** | `Hide` renames it `Hidden hole` and drops its note on golf's reads, but its slug stays in its ids, `Hidden`, `Community` and the events, its title in the GG1 data (`HoleData`, the data page's hex), and its name and note in store's rows, which anyone reads (docs/golf.md, `Hide`). Erasing needs a data change at publish (the title out of the data) or a takedown the owner can sign. | Low |
| **A tunnel's exit, a kicker, a bar's walls** | A ball at rest moved through a tunnel is not checked again at its exit (it can rest in water for good); a tunnel's exit onto a kicker takes off or not by the zones' order (the fix may move mines/17's fingerprint); `UnstickIn` takes any four walls for a bar. The first and the last only from data published without the Builder. In step.gno and walls.gno, whose hashes the aim preview's wasm checks. | Medium |
| **Gas and deposit** | A store row pays about 400 B of deposit as its own object (short values kept inline), wear a row a cell (about 470 B a new cell: one row a version), `copyOf` 24.5M gas a finish (8.7M skipping rows of another stroke count), `PublishMine`'s hex and `cleanText` about 28M of a course-sized 131M, a stroke's record through `ufmt.Sprintf` 1.4M, `strings.Builder` dearer than `+`. | Low |
| **The code's copies** | In golf.gno: one stroke's physics written four times, Launch's copy of `playRound`, the finish inside `stroke`, the two leaderboards' paging and the top-ten walk twice, `DayCandidates` decoding a first version it holds, guards that cannot fire, one-caller wrappers, v1's shapes in comments, and the file split by job (work, ranking, copy, text). In physics and course: `Lengths`' two extra roots, the contact skin and the bounce rule written twice, `dryLand`'s zone tests twice, dead guards in `zonesAt`. | Low |

## Fixed here, still to deploy

Fixed in the realm and the course since onyx's golf/v2, each with its test:
mines/15's bats can no longer push a resting ball into the void (a new
version of its data, `TestNoBatPushesABallIntoTheVoid`); `$` is kept out of
names and notes (gnoweb drew `$…$` as a formula); a ball radius other than
0.5 is refused at publish; a hidden hole shows as `Hidden hole` with no note,
and `Hidden` lists what was hidden; golf and store refuse coins sent with a
call, before any work (not the replay: about 0.4M gas in `gno test`, the
check alone; on a local v1.8.1 chain, with the transaction's own cost, 6.2M
for golf's `PlayRound` and 2.8M for store's `Transfer`); golf has its own
`Ready`, owner only, so these rules can take store over and take it back
(development.md, "New rules, and back"). None of it is on onyx, which runs
an older golf/v2.

### The onyx redeploy

The deployed golf/v2 cannot be replaced in place, and store takes writes from
the rules it names only, so on onyx:

1. Stage (`scripts/stage.sh <ns> <out>`) and deploy the new golf at a new
   path (for example `r/<ns>/gnogolf/golf/v3`: the staged `golf/v2` folder,
   its `gnomod.toml` module set to that path). physics and course are
   unchanged in this branch: it imports the deployed ones.
2. store's owner calls `Propose("<the new path>")`.
3. The new realm's owner calls its `Ready()` (golf's own, owner only, no
   coins), which says so to store: store takes it from the realm it
   proposed alone, once.
4. Three days of block time (store's `DELAY`). Saves go to the old rules
   until then; the new rules' first write after it takes over.
5. On the new realm: `SetPublishing(true)` (it starts closed; `SetPlayURL`
   if the site is not gnogolf.xyz),
   then `scripts/publishdata.sh` with `REALM` the new path: it skips every
   slot already up to date and publishes mines/15's new version (the old one
   is archived with its records). The gnomes' proof, where deployed, waits
   for its owner's `AcceptRules` with the new path.
6. On the old v2: `SetSuccessor("<the new path>")`, so its pages say where
   the course went.
7. The site: `NEXT_PUBLIC_REALM` set to the new path on Netlify, and a deploy.

No way back to onyx's old golf/v2: it has no `Ready`, so store can never
take it as its writer again (a `Pause` stops every write meanwhile). From
the new rules on, any of them can come back the same way: `Propose` its
path, its owner's `Ready`, three days (`scripts/e2e-takeover.sh` runs both
ways on a local chain).

Mainnet needs none of this: its first deploy is these rules
([development.md](development.md#deploying-the-realms)).

Moving to v3: `Successor()` on v2 names it, and the site follows
`NEXT_PUBLIC_REALM`. To prepare and try on the local chain (scripts/try-local.sh):
the records' continuity (bests, ghosts, community holes and their versions),
the proofs of the holes already published, the gas of each new check.

## The gnomes realm

Deployed once at its path: these can only come with a new collection, or as
the owner's own discipline.

- **The Golden Gnome can be farmed by a bot.** Its proof (`earned.gno`
  `prove`, kind `golden`) counts five course slots whose lower best is 1
  stroke. An ace is a one-shot round, and golf/v2's copy rule (`copyOf`,
  `copyMin = 3`) never looks at rounds under three shots, so an ace copied
  from a ghost counts; worse, `SimulateRound` is a free query and the physics
  is public and deterministic, so a script searches angle and power per hole
  and sends only the shots that hole in one. No cheap chain rule tells that
  script from a player: aces on holes over a par threshold, or on five
  distinct worlds, only narrow the holes the search runs on (and fail honest
  players on the others); requiring rounds of three shots or more contradicts
  an ace; checking short rounds shot for shot was tried and taken back (an
  ace finish 25.9M → 65.5M gas, false positives between honest players: "A
  copy of a one- or two-shot record ranks" above). The same search finds any
  hole's best, so every earned kind is open to a determined script; the
  Golden is the cheapest (five holes). What a bot gets: a bound gnome (no
  transfer, no approval, no royalty), free, cosmetic, 1 point of the
  collector rank like a Common: status dilution, no money. Left as is for the
  launch. The real fix is in the rules, not the gnomes: a shot the chain
  cannot know before it lands (a commit-reveal of the round, or the weather
  of a period drawn after the commit), then an earned proof that reads only
  such rounds.
- **Uniqueness covers folded names and the traits the portrait reads.**
  `AddSeries` refuses a row whose name (capitals, spaces and - ' . aside)
  or look another gnome has (any series, the earned nine;
  `TestEveryGnomeIsOneOfAKind`), and traits not in their one form
  (`TestTraitsAreOneLookInItsOneForm`). Still drawn alike and apart on
  chain: a colour on a part the look lacks, or equal to a part's unset
  one; the client's catalogue check refuses those (decision 014).

## The Builder

- **One proof period per weather kind.** Wind and puddles change every period
  and a round keeps the weather it started in: a hole at the edge of full power
  can be harder (never impossible: a two-stroke way stayed in every period
  tried) in some periods, and its par is set from one sample. Prove a few
  periods per kind, or say so on holes near the limits.
- **The live checks on a very heavy hole.** The trap search (E17) runs where
  a piece is let go, not on each drag move (about 30 ms a move); on a board of
  long steep slopes and tunnels the full check there takes about 400 ms.
- **Bars as polygons in the hole the checks read.** A bar is drawn as four
  walls but checked against the other pieces apart (pipeline.ts meets, before
  the hole is written): one shape, the bar's polygon in HoleIn, would let
  checkHole judge it with the rest and remove meets().
- **Issue codes with their arguments.** The checks say what is wrong in a
  sentence, and explain.ts reads it back with regular expressions for the
  player's words (a test holds every E6 and E17 sentence to one). A
  structured {code, args} per issue would make both sentences from one place.
- **One trap search.** lane.ts traps has a quick path (no steep patch a full
  stroke can't climb) and the full energy flood; a test holds them to the same
  answer. One search fast enough for every hole would drop the quick path.

## Before the launch

- The legal pack's review by a Japanese lawyer (the pack is kept out of the repo).
- The realm owner's key as a multisig.
- Moderation: who reads the reports (GitHub issues, "Report this hole") and
  edits /takedown.json.
- The game sends golf's `ClaimHoles`, not `Claim` (High): `ClaimHoles`
  (golf/v2, docs/golf.md) seats what `Claim` seats without its walk of the
  course's 90 slots, about 80M gas less on a chain for any player (111M to
  an estimated 25 to 35M for one best). The client needs the player's course
  holes with a best first (one read), then sends `ClaimHoles` in the name's
  transaction and on "Rank them", its gas simulated as now. The realm has it
  already: this is the client's alone.
- The gnome shop on (NEXT_PUBLIC_GNOMES): the collection arrives with mainnet.
