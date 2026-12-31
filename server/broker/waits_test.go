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

func (parent *turn) waitForAgent(tool string) (*nytetest.Stream, *turn) {
	parent.t.Helper()
	var waited *nytetest.Stream
	var child *turn
	if tool == "await" {
		_, child = parent.delegates("look around")
		waited = parent.uses(tool, params{"chat": child.Chat})
	} else {
		waited = parent.uses(tool, params{"task": "look around"})
		child = parent.next()
	}
	parent.owner.Watch("turns.watch", params{"chat": parent.Chat}).Until(func(j *nytetest.JSON) bool {
		return strings.HasPrefix(waitingOn(j, parent.ID), child.Chat+" ")
	})
	return waited, child
}

func TestAnOwnersSteerEndsARunsWaitOnASubagent(t *testing.T) {
	t.Parallel()
	const steer = "also check the palette"

	for _, when := range []string{"delegate", "await", "before delegate"} {
		t.Run(when, func(t *testing.T) {
			t.Parallel()
			parent := connect(t).start("go", nil)
			var waited *nytetest.Stream
			var child *turn
			if when == "before delegate" {
				parent.makes(enginetest.ToolCall("c1", "delegate", params{"task": "work it out"}))
				parent.steers(parent.Chat, steer)
				waited, child = parent.call(), parent.next()
			} else {
				waited, child = parent.waitForAgent(when)
				parent.steers(parent.Chat, steer)
			}

			waited.End().JSON().Equals("entry.message.outcome", "ok").
				Equals("entry.message.parts.0.text", child.Chat+" is still working. Its report will arrive as a message.")
			parent.takeSteer(steer)
			parent.answersBefore(child)
		})
	}
}

func TestOnlyTheOwnersSteerEndsAWaitOnASubagent(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	behind, other := parent.delegates("go on alone")
	waited, child := parent.waitForAgent("delegate")

	other.Reply("done in the background")
	other.Finish()
	r.owner.Call("chats.send", params{"chat": parent.Chat, "id": nytetest.NewID("entry"), "text": "later", "delivery": "queue"}).AssertOK()
	if seen := parent.read(); len(seen.Inbox) != 2 || seen.Inbox[0].From != behind {
		t.Fatalf("the parent's inbox holds %+v, want the other subagent's report and the queued message", seen.Inbox)
	}

	child.Reply("the report")
	child.Finish()
	waited.End().JSON().Equals("entry.message.outcome", "ok").Equals("entry.message.parts.0.text", "the report")
}

func TestAHeldSteerDoesNotInterruptAWaitOnRetry(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	r.steers(parent.Chat, "later")
	parent.Call("runs.finish", params{"error": "no quota", "failure": "quota"}).AssertOK()
	parent.End().AssertOK()
	r.owner.Call("runs.retry", params{"chat": parent.Chat, "run": parent.ID}).AssertOK()
	retry := r.next()
	waited, child := retry.waitForAgent("delegate")
	child.Reply("the report")
	child.Finish()

	waited.End().JSON().Equals("entry.message.parts.0.text", "the report")
	r.owner.Call("chats.read", params{"chat": retry.Chat}).JSON().
		Equals("chat.held", true).Count("inbox", 1).Equals("inbox.0.text", "later")
}

func TestCancelingAWaitEndsOnlyTheToolCall(t *testing.T) {
	t.Parallel()

	for _, tool := range []string{"delegate", "await"} {
		t.Run(tool, func(t *testing.T) {
			t.Parallel()
			parent := connect(t).start("go", nil)
			waited, child := parent.waitForAgent(tool)
			waited.Cancel()
			parent.owner.Watch("turns.watch", params{"chat": parent.Chat}).Until(func(j *nytetest.JSON) bool {
				return waitingOn(j, parent.ID) == ""
			})
			parent.steers(parent.Chat, "can we talk?")
			parent.Call("runs.wait", params{}).AssertOK()
			got := parent.takeSteer("can we talk?")
			if got.Name != tool || got.Outcome != "error" || !strings.Contains(got.text(), child.Chat) {
				t.Errorf("the canceled wait recorded %s %q, want a tool error naming %s", got.Outcome, got.text(), child.Chat)
			}
			parent.answersBefore(child)
		})
	}
}

func (parent *turn) takeSteer(steer string) message {
	parent.t.Helper()
	taken := parent.Call("runs.take", params{"after": parent.String("run.input")}).Decode[entriesResult]("").Entries
	if len(taken) < 2 {
		parent.t.Fatalf("runs.take returned %+v, want the tool result and the owner's steer", taken)
	}
	if last := taken[len(taken)-1].Message; last.Role != "user" || last.From != "" || last.text() != steer {
		parent.t.Fatalf("runs.take ended with %+v, want the owner's steer", last)
	}
	return taken[len(taken)-2].Message
}

func (parent *turn) answersBefore(child *turn) {
	parent.t.Helper()
	reply := parent.Reply("yes")
	child.Reply("the report")
	child.Finish()
	parent.Call("runs.take", params{"after": reply}).JSON().Count("entries", 1).
		Equals("entries.0.message.role", "user").Equals("entries.0.message.from", child.Chat).
		Equals("entries.0.message.parts.0.text", "the report")
	if count := reports(parent.read(), child.Chat); count != 1 {
		parent.t.Errorf("the parent holds %d reports from the subagent, want 1", count)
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
