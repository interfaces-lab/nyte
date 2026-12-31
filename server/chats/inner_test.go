package chats_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func TestASubagentInsideAnAgentHasAChatItsCallShows(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	parent := s.held

	watched := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	parent.Call("runs.progress", params{"item": "c1", "kind": "tool", "name": "delegate", "input": params{"task": "look"}}).AssertOK()
	child := s.engine.Delegate(params{"chat": s.chat, "call": "c1", "title": "Looker", "task": "look around"})
	child.Equals("chat.title", "Looker").Equals("history.0.message.parts.0.text", "look around").Equals("history.0.message.sent_by.chat", s.chat)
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
	went := s.engine.Watch("runs.continue", params{"chat": s.chat, "model": params{"provider": "agent", "id": "before"}}).Next()
	went.Equals("run.status", "running").Equals("model.id", "before")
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
	s.held.Finish()
	s.engine.Call("runs.append", params{"run": run, "id": newID("entry"), "parts": []params{enginetest.Text("two is done")}}).AssertOK()
	s.engine.Call("runs.finish", params{"run": run}).AssertOK()

	next := s.engine.Claim()
	next.Equals("chat.id", s.chat)
	history := next.Decode[[]entry]("history")
	if last := history[len(history)-1].Message; last.text() != "two is done" {
		t.Errorf("the parent was told %q, want the second report", last.text())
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

func TestARestartKeepsSubagentOutcomesWhileTheirReportsWait(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	done := s.engine.Delegate(params{"chat": s.chat, "task": "one", "background": true})
	done.Reply("one is done")
	done.Call("runs.outcome", params{}).AssertOK()
	failed := s.engine.Delegate(params{"chat": s.chat, "task": "two", "background": true})
	failed.Call("runs.outcome", params{"error": "two failed"}).AssertOK()
	heard := s.engine.Delegate(params{"chat": s.chat, "task": "three", "background": true})
	heard.Reply("already heard")
	heard.Call("runs.outcome", params{}).AssertOK()
	heard.Call("runs.finish", params{"told": true}).AssertOK()
	heard.End().AssertOK()
	if got := s.takes(); len(got) > 0 {
		t.Fatalf("the parent received reports before it asked for them: %q", got)
	}

	s.Restart()

	s.Owner().Call("chats.read", params{"chat": done.Chat}).JSON().Equals("runs.0.status", "completed")
	s.Owner().Call("chats.read", params{"chat": failed.Chat}).JSON().Equals("runs.0.status", "failed").Equals("runs.0.error", "two failed")
	resumed := enginetest.New(s.App).Claim()
	resumed.Equals("run.id", s.held.ID)
	if got := history(resumed); !slices.Equal(got, []string{"user: go", "user: one is done", "user: Failed: two failed"}) {
		t.Errorf("after restart the parent received %q, want each outstanding report once", got)
	}
}

func TestOnlyTheEngineHoldingASubagentCanRecordItsOutcome(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Append(called("p1", "read")).AssertOK()
	s.held.Call("runs.outcome", params{}).AssertCode("bad_request")
	s.held.Respond("p1", "read it")
	child := s.engine.Delegate(params{"chat": s.chat, "task": "look", "background": true})
	enginetest.New(s.App).Call("runs.outcome", params{"run": child.ID}).AssertCode("denied")
	child.Append(called("c1", "read")).AssertOK()
	child.Call("runs.outcome", params{}).AssertCode("conflict")
	child.Respond("c1", "read it")
	child.Reply("looked")
	child.Call("runs.outcome", params{}).AssertOK()
	child.Call("runs.outcome", params{"error": "late failure"}).AssertOK()
	child.Drop()

	s.Owner().Call("chats.read", params{"chat": child.Chat}).JSON().Equals("runs.0.status", "completed")
	if got := s.takes(); !slices.Equal(got, []string{"looked"}) {
		t.Errorf("after a dropped claim the parent received %q, want the first outcome", got)
	}
	child.Call("runs.outcome", params{}).AssertCode("ended")
}

func TestStoppingASubagentWithAPendingReportStillStopsIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	child := s.engine.Delegate(params{"chat": s.chat, "task": "look", "background": true})
	child.Reply("looked")
	child.Call("runs.outcome", params{}).AssertOK()
	s.Owner().Call("runs.stop", params{"chat": child.Chat, "run": child.ID}).AssertOK()
	child.End().AssertOK()

	s.Owner().Call("chats.read", params{"chat": child.Chat}).JSON().Equals("runs.0.status", "stopped")
	if got := s.takes(); len(got) > 0 {
		t.Errorf("the parent received %q from the stopped subagent", got)
	}
}

func TestAnAgentWaitingOnASubagentIsToldOnceThatARestartCutItOff(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	child := s.engine.Delegate(params{"chat": s.chat, "call": "c1", "task": "look"})
	child.Reply("halfway")
	s.engine.Delegate(params{"chat": s.chat, "task": "one of a workflow"})
	s.engine.Delegate(params{"chat": child.Chat, "call": "n1", "task": "deeper"})

	s.Restart()

	told := enginetest.New(s.App).Claim()
	told.Equals("chat.id", s.chat).Equals("run.id", s.held.ID)
	if got := history(told); len(got) != 2 || !strings.Contains(got[1], "halfway") || !strings.Contains(got[1], "interrupted") {
		t.Errorf("after the restart the agent's history is %q, want one report, that the subagent it waited on was interrupted", got)
	}
	if seen := s.read(child.Chat); len(seen.Runs) != 1 || len(seen.Inbox) != 0 {
		t.Errorf("the subagent has runs %+v and inbox %+v, want nothing from the one inside it", seen.Runs, seen.Inbox)
	}
}

func TestASubagentHearsFromTheBackgroundSubagentsOfItsAgent(t *testing.T) {
	t.Parallel()

	s := play(t)
	child := s.delegating()
	s.claims()
	inner := s.engine.Delegate(params{"chat": child, "task": "look deeper", "background": true})
	s.held.Reply("looked")
	s.held.Finish()
	s.engine.Claim().Equals("chat.id", s.chat)

	inner.Reply("found it deeper")
	inner.Finish()

	told := s.engine.Claim()
	told.Equals("chat.id", child)
	if got := history(told); got[len(got)-1] != "user: found it deeper" {
		t.Errorf("the subagent's history is %q, want it to end with the report", got)
	}
}

func TestACommandThatEndsAfterAStopWaitsForTheOwnersNextMessage(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Reply("it is building")
	s.stop()

	printed := "compiling\n" + strings.Repeat("a line of output\n", 60_000) + "built"
	s.engine.Call("runs.report", params{"chat": s.chat, "command": "make", "text": printed}).AssertOK()

	if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 1 || len(seen.Runs) != 1 {
		t.Fatalf("after the command's report the chat is held %t with inbox %+v and runs %+v, want the report held behind the owner's Stop", seen.Chat.Held, seen.Inbox, seen.Runs)
	}
	s.say("and now?", "steer")
	told := history(s.engine.Claim())
	at := slices.IndexFunc(told, func(line string) bool { return strings.Contains(line, "$ make\ncompiling\n") })
	if at < 0 {
		t.Fatalf("the run starts from %q, want the command's report with the owner's message", told[max(0, len(told)-2):])
	}
	if report := told[at]; !strings.HasSuffix(report, "\nbuilt") || len(report) > 5<<10 {
		t.Errorf("the report is %d bytes, %.60q to %q, want the first and last of what the command printed", len(report), report, report[max(0, len(report)-20):])
	}
}

func TestReportsThatReachAStoppedChatGoWithTheOwnersNextMessage(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	first := s.engine.Delegate(params{"chat": s.chat, "task": "one", "background": true})
	second := s.engine.Delegate(params{"chat": s.chat, "task": "two", "background": true})
	first.Reply("one is done")
	first.Finish()
	s.stop()
	if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 1 {
		t.Fatalf("after the stop the chat is held %t with inbox %+v, want the first report held", seen.Chat.Held, seen.Inbox)
	}
	second.Reply("two is done")
	second.Finish()
	if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 2 || len(seen.Runs) != 1 {
		t.Fatalf("the chat is held %t with inbox %+v and runs %+v, want both reports held and no run: the owner stopped it", seen.Chat.Held, seen.Inbox, seen.Runs)
	}

	s.say("and now?", "steer")
	told := history(s.engine.Claim())
	for _, report := range []string{"user: one is done", "user: two is done"} {
		if !slices.Contains(told, report) {
			t.Errorf("the run after the owner's message starts from %q, want %q in it", told, report)
		}
	}
	if seen := s.read(s.chat); seen.Chat.Held || len(seen.Inbox) != 0 {
		t.Errorf("after the owner's message the chat is held %t with inbox %+v, want nothing left waiting", seen.Chat.Held, seen.Inbox)
	}
}

func TestAJobThatEndsAfterAStopBlocksNoOtherWork(t *testing.T) {
	t.Parallel()

	reported := func(s *scene, inner *enginetest.Run) {
		inner.Reply("found it")
		inner.Finish()
	}
	cases := []struct {
		name    string
		queued  bool
		goesOn  func(s *scene, inner *enginetest.Run)
		started bool
	}{
		{name: "a subagent's report waits with it", goesOn: reported},
		{name: "its agent goes on by itself", goesOn: func(s *scene, _ *enginetest.Run) {
			s.engine.Watch("runs.continue", params{"chat": s.chat}).Next()
		}, started: true},
		{name: "a message the owner's Stop held keeps a report waiting", queued: true, goesOn: reported},
		{name: "a message the owner's Stop held keeps its agent from going on", queued: true, goesOn: func(s *scene, _ *enginetest.Run) {
			s.engine.Call("runs.continue", params{"chat": s.chat}).AssertCode("conflict")
		}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "")
			s.claims()
			hold := filepath.Join(t.TempDir(), "hold")
			if err := syscall.Mkfifo(hold, 0o600); err != nil {
				t.Fatal(err)
			}
			s.held.Append(enginetest.ToolCall("c1", "shell", params{"command": "read go < '" + hold + "'", "background": true})).AssertOK()
			s.held.Call("tools.call", params{"call": "c1"}).AssertOK()
			inner := s.engine.Delegate(params{"chat": s.chat, "task": "look", "background": true})
			if c.queued {
				s.say("later", "queue")
			}
			s.stop()

			watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
			if err := os.WriteFile(hold, []byte("go\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			watching.Until(func(j *nytetest.JSON) bool {
				return slices.ContainsFunc(j.Decode[[]item]("inbox"), func(i item) bool { return strings.HasPrefix(i.Text, "[job ") })
			}).Equals("chat.held", true).Count("runs", 1)

			c.goesOn(s, inner)

			if seen := s.read(s.chat); (len(seen.Runs) == 2) != c.started || seen.Chat.Held == c.started {
				t.Errorf("the chat has runs %+v, held %t, want another run %t", seen.Runs, seen.Chat.Held, c.started)
			}
		})
	}
}
