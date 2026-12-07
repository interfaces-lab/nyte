package data

import (
	"context"
	"sync"
	"time"
)

// tickets are the streams issued and not yet opened. Every ticket lives as
// long as every other, so the order they were issued in is the order they
// expire in, and issuing one drops the ones that have expired from the front.
type tickets struct {
	ttl time.Duration

	mu     sync.Mutex
	open   map[Ticket]issued
	issued []Ticket
}

type issued struct {
	owner   context.Context
	handle  Handler
	expires time.Time
}

func (t *tickets) issue(owner context.Context, handle Handler) (Ticket, time.Time) {
	now := time.Now()
	ticket, expires := newTicket(), now.Add(t.ttl)

	t.mu.Lock()
	defer t.mu.Unlock()

	for len(t.issued) > 0 {
		oldest, ok := t.open[t.issued[0]]
		if ok && !now.After(oldest.expires) {
			break
		}

		delete(t.open, t.issued[0])
		t.issued = t.issued[1:]
	}

	t.open[ticket] = issued{owner: owner, handle: handle, expires: expires}
	t.issued = append(t.issued, ticket)

	return ticket, expires
}

// redeem hands out a ticket's stream and its owner once, and only before it
// expires and while its owner lasts.
func (t *tickets) redeem(ticket Ticket) (Handler, context.Context, bool) {
	t.mu.Lock()
	found, ok := t.open[ticket]
	delete(t.open, ticket)
	t.mu.Unlock()

	if !ok || time.Now().After(found.expires) || found.owner.Err() != nil {
		return nil, nil, false
	}

	return found.handle, found.owner, true
}
