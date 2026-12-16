package golf

import (
	"chain"
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/urequire/v0"
	"gno.land/r/gnogolf/store"
)

var (
	deployer = testutils.TestAddress("deployer")
	heir     = testutils.TestAddress("heir")
)

// setOwner sets the owner, which starts "": gno test runs init with no signer.
func setOwner(a address) { owner, pending = a, "" }

func TestTheNamespaceIsGolfsOwn(t *testing.T) {
	uassert.Equal(t, "gno.land/r/gnogolf/golf/v2", self)
	uassert.Equal(t, "/r/gnogolf/golf/v2", hub)
	uassert.Equal(t, "gno.land/r/gnogolf/", officialPrefix)
}

func TestAnEmptyOwnerHoldsNoPower(cur realm, t *testing.T) {
	setOwner("")
	testing.SetRealm(testing.NewUserRealm(""))
	urequire.AbortsContains(t, cur, "only the owner", func() { Transfer(cross(cur), heir) })
	urequire.AbortsContains(t, cur, "only the owner", func() { Renounce(cross(cur)) })
	urequire.AbortsContains(t, cur, "no transfer", func() { Accept(cross(cur)) })
}

func TestTheOwnerHandsOverInTwoSteps(cur realm, t *testing.T) {
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "only the owner", func() { Transfer(cross(cur), heir) })

	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "not an address", func() { Transfer(cross(cur), "g1nope") })
	Transfer(cross(cur), heir)
	uassert.Equal(t, deployer, Owner())
	uassert.Equal(t, heir, Pending())

	// nobody but the one offered takes it
	testing.SetRealm(testing.NewUserRealm(player))
	urequire.AbortsContains(t, cur, "no transfer", func() { Accept(cross(cur)) })

	testing.SetRealm(testing.NewUserRealm(heir))
	Accept(cross(cur))
	uassert.Equal(t, heir, Owner())
	uassert.Equal(t, address(""), Pending())

	// the old owner has nothing left
	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "only the owner", func() { Renounce(cross(cur)) })
}

func TestTransferToTheOwnerCancels(cur realm, t *testing.T) {
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(deployer))
	Transfer(cross(cur), heir)
	testing.SetRealm(testing.NewUserRealm(deployer))
	Transfer(cross(cur), deployer)
	uassert.Equal(t, address(""), Pending())
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "no transfer", func() { Accept(cross(cur)) })
}

func TestRenounceIsForGood(cur realm, t *testing.T) {
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(deployer))
	Transfer(cross(cur), heir)
	testing.SetRealm(testing.NewUserRealm(deployer))
	Renounce(cross(cur))
	uassert.Equal(t, address(""), Owner())
	uassert.Equal(t, address(""), Pending())
	// the offer went with it, and no transfer is possible any more
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "no transfer", func() { Accept(cross(cur)) })
	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "only the owner", func() { Transfer(cross(cur), heir) })
}

// Even with the owner as the transaction's signer.
func TestARealmTheOwnerCallsIsNotTheOwner(cur realm, t *testing.T) {
	setOwner(deployer)
	testing.SetOriginCaller(deployer)
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/test/phish"))
	urequire.AbortsContains(t, cur, "only the owner", func() { Transfer(cross(cur), heir) })
	urequire.AbortsContains(t, cur, "only the owner", func() { Renounce(cross(cur)) })
	testing.SetOriginCaller("")
}

func TestTheOwnerMovesThePlayLink(cur realm, t *testing.T) {
	was := playURL
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "only the owner", func() { SetPlayURL(cross(cur), "https://example.org/") })
	for _, bad := range []string{"http://example.org/", "https://", "https://x.org/?a=1", "https://x.org/#top", "https://x.org/a b",
		"https://x.org/)[x](y", "javascript:alert(1)", "https://" + strings.Repeat("x", 100)} {
		testing.SetRealm(testing.NewUserRealm(deployer))
		urequire.AbortsContains(t, cur, "a play link is https://", func() { SetPlayURL(cross(cur), bad) })
	}
	testing.SetRealm(testing.NewUserRealm(deployer))
	SetPlayURL(cross(cur), "https://golf.example.org/play/")
	uassert.True(t, strings.Contains(Render(""), "(https://golf.example.org/play/)"), "the hub links it")
	uassert.True(t, strings.Contains(Holes(), `"play":"https://golf.example.org/play/"`))
	testing.SetRealm(testing.NewUserRealm(deployer))
	SetPlayURL(cross(cur), was)
	setOwner("")
	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "only the owner", func() { SetPlayURL(cross(cur), "https://example.org/") })
	setOwner(deployer)
}

// A successor only adds a banner and a field: every write goes on as before.
func TestTheSuccessorIsSetOnce(cur realm, t *testing.T) {
	id := courseHole(cur, 75)
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "only the owner", func() { SetSuccessor(cross(cur), "gno.land/r/gnogolf/golf2") })
	for _, bad := range []string{"", "gno.land/p/gnogolf/golf2", "gno.land/r/", "gno.land/r/x/", self, "gno.land/r/x/Golf", "gno.land/r/x)[a](b",
		"gno.land/r/x/../golf", "gno.land/r/./golf", "gno.land/r/x//golf", "gno.land/r/x/golf/", "gno.land/r/..", "gno.land/r//x"} {
		testing.SetRealm(testing.NewUserRealm(deployer))
		urequire.AbortsContains(t, cur, "a successor is", func() { SetSuccessor(cross(cur), bad) })
	}
	uassert.Equal(t, "", Successor())
	uassert.False(t, strings.Contains(Render(""), "This course has moved"))
	testing.SetRealm(testing.NewUserRealm(deployer))
	SetSuccessor(cross(cur), "gno.land/r/gnogolf/golf2")
	uassert.Equal(t, "gno.land/r/gnogolf/golf2", Successor())
	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "already gno.land/r/gnogolf/golf2", func() { SetSuccessor(cross(cur), "gno.land/r/gnogolf/golf3") })
	uassert.True(t, strings.Contains(Holes(), `"successor":"gno.land/r/gnogolf/golf2","holes":[`))
	for _, page := range []string{"", id, "garden"} {
		uassert.True(t, strings.Contains(Render(page), "> [!NOTE] This course has moved\n> Its successor is [gno.land/r/gnogolf/golf2](/r/gnogolf/golf2)"), page)
	}
	// it blocks nothing: the course still plays, publishes and changes hands
	testing.SetRealm(testing.NewUserRealm(player))
	PlayRoundAt(cross(cur), id, "0,1", Period())
	uassert.True(t, BestOf(id, "assisted", player) > 0)
	uassert.Equal(t, "garden/76/v1", courseHole(cur, 76))
	successor = "" // for the other tests only: nothing in golf can
}

// Ready is the owner's, and store's say: it starts store's delay only for
// rules store's owner proposed, once. (store's owner is "" under gno test, as
// golf's: nothing can be proposed here. store_test takes the proposed realm's
// Ready, once, and scripts/e2e-takeover.sh this one, accepted on a chain.)
func TestReadyIsTheOwnersAndStoresSay(cur realm, t *testing.T) {
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(heir))
	urequire.AbortsContains(t, cur, "only the owner", func() { Ready(cross(cur)) })
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/gnogolf/golf/v3"))
	urequire.AbortsContains(t, cur, "only the owner", func() { Ready(cross(cur)) })
	defer testing.SetOriginSend(nil)
	testing.SetRealm(testing.NewUserRealm(deployer))
	testing.SetOriginSend(chain.NewCoins(chain.NewCoin("ugnot", 1)))
	urequire.AbortsContains(t, cur, errNoCoins, func() { Ready(cross(cur)) })
	testing.SetOriginSend(nil)
	// the owner, with no proposal in store: store refuses
	testing.SetRealm(testing.NewUserRealm(deployer))
	urequire.AbortsContains(t, cur, "store: only the proposed rules, once, say they are ready", func() { Ready(cross(cur)) })
	p, at := store.Proposed()
	uassert.Equal(t, "", p)
	uassert.Equal(t, int64(0), at)
}

// golf takes no payment: coins sent straight to it are refused, never kept.
func TestCoinsAreRefused(cur realm, t *testing.T) {
	id := courseHole(cur, 43)
	p := testutils.TestAddress("payer")
	coins := chain.NewCoins(chain.NewCoin("ugnot", 5000000))
	defer testing.SetOriginSend(nil)
	testing.SetRealm(testing.NewUserRealm(p))
	testing.SetOriginSend(coins)
	urequire.AbortsContains(t, cur, errNoCoins, func() { PlayRound(cross(cur), id, "0,0.01") })
	testing.SetRealm(testing.NewUserRealm(p))
	testing.SetOriginSend(coins)
	urequire.AbortsContains(t, cur, errNoCoins, func() { Reset(cross(cur), id) })
	setOwner(deployer)
	testing.SetRealm(testing.NewUserRealm(deployer))
	testing.SetOriginSend(coins)
	urequire.AbortsContains(t, cur, errNoCoins, func() { SetPublishing(cross(cur), true) })
	testing.SetRealm(testing.NewUserRealm(p))
	testing.SetOriginSend(nil)
	PlayRound(cross(cur), id, "0,0.01") // with none, as ever
	uassert.Equal(t, 1, roundIn(id, p).strokes)
}

// Every crossing function refuses coins first, before any work (a refusal
// after a replay would still burn its gas): here each is called by a stranger
// with arguments it would refuse, and the coins are what it says.
func TestCoinsAreRefusedBeforeAnyWork(cur realm, t *testing.T) {
	p := testutils.TestAddress("payer2")
	coins := chain.NewCoins(chain.NewCoin("ugnot", 1))
	defer testing.SetOriginSend(nil)
	calls := map[string]func(){
		"Publish":       func() { Publish(cross(cur), "nowhere/1", "", "") },
		"PublishMine":   func() { PublishMine(cross(cur), "", "", "") },
		"Drain":         func() { Drain(cross(cur), -1) },
		"Launch":        func() { Launch(cross(cur), "no/hole", 0, 1) },
		"PlayRound":     func() { PlayRound(cross(cur), "no/hole", "0,0.01") },
		"PlayRoundAt":   func() { PlayRoundAt(cross(cur), "no/hole", "0,0.01", 0) },
		"PlayRoundPro":  func() { PlayRoundPro(cross(cur), "no/hole", "0,0.01", 0) },
		"Reset":         func() { Reset(cross(cur), "no/hole") },
		"Claim":         func() { Claim(cross(cur)) },
		"ImportHole":    func() { ImportHole(cross(cur), "no/hole") },
		"ImportRecord":  func() { ImportRecord(cross(cur), "no/hole", "x", p) },
		"Transfer":      func() { Transfer(cross(cur), p) },
		"Accept":        func() { Accept(cross(cur)) },
		"Renounce":      func() { Renounce(cross(cur)) },
		"SetPlayURL":    func() { SetPlayURL(cross(cur), "bad") },
		"SetSuccessor":  func() { SetSuccessor(cross(cur), "bad") },
		"Hide":          func() { Hide(cross(cur), "bad", true) },
		"SetPublishing": func() { SetPublishing(cross(cur), true) },
		"Ready":         func() { Ready(cross(cur)) },
	}
	for name, call := range calls {
		testing.SetRealm(testing.NewUserRealm(p))
		testing.SetOriginSend(coins)
		urequire.AbortsContains(t, cur, errNoCoins, call, name)
	}
}
