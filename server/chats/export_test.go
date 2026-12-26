package chats

import (
	"sync"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

var heldHalts sync.Map

type heldHalt struct {
	at      chan *Chats
	release chan struct{}
}

var heldPaths sync.Map

type heldPath struct{ at, release chan struct{} }

func init() {
	pathRead = func(chat id.Chat) {
		if held, ok := heldPaths.LoadAndDelete(chat); ok {
			h := held.(*heldPath)
			close(h.at)
			<-h.release
		}
	}
	halting = func(c *Chats, run id.Run) {
		if held, ok := heldHalts.LoadAndDelete(run); ok {
			h := held.(*heldHalt)
			h.at <- c
			<-h.release
		}
	}
}

func HoldHalt(run id.Run) (held <-chan *Chats, release func()) {
	h := &heldHalt{at: make(chan *Chats, 1), release: make(chan struct{})}
	heldHalts.Store(run, h)
	return h.at, sync.OnceFunc(func() {
		heldHalts.Delete(run)
		close(h.release)
	})
}

// HoldPath holds the next claim, move or fork of the chat between its read of
// the path and its write.
func HoldPath(chat id.Chat) (held <-chan struct{}, release func()) {
	h := &heldPath{at: make(chan struct{}), release: make(chan struct{})}
	heldPaths.Store(chat, h)
	return h.at, sync.OnceFunc(func() {
		heldPaths.Delete(chat)
		close(h.release)
	})
}

func (c *Chats) Running(run id.Run, call string) *ToolCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.working[run].calls[call]
}
