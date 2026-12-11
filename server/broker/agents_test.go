package broker_test

import (
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

func (c *turn) uses(tool string, input params) *nytetest.Stream {
	c.t.Helper()
	call := nytetest.NewID("call")
	c.makes(enginetest.ToolCall(call, tool, input))
	return c.callTool(call)
}

func (c *turn) used(tool string, input params) message {
	c.t.Helper()
	return c.uses(tool, input).End().Decode[message]("entry.message")
}

var startedIn = regexp.MustCompile(`chat_[0-9a-f-]{36}`)

func (c *turn) delegates(task string) (string, *turn) {
	c.t.Helper()
	started := c.used("delegate", params{"task": task, "background": true})
	child := startedIn.FindString(started.text())
	if started.Outcome != "ok" || child == "" {
		c.t.Fatalf("delegate answered %q (%s), want the subagent's chat", started.text(), started.Outcome)
	}
	return child, c.next()
}

func reportsFrom(read chatRead, child string) []string {
	var out []string
	for _, waiting := range read.Inbox {
		if waiting.From == child {
			out = append(out, waiting.Text)
		}
	}
	return out
}

func TestSendGivesASubagentMoreWorkAndAwaitTakesItsReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, first := parent.delegates("look around")
	first.Reply("found three files")
	first.Finish()

	sent := parent.used("send", params{"chat": child, "text": "now read the second one"})
	if sent.Outcome != "ok" {
		t.Fatalf("send answered %q (%s), want ok", sent.text(), sent.Outcome)
	}

	r.owner.Call("work.list", params{"chat": parent.Chat, "turn": parent.read().Turns[0].ID}).JSON().Equals("steps.0.child", child)
	second := r.next()
	if second.Chat != child {
		t.Fatalf("the run after send is in %s, want the subagent's chat %s", second.Chat, child)
	}

	awaited := parent.uses("await", params{"chat": child})
	second.Reply("the second one is the config")
	second.Finish()

	if got := awaited.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != "the second one is the config" {
		t.Errorf("await answered %q (%s), want the second run's report", got.text(), got.Outcome)
	}
	if got := reportsFrom(parent.read(), child); len(got) != 1 || got[0] != "found three files" {
		t.Errorf("the parent's inbox holds the reports %q, want only the first: the one await took doesn't arrive again", got)
	}
}

func TestAnAwaitThatTimesOutLeavesTheReportToArriveAsAMessage(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, busy := parent.delegates("take your time")

	waited := parent.used("await", params{"chat": child, "timeout": 1})
	if waited.Outcome != "ok" || !strings.Contains(waited.text(), "still working") {
		t.Errorf("await answered %q (%s), want ok saying it is still working", waited.text(), waited.Outcome)
	}

	busy.Reply("done at last")
	busy.Finish()
	if got := reportsFrom(parent.read(), child); len(got) != 1 || got[0] != "done at last" {
		t.Errorf("the parent's inbox holds the reports %q, want the report that arrived after the await gave up", got)
	}
}

func TestStopEndsASubagentsRunWithoutAReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, _ := parent.delegates("run forever")

	stopped := parent.used("stop", params{"chat": child})
	if stopped.Outcome != "ok" {
		t.Fatalf("stop answered %q (%s), want ok", stopped.text(), stopped.Outcome)
	}

	read := r.owner.Call("chats.read", params{"chat": child}).Decode[chatRead]("")
	if last := read.Runs[len(read.Runs)-1]; last.Status != "stopped" {
		t.Errorf("the subagent's run is %s once stop answered, want stopped", last.Status)
	}
	if got := reportsFrom(parent.read(), child); len(got) != 0 {
		t.Errorf("the parent's inbox holds the reports %q from a subagent it stopped, want none", got)
	}
}

func TestReadAgentShowsTheSubagentsTranscript(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, busy := parent.delegates("count the files")
	busy.Reply("there are 42 files")

	got := parent.used("read_agent", params{"chat": child})
	if got.Outcome != "ok" || !strings.Contains(got.text(), "count the files") || !strings.Contains(got.text(), "there are 42 files") {
		t.Errorf("read_agent answered %q (%s), want the task and what the subagent said", got.text(), got.Outcome)
	}
}

func TestAChatReachesOnlyTheSubagentsItStarted(t *testing.T) {
	t.Parallel()

	r := connect(t)
	stranger := r.start("someone else", nil)
	parent := r.start("go", nil)

	for _, tool := range []string{"send", "await", "read_agent", "stop"} {
		input := params{"chat": stranger.Chat}
		if tool == "send" {
			input["text"] = "hi"
		}
		if got := parent.used(tool, input); got.Outcome != "error" || !strings.Contains(got.text(), "isn't a subagent") {
			t.Errorf("%s on another chat answered %q (%s), want an error saying it isn't a subagent of this chat", tool, got.text(), got.Outcome)
		}
	}
}

func TestStoppingTheRunThatSentWorkStopsTheSubagent(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go", nil)
	child, busy := first.delegates("look around")
	busy.Finish()
	first.Finish()

	r.owner.Call("chats.send", params{"chat": first.Chat, "id": nytetest.NewID("entry"), "text": "again"}).AssertOK()
	later := r.next()
	later.used("send", params{"chat": child, "text": "keep going"})
	r.next()
	r.owner.Call("runs.stop", params{"chat": later.Chat, "run": later.ID}).AssertOK()

	read := r.owner.Call("chats.read", params{"chat": child}).Decode[chatRead]("")
	if last := read.Runs[len(read.Runs)-1]; last.Status != "stopped" {
		t.Errorf("the subagent's run is %s once the run that sent it work stopped, want stopped", last.Status)
	}
}

func TestAwaitMovesTheChildToTheForegroundOnItsOpenWatch(t *testing.T) {
	t.Parallel()

	parent := connect(t).start("go", nil)
	child, busy := parent.delegates("look around")
	following := parent.owner.Watch("turns.watch", params{"chat": child})
	following.Next().Equals("chat.parent.background", true)

	// Keep the child running so only the parent link changes.
	awaited := parent.uses("await", params{"chat": child, "timeout": 60})
	following.Until(func(j *nytetest.JSON) bool { return !j.Decode[link]("chat.parent").Background }).Equals("chat.parent.chat", parent.Chat)
	busy.Reply("done")
	busy.Finish()
	awaited.End().JSON().Equals("entry.message.outcome", "ok").Equals("entry.message.parts.0.text", "done")
}
