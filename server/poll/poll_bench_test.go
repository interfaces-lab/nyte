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

type benchItem struct {
	ID      string
	Path    string
	Name    string
	Pinned  bool
	Exists  bool
	Git     bool
	Main    string
	Trusted bool
	Chats   int
}

type benchState struct {
	Items []benchItem
}

func makeBenchState(n, seq int) benchState {
	items := make([]benchItem, n)
	for i := range n {
		items[i] = benchItem{
			ID:      "workspace_01960000-0000-7000-8000-000000000000",
			Path:    "/Users/dev/project/sub",
			Name:    "project",
			Exists:  true,
			Git:     true,
			Main:    "/Users/dev/project",
			Trusted: true,
			Chats:   seq + i,
		}
	}

	return benchState{Items: items}
}

func benchStateEqual(a, b benchState) bool {
	return slices.Equal(a.Items, b.Items)
}

func benchmarkSteadyTick(b *testing.B, equal func(a, b benchState) bool) {
	b.Helper()

	steady := [2]benchState{makeBenchState(20, 1), makeBenchState(20, 1)}
	step := make(chan struct{})
	var (
		gated atomic.Bool
		tick  atomic.Uint64
	)

	group := poll.New(func(ctx context.Context, _ struct{}) (benchState, error) {
		if gated.Load() {
			select {
			case <-step:
			case <-ctx.Done():
				return benchState{}, ctx.Err()
			}
		}

		return steady[tick.Add(1)%2], nil
	}, func(bool, time.Duration) time.Duration { return time.Nanosecond })

	if equal != nil {
		group.Equal(equal)
	}

	ctx, cancel := context.WithCancel(b.Context())
	var ready, done sync.WaitGroup

	for range 4 {
		ready.Add(1)
		done.Go(func() {
			first := sync.OnceFunc(ready.Done)
			_ = group.Watch(ctx, struct{}{}, func(benchState) error {
				first()

				return nil
			})
		})
	}

	ready.Wait()
	gated.Store(true)
	step <- struct{}{}
	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		step <- struct{}{}
	}

	b.StopTimer()
	cancel()
	done.Wait()
}

func benchmarkWatch(b *testing.B, equal func(a, b benchState) bool) {
	b.Helper()

	states := [2]benchState{makeBenchState(20, 1), makeBenchState(20, 2)}
	var seq atomic.Int64
	emitted := make(chan struct{}, 4)

	group := poll.New(func(context.Context, struct{}) (benchState, error) {
		return states[seq.Load()%2], nil
	}, func(bool, time.Duration) time.Duration { return time.Hour })

	if equal != nil {
		group.Equal(equal)
	}

	ctx, cancel := context.WithCancel(b.Context())
	var done sync.WaitGroup

	for range 4 {
		done.Go(func() {
			_ = group.Watch(ctx, struct{}{}, func(benchState) error {
				emitted <- struct{}{}

				return nil
			})
		})
	}

	for range 4 {
		<-emitted
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		seq.Add(1)
		group.Kick()

		for range 4 {
			<-emitted
		}
	}

	b.StopTimer()
	cancel()
	done.Wait()
}

func BenchmarkPollSteadyTick(b *testing.B) {
	benchmarkSteadyTick(b, nil)
}

func BenchmarkPollSteadyTickEqual(b *testing.B) {
	benchmarkSteadyTick(b, benchStateEqual)
}

func BenchmarkPollWatch(b *testing.B) {
	benchmarkWatch(b, nil)
}

func BenchmarkPollWatchEqual(b *testing.B) {
	benchmarkWatch(b, benchStateEqual)
}
