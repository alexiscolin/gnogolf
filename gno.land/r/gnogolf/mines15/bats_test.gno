package mines15

import (
	"testing"

	"gno.land/p/gnogolf/physics"
)

// No bat that comes back pushes a ball resting beside it into the void, where
// a stroke's way back (where it started) is the void again: a ball at rest
// anywhere within its reach, on the ground, is pushed out onto the ground.
func TestNoBatPushesABallIntoTheVoid(t *testing.T) {
	r := me.Course.Radius
	void := func(p physics.Vec2) bool {
		for _, z := range me.Course.Zones {
			if z.Kind == physics.Hazard && z.Contains(p) {
				return true
			}
		}
		return false
	}
	for _, pu := range me.Pulses {
		for _, b := range pu.Posts {
			reach := b.R + r
			for x := -reach; x <= reach; x += 0.05 {
				for y := -reach; y <= reach; y += 0.05 {
					p := b.C.Add(physics.V(x, y))
					if p.Sub(b.C).Len() >= reach || void(p) {
						continue
					}
					if q := physics.UnstickIn(p, nil, []physics.Post{b}, r, me.Course.Walls); void(q) {
						t.Fatalf("the bat at %v pushes a ball at %v into the void, to %v", b.C, p, q)
					}
				}
			}
		}
	}
}
