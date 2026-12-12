package power_test

import (
	"context"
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

func TestOnlineLetsGoOfThePathMonitorWhenTheContextEnds(t *testing.T) {
	t.Parallel()

	for range 3 {
		ctx, stop := context.WithCancel(t.Context())
		stop()
		power.Online(ctx)
	}
}
