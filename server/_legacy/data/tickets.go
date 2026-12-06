package data

import (
	"context"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

type Scope struct {
	Client      string
	Subprotocol string
	Open        func(ctx context.Context) (blocks.Stream, error)
	Handle      func(ctx context.Context, ws *websocket.Conn)
	Release     func()
}

const noSlot = -1

type Tickets struct {
	mu      sync.Mutex
	tickets map[proto.Key]int
	slots   []ticketSlot
	head    int
	tail    int
	free    int
}

type ticketSlot struct {
	scope   Scope
	expires time.Time
	key     proto.Key
	prev    int
	next    int
}

func NewTickets() *Tickets {
	return &Tickets{
		tickets: map[proto.Key]int{},
		head:    noSlot,
		tail:    noSlot,
		free:    noSlot,
	}
}

func (t *Tickets) Issue(scope Scope) (proto.Key, time.Time) {
	now := time.Now()
	key := proto.NewKey()
	expires := now.Add(proto.TicketTTL)

	t.mu.Lock()

	var expired []Scope

	for t.head != noSlot && now.After(t.slots[t.head].expires) {
		idx := t.head
		slot := t.slots[idx]
		delete(t.tickets, slot.key)
		t.unlinkAndFreeLocked(idx)
		expired = append(expired, slot.scope)
	}

	var idx int

	if t.free != noSlot {
		idx = t.free
		t.free = t.slots[idx].next
	} else {
		idx = len(t.slots)
		t.slots = append(t.slots, ticketSlot{})
	}

	t.slots[idx] = ticketSlot{
		scope:   scope,
		expires: expires,
		key:     key,
		prev:    t.tail,
		next:    noSlot,
	}

	if t.tail != noSlot {
		t.slots[t.tail].next = idx
	} else {
		t.head = idx
	}

	t.tail = idx
	t.tickets[key] = idx
	t.mu.Unlock()

	for _, s := range expired {
		s.release()
	}

	return key, expires
}

func (t *Tickets) Redeem(key proto.Key, subprotocol string) (Scope, proto.RejectReason) {
	t.mu.Lock()
	idx, ok := t.tickets[key]
	if !ok {
		t.mu.Unlock()

		return Scope{}, proto.RejectTicket
	}

	slot := t.slots[idx]
	delete(t.tickets, key)
	t.unlinkAndFreeLocked(idx)
	t.mu.Unlock()

	switch {
	case time.Now().After(slot.expires):
		slot.scope.release()

		return Scope{}, proto.RejectTicket
	case slot.scope.Subprotocol != subprotocol:
		slot.scope.release()

		return Scope{}, proto.RejectSubprotocol
	}

	return slot.scope, proto.RejectNone
}

func (t *Tickets) unlinkAndFreeLocked(idx int) {
	prev := t.slots[idx].prev
	next := t.slots[idx].next

	if prev != noSlot {
		t.slots[prev].next = next
	} else {
		t.head = next
	}

	if next != noSlot {
		t.slots[next].prev = prev
	} else {
		t.tail = prev
	}

	t.slots[idx] = ticketSlot{prev: noSlot, next: t.free}
	t.free = idx
}

func (s Scope) release() {
	if s.Release != nil {
		s.Release()
	}
}
