package nytetest

import (
	"sync"
	"testing"
	"time"
)

// Clock times the waits a test decides, such as how long Stop waits for an
// engine to confirm. None of them passes until the test lets it with Pass,
// so a test never sleeps for a fixed time.
type Clock struct {
	t testing.TB

	mu      sync.Mutex
	waiting []waiting
	armed   chan struct{}
}

type waiting struct {
	wait time.Duration
	fire chan time.Time
}

// after is the server's timer. It returns a channel that fires once the test
// passes wait, and wakes a Pass that is waiting for it.
func (c *Clock) after(wait time.Duration) <-chan time.Time {
	fire := make(chan time.Time, 1)

	c.mu.Lock()
	c.waiting = append(c.waiting, waiting{wait: wait, fire: fire})
	close(c.armed)
	c.armed = make(chan struct{})
	c.mu.Unlock()

	return fire
}

// Pass waits until the server is in a wait of wait or less, which it may be
// already, then ends every wait of wait or less. It fails the test when the
// server starts none within Patience.
func (c *Clock) Pass(wait time.Duration) {
	c.t.Helper()

	deadline := time.After(Patience)

	for {
		c.mu.Lock()
		armed, passed := c.armed, false
		rest := c.waiting[:0]
		for _, w := range c.waiting {
			if w.wait <= wait {
				w.fire <- time.Now()
				passed = true

				continue
			}
			rest = append(rest, w)
		}
		c.waiting = rest
		c.mu.Unlock()

		if passed {
			return
		}

		select {
		case <-armed:
		case <-deadline:
			c.t.Fatalf("the server waited on nothing of %v or less within %v", wait, Patience)
		}
	}
}
