package store

import (
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

type Follower struct {
	// C wakes the follower: there is something for Changed to say.
	C <-chan struct{}

	wake    chan struct{}
	changed map[id.Chat]Growth
	of      *followers
}

// Growth is what changed on the row of a chat whose agent only went on: when,
// and that it is unread. Anything else that changed leaves it zero, and the row
// has to be read.
type Growth struct {
	Sequence Sequence
	At       time.Time
}

type followers struct {
	mu  sync.Mutex
	all map[*Follower]struct{}
}

func (f *followers) add(changed map[id.Chat]Growth) (*Follower, func()) {
	wake := make(chan struct{}, 1)
	added := &Follower{C: wake, wake: wake, changed: changed, of: f}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.all == nil {
		f.all = map[*Follower]struct{}{}
	}
	f.all[added] = struct{}{}
	return added, func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		delete(f.all, added)
	}
}

func (f *followers) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.all)
}

func (f *followers) wake(rows map[id.Chat]Growth) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for follower := range f.all {
		if follower.changed != nil {
			for chat, grew := range rows {
				before, waits := follower.changed[chat]
				if !waits || grew == (Growth{}) || before != (Growth{}) && before.Sequence < grew.Sequence {
					follower.changed[chat] = grew
				}
			}
		}
		select {
		case follower.wake <- struct{}{}:
		default:
		}
	}
}

func (f *Follower) Changed() map[id.Chat]Growth {
	f.of.mu.Lock()
	defer f.of.mu.Unlock()
	changed := f.changed
	f.changed = map[id.Chat]Growth{}
	return changed
}
