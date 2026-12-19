package keepalive

import (
	"sync/atomic"
	"time"
)

// Dozing returns limits with a clock on which the machine seems to have
// slept another hour every time the connection reads it. Each read also
// sends on slept, when a receiver is waiting.
func Dozing(limits Limits, slept chan<- struct{}) Limits {
	var hours atomic.Int64
	limits.asleep = func() time.Duration {
		select {
		case slept <- struct{}{}:
		default:
		}
		return time.Duration(hours.Add(1)) * time.Hour
	}
	return limits
}
