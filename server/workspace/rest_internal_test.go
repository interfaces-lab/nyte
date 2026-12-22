package workspace

import (
	"testing"
	"testing/synctest"
	"time"
)

func resting(pause time.Duration) *repository {
	return &repository{woken: make(chan struct{}), looked: make(chan struct{}), stale: true, pause: pause, rested: time.Now().Add(pause)}
}

func (r *repository) finished(stale bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stale, r.rested = stale, time.Now().Add(r.pause)
	wakeChan(&r.looked)
}

func watchers(t *testing.T, r *repository, count int) <-chan time.Duration {
	t.Helper()
	began, rested := time.Now(), make(chan time.Duration, count)
	for range count {
		go func() {
			if err := r.rest(t.Context()); err != nil {
				t.Error(err)
			}
			rested <- time.Since(began)
		}()
	}
	return rested
}

func TestWatchersDueTogetherSendOneToLook(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		r := resting(8 * time.Second)
		rested := watchers(t, r, 2)
		if after := <-rested; after != 8*time.Second {
			t.Errorf("the first watcher rested %v, want 8s", after)
		}
		time.Sleep(2 * time.Second)
		r.finished(true)
		if after := <-rested; after != 18*time.Second {
			t.Errorf("the second watcher rested %v, want the 8s after the look the first made, which ended at 10s", after)
		}
	})
}

func TestALookTheOwnerAskedForEndsARestOnlyWhenNothingChangedDuringIt(t *testing.T) {
	t.Parallel()
	for _, stale := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			r := resting(8 * time.Second)
			rested := watchers(t, r, 1)
			time.Sleep(3 * time.Second)
			r.finished(stale)
			want := 3 * time.Second
			if stale {
				want = 11 * time.Second
			}
			if after := <-rested; after != want {
				t.Errorf("with a change during the look %v, the watcher rested %v, want %v", stale, after, want)
			}
		})
	}
}
