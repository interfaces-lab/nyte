package poll

import (
	"context"
	"reflect"
	"sync"
	"time"
)

type Group[K comparable, V any] struct {
	look  func(ctx context.Context, key K) (V, error)
	pause func(changed bool, last time.Duration) time.Duration
	wake  func() (<-chan struct{}, func())
	equal func(a, b V) bool

	mu    sync.Mutex
	feeds map[K]*feed[V]
}

type feed[V any] struct {
	watchers int
	stop     context.CancelFunc
	done     chan struct{}
	kick     chan struct{}

	looks    uint64
	needLook uint64
	rev      uint64
	value    V
	err      error
	woken    chan struct{}
}

func New[K comparable, V any](look func(ctx context.Context, key K) (V, error), pause func(changed bool, last time.Duration) time.Duration) *Group[K, V] {
	return &Group[K, V]{look: look, pause: pause, feeds: map[K]*feed[V]{}}
}

func (g *Group[K, V]) Wake(watch func() (<-chan struct{}, func())) *Group[K, V] {
	g.wake = watch

	return g
}

func (g *Group[K, V]) Equal(same func(a, b V) bool) *Group[K, V] {
	g.equal = same

	return g
}

func (g *Group[K, V]) same(a, b V) bool {
	if g.equal != nil {
		return g.equal(a, b)
	}

	return reflect.DeepEqual(a, b)
}

func (g *Group[K, V]) Watch(ctx context.Context, key K, emit func(V) error) error {
	f, want := g.join(key)
	defer g.leave(key, f)

	var (
		sent    V
		sentRev uint64
		have    bool
	)

	for {
		g.mu.Lock()
		looks, rev, value, err, woken := f.looks, f.rev, f.value, f.err, f.woken
		g.mu.Unlock()

		if looks >= want {
			if err != nil {
				return err
			}

			if !have || rev == sentRev+1 || (rev != sentRev && !g.same(sent, value)) {
				if emitErr := emit(value); emitErr != nil {
					return emitErr
				}

				sent, sentRev, have = value, rev, true
			} else if rev != sentRev {
				sentRev = rev
			}
		}

		select {
		case <-woken:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func (g *Group[K, V]) Kick() {
	g.mu.Lock()
	defer g.mu.Unlock()

	for _, f := range g.feeds {
		f.nudge()
	}
}

func (g *Group[K, V]) join(key K) (*feed[V], uint64) {
	g.mu.Lock()
	defer g.mu.Unlock()

	f, ok := g.feeds[key]
	if !ok {
		looking, stop := context.WithCancel(context.Background()) //nolint:gosec // G118: leave calls stop once the last watcher has gone.
		f = &feed[V]{stop: stop, done: make(chan struct{}), kick: make(chan struct{}, 1), woken: make(chan struct{})}
		g.feeds[key] = f

		go g.run(looking, key, f)
	} else {
		f.nudge()
	}

	f.watchers++
	want := f.looks + 1
	f.needLook = max(f.needLook, want)

	return f, want
}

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

func (f *feed[V]) nudge() {
	select {
	case f.kick <- struct{}{}:
	default:
	}
}

func (g *Group[K, V]) run(ctx context.Context, key K, f *feed[V]) {
	defer close(f.done)

	var woke <-chan struct{}
	if g.wake != nil {
		var forget func()
		woke, forget = g.wake()

		defer forget()
	}

	var (
		last     V
		haveLast bool
		pause    time.Duration
		timer    *time.Timer
	)

	defer func() {
		if timer != nil {
			timer.Stop()
		}
	}()

	for ctx.Err() == nil {
		value, err := g.look(ctx, key)
		if ctx.Err() != nil {
			return
		}

		changed := err != nil || !haveLast || !g.same(last, value)
		if err == nil {
			last, haveLast = value, true
		} else {
			haveLast = false
		}

		g.mu.Lock()
		f.looks++

		if changed {
			f.rev++
			f.value, f.err = value, err
		}

		if changed || f.looks <= f.needLook {
			close(f.woken)
			f.woken = make(chan struct{})
		}

		g.mu.Unlock()

		pause = g.pause(changed, pause)

		if timer == nil {
			timer = time.NewTimer(pause)
		} else {
			timer.Reset(pause)
		}

		select {
		case <-ctx.Done():
			return
		case <-f.kick:
			timer.Stop()
		case <-woke:
			timer.Stop()
		case <-timer.C:
		}
	}
}
