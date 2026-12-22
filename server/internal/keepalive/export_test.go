package keepalive

import (
	"sync/atomic"
	"time"
)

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
