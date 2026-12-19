package chats

import (
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

var heldHalts sync.Map // id.Run -> *heldHalt

type heldHalt struct {
	at      chan *Chats
	release chan struct{}
}

func init() {
	halting = func(c *Chats, run id.Run) {
		if held, ok := heldHalts.LoadAndDelete(run); ok {
			h := held.(*heldHalt)
			h.at <- c
			<-h.release
		}
	}
}

// HoldHalt holds the next stop of run once it has interrupted the runs run
// delegated to, before it ends run's own claim. held sends the server's chats
// once the stop is there, and the stop goes on when release is called.
func HoldHalt(run id.Run) (held <-chan *Chats, release func()) {
	h := &heldHalt{at: make(chan *Chats, 1), release: make(chan struct{})}
	heldHalts.Store(run, h)
	return h.at, sync.OnceFunc(func() {
		heldHalts.Delete(run)
		close(h.release)
	})
}

// Running is the tool call the server is running as call for run.
func (c *Chats) Running(run id.Run, call string) *ToolCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.working[run].calls[call]
}
