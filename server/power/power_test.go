package power_test

import (
	"context"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/power"
)

func TestWatchingLetsGoOfTheMachineWhenTheContextEnds(t *testing.T) {
	t.Parallel()

	for range 3 {
		ctx, stop := context.WithCancel(t.Context())
		done := make(chan error, 1)

		go func() { done <- power.Watch(ctx, func() {}, func() {}) }()

		stop()

		if err := <-done; err != nil {
			t.Fatalf("watching for sleep failed: %v", err)
		}
	}
}

func TestConcurrentWatchesTearDownCleanly(t *testing.T) {
	t.Parallel()

	errs := make(chan error, 8)

	var wg sync.WaitGroup

	for range 8 {
		wg.Go(func() {
			ctx, stop := context.WithCancel(t.Context())
			done := make(chan error, 1)

			go func() { done <- power.Watch(ctx, func() {}, func() {}) }()

			stop()
			errs <- <-done
		})
	}

	wg.Wait()
	close(errs)

	for err := range errs {
		if err != nil {
			t.Errorf("concurrent watch failed: %v", err)
		}
	}
}

func TestOnlineLetsGoOfThePathMonitorWhenTheContextEnds(t *testing.T) {
	t.Parallel()

	for range 3 {
		ctx, stop := context.WithCancel(t.Context())
		stop()
		power.Online(ctx)
	}
}
