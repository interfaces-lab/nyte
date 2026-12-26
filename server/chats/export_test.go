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

var heldClaims, pathReads sync.Map

type heldClaim struct{ at, release chan struct{} }

func init() {
	readingAhead = func(chat id.Chat) {
		if held, ok := heldClaims.LoadAndDelete(chat); ok {
			h := held.(*heldClaim)
			close(h.at)
			<-h.release
		}
	}
	pathRead = func(chat id.Chat) {
		if meanwhile, ok := pathReads.LoadAndDelete(chat); ok {
			meanwhile.(func())()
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

// HoldClaim holds the next claim that reads the chat's history ahead, between
// that and its write.
func HoldClaim(chat id.Chat) (held <-chan struct{}, release func()) {
	h := &heldClaim{at: make(chan struct{}), release: make(chan struct{})}
	heldClaims.Store(chat, h)
	return h.at, sync.OnceFunc(func() {
		heldClaims.Delete(chat)
		close(h.release)
	})
}

// AfterPathRead runs meanwhile once, between the next read of a path that a
// move or fork of the chat makes and its write.
func AfterPathRead(chat id.Chat, meanwhile func()) { pathReads.Store(chat, meanwhile) }

func (c *Chats) Running(run id.Run, call string) *ToolCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.working[run].calls[call]
}
