package connections

import (
	"time"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: time.Second, Stall: time.Second}
	drainWithin = 2 * time.Second
	idleTimeout = 100 * time.Millisecond
}
