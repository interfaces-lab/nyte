package connections

import (
	"time"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

// The tests wait for a quiet peer to be pinged, and for a server to give up
// on calls that don't end, so they can't wait as long as a server does.
func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: time.Second, Stall: time.Second}
	drainWithin = 2 * time.Second
	idleTimeout = 100 * time.Millisecond
}
