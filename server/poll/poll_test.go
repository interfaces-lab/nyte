package poll_test

import (
	"context"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/poll"
)

func TestEveryWatcherOfAKeySharesOnePoller(t *testing.T) {
	t.Parallel()

	var looking, most, looks atomic.Int64

	group := poll.New(func(context.Context, string) (int64, error) {
		now := looking.Add(1)

		for seen := most.Load(); now > seen && !most.CompareAndSwap(seen, now); seen = most.Load() {
		}

		defer looking.Add(-1)

		time.Sleep(time.Millisecond)

		return looks.Add(1), nil
	}, func(bool, time.Duration) time.Duration { return time.Millisecond })

	ctx, stop := context.WithCancel(t.Context())

	var watchers, sent sync.WaitGroup

	for range 8 {
		sent.Add(1)

		watchers.Go(func() {
			first := sync.OnceFunc(sent.Done)

			_ = group.Watch(ctx, "key", func(int64) error {
				first()

				return nil
			})
		})
	}

	sent.Wait()
	stop()
	watchers.Wait()

	if most.Load() != 1 {
		t.Errorf("%d looks ran at once for one key, want one poller", most.Load())
	}
}

func TestPollerStopsAndForgetsItsWakeWhenTheLastWatcherLeaves(t *testing.T) {
	t.Parallel()

	var (
		looks     atomic.Int64
		started   atomic.Int64
		forgotten atomic.Int64
		wakeMu    sync.Mutex
		wake      chan struct{}
	)

	group := poll.New(func(context.Context, string) (int64, error) {
		return looks.Add(1), nil
	}, func(bool, time.Duration) time.Duration { return time.Hour }).Wake(func() (<-chan struct{}, func()) {
		ch := make(chan struct{}, 1)

		wakeMu.Lock()
		wake = ch
		wakeMu.Unlock()

		started.Add(1)

		return ch, func() { forgotten.Add(1) }
	})

	nudgeWake := func() {
		wakeMu.Lock()
		ch := wake
		wakeMu.Unlock()

		select {
		case ch <- struct{}{}:
		default:
		}
	}

	open := func() (<-chan int64, func()) {
		ctx, cancel := context.WithCancel(t.Context())
		values := make(chan int64, 4)
		done := make(chan struct{})

		go func() {
			defer close(done)

			_ = group.Watch(ctx, "key", func(v int64) error {
				select {
				case values <- v:
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			})
		}()

		return values, func() {
			cancel()
			<-done
		}
	}

	await := func(ch <-chan int64, want int64) {
		t.Helper()

		timeout := time.NewTimer(5 * time.Second)
		defer timeout.Stop()

		for {
			select {
			case got := <-ch:
				if got >= want {
					return
				}
			case <-timeout.C:
				t.Fatalf("timed out waiting for value >= %d", want)
			}
		}
	}

	v1, stop1 := open()
	await(v1, 1)

	v2, stop2 := open()
	await(v2, 2)

	if started.Load() != 1 {
		t.Fatalf("wake subscribed %d times for two watchers, want 1", started.Load())
	}

	next := looks.Load() + 1
	nudgeWake()
	await(v1, next)
	await(v2, next)

	stop1()

	if forgotten.Load() != 0 {
		t.Fatal("wake forgotten while a watcher remained")
	}

	next = looks.Load() + 1
	nudgeWake()
	await(v2, next)

	stop2()

	if forgotten.Load() != 1 {
		t.Fatalf("wake forgotten %d times once idle, want 1", forgotten.Load())
	}

	idleLooks := looks.Load()
	group.Kick()

	if looks.Load() != idleLooks {
		t.Fatalf("Kick ran a look while idle: got %d, want %d", looks.Load(), idleLooks)
	}

	v3, stop3 := open()
	await(v3, idleLooks+1)

	if started.Load() != 2 {
		t.Fatalf("wake subscribed %d times after restart, want 2", started.Load())
	}

	stop3()

	if forgotten.Load() != 2 {
		t.Fatalf("wake forgotten %d times after second idle, want 2", forgotten.Load())
	}
}

func TestEqualSkipsUnchangedTicksAndDeliversToLateJoiner(t *testing.T) {
	t.Parallel()

	var (
		mu       sync.Mutex
		current  = []string{"a"}
		looks    atomic.Int64
		compared atomic.Int64
		looked   = make(chan struct{}, 16)
	)

	group := poll.New(func(context.Context, string) ([]string, error) {
		mu.Lock()
		out := slices.Clone(current)
		mu.Unlock()

		looks.Add(1)

		select {
		case looked <- struct{}{}:
		default:
		}

		return out, nil
	}, func(bool, time.Duration) time.Duration { return time.Hour }).Equal(func(a, b []string) bool {
		compared.Add(1)

		return slices.Equal(a, b)
	})

	open := func() (<-chan []string, func()) {
		ctx, cancel := context.WithCancel(t.Context())
		events := make(chan []string, 8)
		done := make(chan struct{})

		go func() {
			defer close(done)

			_ = group.Watch(ctx, "key", func(v []string) error {
				select {
				case events <- v:
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			})
		}()

		return events, func() {
			cancel()
			<-done
		}
	}

	await := func(ch <-chan []string, want []string) {
		t.Helper()

		timeout := time.NewTimer(5 * time.Second)
		defer timeout.Stop()

		select {
		case got := <-ch:
			if !slices.Equal(got, want) {
				t.Fatalf("got %v, want %v", got, want)
			}
		case <-timeout.C:
			t.Fatalf("timed out waiting for %v", want)
		}
	}

	v1, stop1 := open()
	defer stop1()

	await(v1, []string{"a"})
	<-looked

	for range 3 {
		group.Kick()
		<-looked
	}

	if compared.Load() < 3 {
		t.Fatalf("Equal was called %d times across unchanged kicks, want >= 3", compared.Load())
	}

	v2, stop2 := open()
	defer stop2()

	await(v2, []string{"a"})

	mu.Lock()
	current = []string{"a", "b"}
	mu.Unlock()

	group.Kick()
	await(v1, []string{"a", "b"})
	await(v2, []string{"a", "b"})
}
