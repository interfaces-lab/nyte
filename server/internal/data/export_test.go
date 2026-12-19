package data

import (
	"time"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

func init() {
	liveness = keepalive.Limits{Quiet: 50 * time.Millisecond, Answer: time.Second, Stall: time.Second}
}
