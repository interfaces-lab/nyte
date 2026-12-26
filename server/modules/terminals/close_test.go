//go:build darwin || linux

package terminals

import (
	"context"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/store"
)

// queued waits until a goroutine that runs method waits for a mutex.
func queued(t *testing.T, method string) {
	t.Helper()

	stacks := make([]byte, 1<<20)
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); runtime.Gosched() {
		for stack := range strings.SplitSeq(string(stacks[:runtime.Stack(stacks, true)]), "\n\n") {
			if strings.Contains(stack, method) && strings.Contains(stack, "sync.(*Mutex).Lock") {
				return
			}
		}
	}
	t.Fatalf("%s never waited for the mutex", method)
}

func TestCloseLetsATerminalFinishItsReport(t *testing.T) {
	t.Parallel()

	terms := New(nil, nil, nil, "", agentenv.Env{}, nil)
	term := &terminal{}

	terms.mutation.Lock()

	closed := make(chan struct{})
	go func() {
		_ = terms.Close()
		close(closed)
	}()
	queued(t, "(*Terminals).Close")

	terms.running.Go(func() { terms.settle(term, nil, &store.Resume{Argv: []string{"claude"}, Dir: "/"}) })
	queued(t, "(*Terminals).settle")
	terms.mutation.Unlock()

	select {
	case <-closed:
	case <-time.After(10 * time.Second):
		t.Fatal("Close waits for a terminal that waits for Close")
	}

	if _, err := terms.launch(t.Context(), Terminal{}, "/", "/usr/bin/true", nil); err == nil {
		t.Error("a terminal started after Close")
	}
}

func TestAStatusAfterARerunIsShownWhenTheWaitEnds(t *testing.T) {
	t.Parallel()

	records, err := activity.New(activity.Options{
		Steer:   func(context.Context, id.Chat, string, string) error { return nil },
		Wake:    func(id.Chat) {},
		Blocked: func(id.Chat) {},
	})
	if err != nil {
		t.Fatal(err)
	}

	terms := New(nil, nil, records, "this server", agentenv.Env{}, nil)
	before := &terminal{alerts: newAlerts()}
	after := &terminal{alerts: before.alerts}
	after.status.apply(statusReport{record: statusRecord{state: activity.StateDone, title: "Deploy"}})

	terms.alert(before)
	terms.alert(before)
	before.alerts.follow(after)
	terms.alert(after)

	showing(t, before.alerts, 1)

	terms.changeStatus(after, func(s *statusSet) { s.keep(func(statusRecord) bool { return false }) })
	showing(t, before.alerts, 0)
}

func showing(t *testing.T, a *alerts, want int) {
	t.Helper()

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(alertEvery / 10) {
		a.mu.Lock()
		shown := len(a.shown)
		a.mu.Unlock()

		if shown == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d of the program's records are shown, want %d", shown, want)
		}
	}
}
