package broker_test

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func (s *session) steers(chat, text string) {
	s.t.Helper()
	s.owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": text}).AssertOK()
}

func (c *turn) waitsOn(child string) {
	c.t.Helper()
	c.owner.Watch("turns.watch", params{"chat": c.Chat}).Until(func(j *nytetest.JSON) bool {
		return strings.HasPrefix(waitingOn(j, c.ID), child+" ")
	})
}

func TestAnOwnersSteerEndsARunsWaitOnASubagent(t *testing.T) {
	t.Parallel()
	const steer = "also check the palette"

	cases := []struct {
		name    string
		steered func(parent *turn) (*nytetest.Stream, *turn)
	}{
		{name: "a delegate call that waits", steered: func(parent *turn) (*nytetest.Stream, *turn) {
			waited := parent.uses("delegate", params{"task": "work it out"})
			child := parent.next()
			parent.waitsOn(child.Chat)
			parent.steers(parent.Chat, steer)
			return waited, child
		}},
		{name: "an await", steered: func(parent *turn) (*nytetest.Stream, *turn) {
			_, child := parent.delegates("work it out")
			waited := parent.uses("await", params{"chat": child.Chat})
			parent.waitsOn(child.Chat)
			parent.steers(parent.Chat, steer)
			return waited, child
		}},
		{name: "a delegate call the model was still writing when the owner steered", steered: func(parent *turn) (*nytetest.Stream, *turn) {
			call := nytetest.NewID("call")
			parent.makes(enginetest.ToolCall(call, "delegate", params{"task": "work it out"}))
			parent.steers(parent.Chat, steer)
			return parent.callTool(call), parent.next()
		}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent := connect(t).start("go", nil)
			waited, child := c.steered(parent)

			if got := waited.End().Decode[message]("entry.message"); got.Outcome != "ok" || !strings.HasPrefix(got.text(), child.Chat+" is still working") {
				t.Fatalf("the call that waited answered %s %q, want ok saying %s is still working", got.Outcome, got.text(), child.Chat)
			}
			taken := parent.Call("runs.take", params{"after": parent.String("run.input")}).Decode[entriesResult]("").Entries
			if last := taken[len(taken)-1].Message; last.Role != "user" || last.From != "" || last.text() != steer {
				t.Errorf("runs.take ended with %+v, want the owner's steer", last)
			}
			if status := child.read().Runs[0].Status; status != "running" {
				t.Errorf("the subagent's run is %s once the steer landed, want it still running", status)
			}

			child.Reply("the report")
			child.Finish()
			taken = parent.Call("runs.take", params{"after": parent.String("run.input")}).Decode[entriesResult]("").Entries
			if last := taken[len(taken)-1].Message; last.Role != "user" || last.From != child.Chat || last.text() != "the report" {
				t.Errorf("runs.take ended with %+v, want the report from %s", last, child.Chat)
			}
			if count := reports(parent.read(), child.Chat); count != 1 {
				t.Errorf("the parent holds %d reports from the subagent it stopped waiting on, want 1", count)
			}
		})
	}
}

func TestOnlyTheOwnersSteerEndsAWaitOnASubagent(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	behind, other := parent.delegates("go on alone")
	waited := parent.uses("delegate", params{"task": "work it out"})
	child := r.next()
	parent.waitsOn(child.Chat)

	other.Reply("done in the background")
	other.Finish()
	r.owner.Call("chats.send", params{"chat": parent.Chat, "id": nytetest.NewID("entry"), "text": "later", "delivery": "queue"}).AssertOK()
	if seen := parent.read(); len(seen.Inbox) != 2 || seen.Inbox[0].From != behind {
		t.Fatalf("the parent's inbox holds %+v, want the other subagent's report and the queued message", seen.Inbox)
	}

	child.Reply("the report")
	child.Finish()
	if got := waited.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != "the report" {
		t.Errorf("the delegate call answered %s %q, want the report it waited for: a report and a queued message steer nothing", got.Outcome, got.text())
	}
}

func TestAwaitTakesAReportThatWaitsInTheInbox(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, first := parent.delegates("look around")
	first.Reply("found three files")
	first.Finish()

	if got := parent.used("await", params{"chat": child}); got.Outcome != "ok" || got.text() != "found three files" {
		t.Fatalf("await answered %q (%s), want the report", got.text(), got.Outcome)
	}
	taken := parent.Call("runs.take", params{"after": parent.String("run.input")}).Decode[entriesResult]("").Entries
	if last := taken[len(taken)-1].Message; last.Role != "tool" || reports(parent.read(), child) != 0 {
		t.Errorf("after await answered with the report, runs.take ended with %+v and the parent holds %d reports from %s; want await's result last and no report: await took it", last, reports(parent.read(), child), child)
	}
}

func TestAwaitLeavesAnEarlierReportToArrive(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, first := parent.delegates("look around")
	first.Reply("found three files")
	first.Finish()

	r.steers(child, "and the second one?")
	second := r.next()
	second.Reply("the second one is the config")
	second.Finish()

	if got := parent.used("await", params{"chat": child}); got.Outcome != "ok" || got.text() != "the second one is the config" {
		t.Fatalf("await answered %q (%s), want the run the owner asked for", got.text(), got.Outcome)
	}
	if got := reportsFrom(parent.read(), child); len(got) != 1 || got[0] != "found three files" {
		t.Errorf("the parent's inbox holds the reports %q, want the first run's: await answered with another", got)
	}
}

func TestAwaitOfABackgroundJobPointsToTheJobTool(t *testing.T) {
	t.Parallel()

	parent := connect(t).start("go", nil)
	job := parent.backgrounds("sleep 600")
	got := parent.used("await", params{"chat": job})
	want := job + " is a background job, not a subagent. Read or stop it with job, or end your turn: its result arrives as a message once it ends."
	if got.Outcome != "error" || got.text() != want {
		t.Errorf("await of a job answered %q (%s), want the error %q", got.text(), got.Outcome, want)
	}

	if got := parent.used("await", params{"chat": "soon"}); got.Outcome != "error" || !strings.Contains(got.text(), "isn't a chat ID") {
		t.Errorf("await of no ID answered %q (%s), want an error saying it isn't a chat ID", got.text(), got.Outcome)
	}
}
