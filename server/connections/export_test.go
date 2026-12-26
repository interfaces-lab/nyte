package connections

import (
	"time"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: 3 * time.Second, Stall: 3 * time.Second}
	drainWithin = time.Second
	answerWithin = 3 * time.Second
	idleTimeout = 100 * time.Millisecond
}
