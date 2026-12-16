package golf

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/urequire/v0"
)

// These tests run last (the file's name): they leave 300 standings and new
// names that the other tests' rankings and lists would see.

// claimList is what Claim's walk seats for p: the current course holes where
// p holds a best that is no copy, in either mode, ascending: the list
// ClaimHoles takes.
func claimList(p string) []string {
	var ids []string
	slots.Iterate("", "", func(_ string, id string) bool {
		for m := 0; m < modes; m++ {
			if bestsOf(id, m).Has(p) && !copiesOf(id, m).Has(p) {
				ids = append(ids, id)
				break
			}
		}
		return false
	})
	for i := 1; i < len(ids); i++ { // (slot order is not id order)
		for j := i; j > 0 && ids[j] < ids[j-1]; j-- {
			ids[j], ids[j-1] = ids[j-1], ids[j]
		}
	}
	return ids
}

// seats is everything a Claim can move: the boards, the records (the
// entries), the course ranking.
func seats() string {
	var sb strings.Builder
	for _, c := range []string{"boards", "holes", "ranks"} {
		view{c, ""}.Iterate("", "", func(k, x string) bool {
			sb.WriteString(c + " " + k + "=" + x + "\n")
			return false
		})
	}
	return sb.String()
}

// claimBoth names a player and has them ClaimHoles their claimList, then
// Claim, which must move nothing more; a list one hole short is refused first.
// It reports whether it tried one.
func claimBoth(cur realm, t *testing.T, name string, g *rng) bool {
	q := testutils.TestAddress(name)
	giveName(cur, q, name)
	list := claimList(q.String())
	short := len(list) > 0
	if short {
		l := append([]string{}, list...)
		i := g.n(len(l))
		l = append(l[:i], l[i+1:]...)
		urequire.AbortsContains(t, cur, "misses course holes", func() { claimHolesAs(cur, q, l) })
	}
	n := claimHolesAs(cur, q, list)
	after := seats()
	testing.SetRealm(testing.NewUserRealm(q))
	uassert.Equal(t, n, Claim(cross(cur)), "seats as many")
	uassert.Equal(t, after, seats(), "a Claim after it moves nothing")
	return short
}

func claimHolesAs(cur realm, q address, list []string) int {
	testing.SetRealm(testing.NewUserRealm(q))
	return ClaimHoles(cross(cur), strings.Join(list, " "))
}

// ClaimHoles seats what Claim seats, for random players over random
// finishes (own rounds, copies, first finishes on an archived hole), new
// versions with their drain under way, and names taken late: a Claim right
// after it moves nothing, and a list one hole short is refused.
func TestClaimHolesSeatsWhatClaimSeats(cur realm, t *testing.T) {
	g := &rng{7}
	var ids []string
	for o := 501; o <= 505; o++ {
		ids = append(ids, publish(cur, cupHole("mountain", o, "Claimed")))
	}
	src := testutils.TestAddress("chsrc")
	giveName(cur, src, "chsrc")
	for _, id := range ids {
		replayAs(cur, src, id, "0.37,0.01;0.41,0.01;0.29,1") // a record to copy
	}
	// 300 more on the first hole, and half the players in both modes: its
	// new version drains them over many finishes
	for i := 0; i < 300; i++ {
		holeIn(cur, testutils.TestAddress("chf"+strconv.Itoa(i)), ids[0], assisted, 2)
	}
	var ps []address
	for i := 0; i < 12; i++ {
		ps = append(ps, testutils.TestAddress("chp"+strconv.Itoa(i)))
		if i%2 == 0 { // the others' first finish there comes once it is archived
			holeIn(cur, ps[i], ids[0], assisted, 3)
			holeIn(cur, ps[i], ids[0], pro, 3)
		}
	}
	old := ids[0]
	all := append([]string{}, ids...) // every version, archived too
	ids[0] = publish(cur, cupHole("mountain", 501, "Claimed v2"))
	all = append(all, ids[0])
	checked, refused, versions, draining := 0, 0, 2, 0
	check := func(name string) {
		if claimBoth(cur, t, name, g) {
			refused++
		}
		checked++
		if len(archiving()) > 0 {
			draining++
		}
	}
	// on the archived version, its drain under way: a copy, a first finish
	// (neither counted), a counted best improved
	c := 0 // the copier: one the drain has yet to reach
	for testutils.TestAddress("chc"+strconv.Itoa(c)).String() < find(old).out.from[assisted] {
		c++
	}
	copier := testutils.TestAddress("chc" + strconv.Itoa(c))
	replayAs(cur, copier, old, "0.40,0.02;0.38,0.01;0.31,1.01")
	holeIn(cur, ps[3], old, pro, 2)
	holeIn(cur, ps[0], old, assisted, 1)
	urequire.True(t, copiesOf(old, assisted).Has(copier.String()) && find(old).fresh(pro).Has(ps[3].String()), "a copy, a fresh")
	check("chp0")
	check("chp3")
	check("chc" + strconv.Itoa(c))
	for step := 0; step < 160; step++ {
		p := ps[g.n(len(ps))]
		id := all[g.n(len(all))]
		if g.n(3) == 0 {
			id = old // archived, its drain under way
		}
		switch k := g.n(100); {
		case k < 55:
			holeIn(cur, p, id, g.n(modes), 1+g.n(5))
		case k < 75:
			replayAs(cur, p, id, "0.40,0.02;0.38,0.01;0.31,1.01") // a copy of src's
		case k < 80:
			replayAs(cur, p, id, "0.9,1") // their own
		case k < 83 && versions < 4:
			versions++
			nv := publish(cur, cupHole("mountain", 501+g.n(2), "Claimed v"+strconv.Itoa(versions)))
			all = append(all, nv)
			for i, x := range ids {
				if x[:strings.LastIndex(x, "/v")] == nv[:strings.LastIndex(nv, "/v")] {
					ids[i] = nv
				}
			}
		default:
			check("chp" + strconv.Itoa(g.n(len(ps))))
		}
	}
	urequire.True(t, checked >= 10 && refused >= 5 && versions == 4 && draining >= 3, strconv.Itoa(checked)+" "+strconv.Itoa(refused)+" "+strconv.Itoa(versions)+" "+strconv.Itoa(draining))
}

// ClaimHoles refuses a list out of order, twice the same hole, or a hole that
// is no current course hole, and a caller with no name.
func TestClaimHolesRefusesABadList(cur realm, t *testing.T) {
	a, b := courseHole(cur, 506), courseHole(cur, 507)
	p := testutils.TestAddress("chbad")
	holeIn(cur, p, a, assisted, 1)
	holeIn(cur, p, b, assisted, 1)
	testing.SetRealm(testing.NewUserRealm(p))
	urequire.AbortsContains(t, cur, "take a gno.land name first", func() { ClaimHoles(cross(cur), a+" "+b) })
	giveName(cur, p, "chbad")
	for _, l := range []string{b + " " + a, a + " " + a + " " + b, a + " " + b + " pond/1/v9", a + " " + mine(cur, "chmine", cupHole("pond", 1, "Mine"))} {
		testing.SetRealm(testing.NewUserRealm(p))
		uassert.AbortsContains(t, cur, "golf: ", func() { ClaimHoles(cross(cur), l) }, l)
	}
	testing.SetRealm(testing.NewUserRealm(p))
	uassert.Equal(t, 2, ClaimHoles(cross(cur), a+" "+b))
}
