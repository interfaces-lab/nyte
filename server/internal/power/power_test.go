package power_test

import (
	"context"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/power"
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

func TestAwakeSetIsIdempotentAndReleases(t *testing.T) {
	t.Parallel()

	var awake power.Awake
	t.Cleanup(func() { _ = awake.Set(false) })

	if err := awake.Set(false); err != nil {
		t.Fatalf("releasing an unheld assertion failed: %v", err)
	}
	if err := awake.Set(true); err != nil {
		t.Fatalf("holding awake failed: %v", err)
	}
	if err := awake.Set(true); err != nil {
		t.Fatalf("holding awake a second time failed: %v", err)
	}
	if err := awake.Set(false); err != nil {
		t.Fatalf("releasing awake failed: %v", err)
	}
	if err := awake.Set(false); err != nil {
		t.Fatalf("releasing awake a second time failed: %v", err)
	}
}
