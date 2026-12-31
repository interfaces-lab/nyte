package chats_test

import (
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/chats/testdata/queue"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type waitingItem struct {
	id    string
	kind  queue.Kind
	place queue.Place
}

type queueTrace struct {
	*scene
	run    string
	input  string
	items  []waitingItem
	lease  *nytetest.Stream
	finish *nytetest.Stream
}

func TestAHeldQueueFollowsTheModel(t *testing.T) {
	t.Parallel()

	traces, err := os.ReadFile("testdata/queue/traces.txt")
	if err != nil {
		t.Fatal(err)
	}
	for line := range strings.SplitSeq(strings.TrimSpace(string(traces)), "\n") {
		t.Run(line, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			input := s.say("first", "steer")
			s.claims()
			// An answered run stays in the chat on Stop, even before the retry is claimed.
			s.call("first-call")
			s.held.Respond("first-call", "done")
			trace := queueTrace{scene: s, run: s.held.ID, input: input, items: []waitingItem{
				{s.say("later", "queue"), queue.Queue, queue.Waiting},
				{s.say("also", "steer"), queue.Steer, queue.Waiting},
			}}
			fields := strings.Fields(line)
			if len(fields) < 2 || fields[len(fields)-2] != string(queue.Deliver) {
				t.Fatalf("incomplete queue trace %q", line)
			}
			for _, action := range fields[:len(fields)-1] {
				event := queue.Event(action)
				trace.apply(event)
				trace.check(event)
			}
			got := "absent"
			for _, item := range trace.items {
				if item.kind == queue.Report {
					got = string(item.place)
				}
			}
			if report := fields[len(fields)-1]; got != report {
				t.Errorf("the Go model put the report at %s, TLA+ at %s", got, report)
			}
		})
	}
}

func (q *queueTrace) apply(event queue.Event) {
	q.t.Helper()

	switch event {
	case queue.Quota:
		q.failsFor("quota")
	case queue.Retry:
		q.retry()
	case queue.Arrive:
		q.engine.Call("runs.report", params{"chat": q.chat, "command": "make", "text": "built", "outcome": "ok"}).AssertOK()
		inbox := q.read(q.chat).Inbox
		if len(inbox) == 0 || !strings.Contains(inbox[len(inbox)-1].Text, "built") {
			q.t.Fatalf("the report did not enter the inbox: %+v", inbox)
		}
		q.items = append(q.items, waitingItem{inbox[len(inbox)-1].ID, queue.Report, queue.Waiting})
	case queue.Claim:
		q.claims()
		q.held.Equals("run.id", q.run)
	case queue.Take:
		q.held.Call("runs.take", params{"after": q.read(q.chat).Head}).AssertOK()
	case queue.Finish:
		q.lease = q.held.Watch("runs.hold", params{})
		q.lease.Next().Equals("state", "ready")
		q.finish = q.held.Watch("runs.finish", params{})
		q.held.End().AssertOK()
	case queue.Stop:
		q.stopRetry()
	case queue.Commit:
		q.lease.Cancel()
		q.finish.End().JSON().Equals("run.status", "completed")
	case queue.Deliver:
		q.deliver()
	default:
		q.t.Fatalf("unknown event %q", event)
	}
}

func (q *queueTrace) stopRetry() {
	q.t.Helper()

	stopped := q.Owner().Watch("runs.stop", params{"chat": q.chat, "run": q.run})
	if q.finish != nil {
		watch := q.Owner().Watch("turns.watch", params{"chat": q.chat})
		watch.Until(func(j *nytetest.JSON) bool { return j.String("runs.0.status") == "stopping" })
		watch.Cancel()
		q.lease.Cancel()
		q.finish.End().JSON().Equals("run.status", "stopped")
	}
	stopped.End().JSON().Missing("withdrawn")
}

func (q *queueTrace) check(event queue.Event) {
	q.t.Helper()

	seen := q.read(q.chat)
	if len(seen.Turns) == 0 || seen.Turns[0].ID != q.input || seen.Turns[0].Run != q.run {
		q.t.Fatalf("after %s the initial turn changed: %+v", event, seen.Turns)
	}
	wantRuns := 1
	if event == queue.Deliver {
		wantRuns++
	}
	if len(seen.Runs) != wantRuns || seen.Runs[0].ID != q.run || event == queue.Stop && seen.Runs[0].Status != "stopped" {
		q.t.Fatalf("after %s the chat has unexpected runs: %+v", event, seen.Runs)
	}
	var inbox, joined, next []string
	held := false
	for i := range q.items {
		item := &q.items[i]
		item.place = queue.Step(item.kind, item.place, event)
		switch item.place {
		case queue.Held, queue.Waiting:
			inbox = append(inbox, item.id)
			held = held || item.place == queue.Held
		case queue.Joined:
			joined = append(joined, item.id)
		case queue.Next:
			next = append(next, item.id)
		default:
			q.t.Fatalf("after %s the model put %s at %s", event, item.kind, item.place)
		}
	}
	if seen.Chat.Held != held || !slices.Equal(seen.WaitingIDs, inbox) {
		q.t.Fatalf("after %s the inbox is %v (held %t), want %v (held %t)", event, seen.WaitingIDs, seen.Chat.Held, inbox, held)
	}
	var inRetry, inNext []string
	for _, turn := range seen.Turns[1:] {
		if turn.Run == q.run {
			inRetry = append(inRetry, turn.ID)
		} else {
			inNext = append(inNext, turn.ID)
		}
	}
	if !slices.Equal(inRetry, joined) || !slices.Equal(inNext, next) {
		q.t.Fatalf("after %s the retry took %v and the next run took %v, want %v and %v", event, inRetry, inNext, joined, next)
	}
}
