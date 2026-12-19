package connections

import (
	"time"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: time.Second, Stall: time.Second}
	drainWithin = 2 * time.Second
	answerWithin = 500 * time.Millisecond
	idleTimeout = 100 * time.Millisecond
}
