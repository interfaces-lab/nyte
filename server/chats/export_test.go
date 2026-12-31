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

func pass(at *sync.Map, key any) {
	if held, ok := at.LoadAndDelete(key); ok {
		h := held.(*heldPath)
		close(h.at)
		<-h.release
	}
}

func hold(at *sync.Map, key any) (held <-chan struct{}, release func()) {
	h := &heldPath{at: make(chan struct{}), release: make(chan struct{})}
	at.Store(key, h)
	return h.at, sync.OnceFunc(func() {
		at.Delete(key)
		close(h.release)
	})
}

var heldEnds, heldScans, heldWaits sync.Map

// HoldWait pauses a wait between registering it and reading the parent's inbox.
func HoldWait(run id.Run) (held <-chan struct{}, release func()) { return hold(&heldWaits, run) }

// HoldEnd holds the run once it is saved as ended and before its claim is
// dropped.
func HoldEnd(run id.Run) (held <-chan struct{}, release func()) { return hold(&heldEnds, run) }

// HoldScan holds the server once it found no process with the tag and before
// it forgets the tag.
func HoldScan(tag string) (held <-chan struct{}, release func()) { return hold(&heldScans, tag) }

func init() {
	waitStarted = func(run id.Run) { pass(&heldWaits, run) }
	pathRead = func(chat id.Chat) {
		pass(&heldPaths, chat)
	}
	concluded = func(_ *Chats, run id.Run) { pass(&heldEnds, run) }
	scanned = func(tag string) { pass(&heldScans, tag) }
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
func HoldPath(chat id.Chat) (held <-chan struct{}, release func()) { return hold(&heldPaths, chat) }

func (c *Chats) Running(run id.Run, call string) *ToolCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.working[run].calls[call]
}
