// Package poll shares one poller per key among everyone watching that key.
package poll

import (
	"context"
	"reflect"
	"sync"
	"time"
)

// Group polls a value per key while someone watches the key. Watchers of the
// same key share one poller, which runs from the first Watch until the last
// one returns, and each is sent the value whenever it changes. Values are
// compared with reflect.DeepEqual. A Group is safe for concurrent use once
// Wake, if used, has been called.
type Group[K comparable, V any] struct {
	look  func(ctx context.Context, key K) (V, error)
	pause func(changed bool, last time.Duration) time.Duration
	wake  func() (<-chan struct{}, func())

	mu    sync.Mutex
	feeds map[K]*feed[V]
}

// feed is one key's poller and what it last read. Group.mu guards it.
type feed[V any] struct {
	watchers int
	stop     context.CancelFunc
	done     chan struct{}
	kick     chan struct{}

	// began and looks count the looks started and finished. A watcher
	// waits for a look that began after it joined, so it never gets a value
	// read before a write that finished before it called Watch. needLook is
	// the latest look a watcher waits for. Looks up to it wake the watchers
	// even when the value hasn't changed.
	began    uint64
	looks    uint64
	needLook uint64
	// version counts the times value or err changed.
	version uint64
	value   V
	err     error
	woken   chan struct{}
}

// New returns a Group that reads a key's value with look. After each look it
// waits pause(changed, last) before the next one, where changed says whether
// the value changed and last is the previous pause, zero before the first.
// The ctx look gets ends when the last watcher of the key leaves.
func New[K comparable, V any](look func(ctx context.Context, key K) (V, error), pause func(changed bool, last time.Duration) time.Duration) *Group[K, V] {
	return &Group[K, V]{look: look, pause: pause, feeds: map[K]*feed[V]{}}
}

// Wake has each poller also look as soon as a channel from watch fires,
// without waiting out its pause. A poller calls watch when it starts, and the
// function watch returns when it stops. Call Wake before the first Watch.
// Wake returns g.
func (g *Group[K, V]) Wake(watch func() (<-chan struct{}, func())) *Group[K, V] {
	g.wake = watch

	return g
}

// Watch sends key's value to emit from a look made after Watch was called,
// and again each time it changes, until ctx ends, emit fails or a look fails.
// It returns ctx's error, emit's error or the look's error.
func (g *Group[K, V]) Watch(ctx context.Context, key K, emit func(V) error) error {
	f, want := g.join(key)
	defer g.leave(key, f)

	var sent uint64
	for {
		g.mu.Lock()
		looks, version, value, err, woken := f.looks, f.version, f.value, f.err, f.woken
		g.mu.Unlock()

		if looks >= want {
			if err != nil {
				return err
			}
			if version != sent {
				if err := emit(value); err != nil {
					return err
				}
				sent = version
			}
		}

		select {
		case <-woken:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// Kick has every poller look again now, without waiting out its pause.
func (g *Group[K, V]) Kick() {
	g.mu.Lock()
	defer g.mu.Unlock()

	for _, f := range g.feeds {
		f.nudge()
	}
}

// join adds a watcher to key's feed, starting its poller when it is the
// first. It returns the feed and the look the watcher must wait for.
func (g *Group[K, V]) join(key K) (*feed[V], uint64) {
	g.mu.Lock()
	defer g.mu.Unlock()

	f, ok := g.feeds[key]
	if !ok {
		ctx, stop := context.WithCancel(context.Background()) //nolint:gosec // G118: leave calls stop once the last watcher has gone.
		f = &feed[V]{stop: stop, done: make(chan struct{}), kick: make(chan struct{}, 1), woken: make(chan struct{})}
		g.feeds[key] = f

		go g.run(ctx, key, f)
	} else {
		f.nudge()
	}

	f.watchers++
	want := f.began + 1
	f.needLook = max(f.needLook, want)

	return f, want
}

// leave removes a watcher from f. The last one to leave stops the poller and
// waits for it to return.
func (g *Group[K, V]) leave(key K, f *feed[V]) {
	g.mu.Lock()
	f.watchers--

	last := f.watchers == 0
	if last {
		delete(g.feeds, key)
		f.stop()
	}

	g.mu.Unlock()

	if last {
		<-f.done
	}
}

// nudge has f's poller look again without waiting out its pause.
func (f *feed[V]) nudge() {
	select {
	case f.kick <- struct{}{}:
	default:
	}
}

// run is key's poller. It looks, records a changed value and wakes the
// watchers, then waits out the pause, a nudge or a wake, until ctx ends.
func (g *Group[K, V]) run(ctx context.Context, key K, f *feed[V]) {
	defer close(f.done)

	var woke <-chan struct{}
	if g.wake != nil {
		var forget func()
		woke, forget = g.wake()

		defer forget()
	}

	var pause time.Duration
	timer := time.NewTimer(0)
	timer.Stop()
	defer timer.Stop()

	for ctx.Err() == nil {
		g.mu.Lock()
		f.began++
		g.mu.Unlock()
		value, err := g.look(ctx, key)
		if ctx.Err() != nil {
			return
		}

		g.mu.Lock()
		f.looks++
		changed := err != nil || f.err != nil || f.version == 0 || !reflect.DeepEqual(f.value, value)
		if changed {
			f.version++
			f.value, f.err = value, err
		}
		if changed || f.looks <= f.needLook {
			close(f.woken)
			f.woken = make(chan struct{})
		}
		g.mu.Unlock()

		pause = g.pause(changed, pause)
		timer.Reset(pause)

		select {
		case <-ctx.Done():
			return
		case <-f.kick:
		case <-woke:
		case <-timer.C:
		}
		timer.Stop()
	}
}

// Watchers returns how many Watch calls are running, over every key.
func (g *Group[K, V]) Watchers() int {
	g.mu.Lock()
	defer g.mu.Unlock()

	n := 0
	for _, f := range g.feeds {
		n += f.watchers
	}
	return n
}
