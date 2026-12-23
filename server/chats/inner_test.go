package chats_test

import (
	"strings"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func TestASubagentInsideAnAgentHasAChatItsCallShows(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.engine.Call("runs.delegate", params{"chat": s.chat, "task": "too early"}).AssertCode(api.CodeConflict)
	s.say("go", "")
	s.claims()
	parent := s.held

	watched := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	parent.Call("runs.progress", params{"item": "c1", "kind": "tool", "name": "delegate", "input": params{"task": "look"}}).AssertOK()
	child := s.engine.Delegate(params{"chat": s.chat, "call": "c1", "title": "Looker", "task": "look around"})
	child.Equals("chat.title", "Looker").Equals("history.0.message.parts.0.text", "look around")
	watched.Until(func(j *nytetest.JSON) bool {
		return strings.Contains(string(j.Raw("")), `"child":"`+child.Chat+`"`)
	})

	child.Reply("looked")
	child.Finish()
	parent.Append(enginetest.ToolCall("c1", "delegate", params{"task": "look"})).AssertOK()
	parent.Call("runs.result", params{"call": "c1", "text": "looked"}).JSON().Equals("entry.message.child", child.Chat)
	parent.Append(enginetest.ToolCall("c2", "await", params{})).AssertOK()
	parent.Call("runs.result", params{"call": "c2", "text": "looked", "child": child.Chat}).JSON().Equals("entry.message.child", child.Chat)
	parent.Finish()

	s.Owner().Call("chats.list", params{"parent": s.chat}).JSON().Count("chats", 1).Equals("chats.0.id", child.Chat).Missing("chats.0.status")
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Count("runs", 1)
}

func TestStoppingAnAgentLeavesItsBackgroundSubagentWorking(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	parent := s.held
	background := s.engine.Delegate(params{"chat": s.chat, "task": "work on", "background": true})
	awaited := s.engine.Delegate(params{"chat": s.chat, "call": "c1", "task": "work now"})
	member := s.engine.Delegate(params{"chat": s.chat, "task": "one of a workflow"})

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": parent.ID}).AssertOK()
	awaited.End().JSON().Equals("run.id", awaited.ID)
	background.Reply("still here")
	member.Reply("so am I")

	s.Owner().Call("runs.stop", params{"chat": background.Chat, "run": background.ID}).AssertOK()
	background.End().JSON().Equals("run.id", background.ID)
	s.Owner().Call("chats.read", params{"chat": background.Chat}).JSON().Equals("runs.0.status", "stopped")
}

func TestABackgroundSubagentReportsToItsParentUnlessItsAgentWasTold(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	told := s.engine.Delegate(params{"chat": s.chat, "task": "one", "background": true})
	reports := s.engine.Delegate(params{"chat": s.chat, "task": "two", "background": true})
	s.held.Reply("both are working")
	s.held.Finish()

	told.Reply("one is done")
	told.Call("runs.finish", params{"told": true}).AssertOK()
	told.End()
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Count("runs", 1)

	reports.Reply("two is done")
	reports.Finish()
	next := s.engine.Claim()
	next.Equals("chat.id", s.chat)
	history := next.Decode[[]entry]("history")
	if last := history[len(history)-1].Message; last.Role != "user" || last.text() != "two is done" {
		t.Errorf("the parent was told %+v, want the report of the subagent its agent wasn't told about", last)
	}
}

func TestASubagentThatOutlivesItsCallIsABackgroundOne(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	parent := s.held
	parent.Append(enginetest.ToolCall("c1", "delegate", params{"task": "look"})).AssertOK()
	child := s.engine.Delegate(params{"chat": s.chat, "call": "c1", "task": "look"})
	parent.Respond("c1", "Working in the background.")

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": parent.ID}).AssertOK()
	child.Reply("still here")
}

func TestAStoppedAgentKeepsTheProcessesItLeftWorking(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Reply("starting")
	tag := "nyte-test-keep-" + uuid.NewV7().String()
	process, ended := startHoldChild(t, tag)
	lease := s.held.Watch("runs.hold", params{"tree": tag})
	lease.Next().Equals("state", "ready")

	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	s.held.End()
	s.held.Call("runs.keep", params{}).AssertOK()
	lease.Cancel()
	stopped.End().AssertOK()

	select {
	case <-ended:
		t.Fatalf("stopping the run ended process %d, which its agent said goes on", process.Process.Pid)
	default:
	}
	s.engine.Watch("runs.continue", params{"chat": s.chat}).Next().Equals("run.status", "running")
}

func TestASubagentGivenMoreToDoReportsAgain(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "model": params{"provider": "agent", "id": "big"}}).AssertOK()
	s.say("go", "")
	s.claims()
	child := s.engine.Delegate(params{"chat": s.chat, "task": "one", "background": true, "model": "small"})
	child.Equals("model.id", "small")
	head := child.Reply("one is done")
	child.Call("runs.finish", params{"told": true}).AssertOK()
	child.End()

	again := s.engine.Watch("runs.continue", params{"chat": child.Chat, "after": head, "background": true})
	run := again.Next().String("run.id")
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).AssertOK()
	s.engine.Call("runs.append", params{"run": run, "id": newID("entry"), "parts": []params{enginetest.Text("two is done")}}).AssertOK()
	s.engine.Call("runs.finish", params{"run": run}).AssertOK()

	next := s.engine.Claim()
	next.Equals("chat.id", s.chat)
	history := next.Decode[[]entry]("history")
	if last := history[len(history)-1].Message; last.text() != "two is done" {
		t.Errorf("the parent was told %q, want the second report", last.text())
	}
}

func TestACommandAnAgentLeftRunningReportsItsEnd(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Reply("it is running")
	s.held.Finish()
	s.engine.Call("runs.report", params{"chat": s.chat, "command": "pnpm test", "text": "3 failed", "outcome": "error"}).AssertOK()

	told := s.engine.Claim()
	told.Equals("chat.id", s.chat)
	history := told.Decode[[]entry]("history")
	if last := history[len(history)-1].Message.text(); !strings.Contains(last, "pnpm test") || !strings.Contains(last, "3 failed") {
		t.Errorf("the chat was told %q, want the command and what it printed", last)
	}
}

func TestASubagentCutOffWithItsAgentFailsAndItsParentIsTold(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	child := s.engine.Delegate(params{"chat": s.chat, "task": "long work", "background": true})
	child.Reply("halfway")
	member := s.engine.Delegate(params{"chat": s.chat, "task": "one of a workflow"})
	nested := s.engine.Delegate(params{"chat": child.Chat, "task": "deeper", "background": true})
	s.held.Reply("it is working")
	s.held.Finish()

	s.Owner().Call("server.work", params{}).JSON().Count("runs", 3).Equals("runs.0.chat", child.Chat).Equals("runs.0.fate", "fails")
	s.Restart()

	for _, chat := range []string{child.Chat, member.Chat, nested.Chat} {
		s.Owner().Call("chats.read", params{"chat": chat}).JSON().Count("runs", 1).Equals("runs.0.status", "failed")
	}
	told := enginetest.New(s.App).Claim()
	told.Equals("chat.id", s.chat)
	history := told.Decode[[]entry]("history")
	if last := history[len(history)-1].Message; !strings.Contains(last.text(), "halfway") || !strings.Contains(last.text(), "interrupted") {
		t.Errorf("the parent was told %q, want that its subagent was interrupted", last.text())
	}
	if len(history) != 3 {
		t.Errorf("the parent's history has %d entries, want one report for the one subagent it was to hear from", len(history))
	}
}
