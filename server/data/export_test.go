package data

import (
	"time"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

// The tests wait for a quiet peer to be pinged, so they can't wait as long
// as a server does.
func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: time.Second, Stall: time.Second}
}
