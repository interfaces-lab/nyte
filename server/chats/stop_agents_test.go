package chats_test

import (
	"encoding"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func parsed(t *testing.T, into encoding.TextUnmarshaler, text string) {
	t.Helper()

	if err := into.UnmarshalText([]byte(text)); err != nil {
		t.Fatal(err)
	}
}

func TestAStoppingRunStartsNoAgentsTheStopMisses(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	parent := s.held

	parent.Append(enginetest.ToolCall("c0", "delegate", params{"task": "look around", "background": true})).AssertOK()
	idle := delegated(t, parent.Call("tools.call", params{"call": "c0"}))
	looked := s.engine.Claim()
	looked.Reply("looked")
	looked.Finish()

	parent.Append(called("c1", "wait")).AssertOK()
	tool, _ := s.runs("c1")

	var run id.Run
	parsed(t, &run, parent.ID)
	held, release := chats.HoldHalt(run)
	t.Cleanup(release)
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": parent.ID})

	var c *chats.Chats
	select {
	case c = <-held:
	case <-time.After(nytetest.Patience):
		t.Fatal("runs.stop never came to end the run's claim")
	}

	call := c.Running(run, "c1")
	_, delegateErr := c.Delegate(call.Context, call, chats.Delegation{Task: "start late", Background: true})
	var to id.Chat
	parsed(t, &to, idle)
	sendErr := c.SendTo(call.Context, call, to, "look again")
	_, awaitErr := c.AwaitSubagent(call.Context, call, to, 0)
	release()
	s.ends(tool, stopped)

	for _, child := range s.Owner().Call("chats.list", params{"parent": s.chat}).Decode[[]row]("chats") {
		if slices.Contains([]string{"queued", "running", "stopping", "unresponsive"}, child.Status) {
			t.Errorf("subagent %s's run is %s once runs.stop answered, want it ended", child.ID, child.Status)
		}
	}
	for tool, err := range map[string]error{"Delegate": delegateErr, "SendTo": sendErr, "AwaitSubagent": awaitErr} {
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeEnded {
			t.Errorf("%s while the run was stopping answered %v, want it refused as ended", tool, err)
		}
	}
}

func TestStopStillReachesASubagentAfterOneOfTwoWaitsIsCanceled(t *testing.T) {
	t.Parallel()

	for canceled, waiting := range map[string]string{"first": "second", "second": "first"} {
		t.Run(canceled, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			child := s.delegating()
			s.claims()
			turn := s.say("wait", "")
			s.claims()
			s.held.Append(
				enginetest.ToolCall("first", "await", params{"chat": child}),
				enginetest.ToolCall("second", "await", params{"chat": child}),
			).AssertOK()
			seen := s.Owner().Watch("turns.watch", params{"chat": child})
			calls := map[string]*nytetest.Stream{}
			for _, call := range []string{"first", "second"} {
				calls[call] = s.held.Watch("tools.call", params{"call": call})
				seen.Until(func(j *nytetest.JSON) bool { return j.String("chat.parent.call") == call })
			}
			calls[canceled].Cancel()
			steps := s.Owner().Watch("work.watch", params{"chat": s.chat, "turn": turn})
			steps.Until(func(j *nytetest.JSON) bool {
				return slices.ContainsFunc(j.Decode[workChange]("").Steps, func(shown step) bool {
					return shown.Key == "call:"+canceled && shown.Result != ""
				})
			})

			s.stop()
			calls[waiting].End().JSON().Equals("entry.message.outcome", "stopped")
			if status := s.read(child).Runs[0].Status; status != "stopped" {
				t.Errorf("Stop left the child %s while the %s call awaited it", status, waiting)
			}
		})
	}
}

func TestStoppingAReplyEndsOnlyTheSubagentsItWaitsOn(t *testing.T) {
	t.Parallel()

	for name, force := range map[string]bool{"stop": false, "force stop": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			awaited := s.delegating()
			s.claims()
			s.say("again", "")
			s.claims()
			parent := s.held

			parent.Append(
				enginetest.ToolCall("c1", "await", params{"chat": awaited}),
				enginetest.ToolCall("c2", "delegate", params{"task": "in front"}),
				enginetest.ToolCall("c3", "delegate", params{"task": "behind", "background": true}),
			).AssertOK()
			waits := parent.Watch("tools.call", params{"call": "c1"})
			fronts := parent.Watch("tools.call", params{"call": "c2"})
			front := s.engine.Claim()
			parent.Call("tools.call", params{"call": "c3"}).AssertOK()
			behind := s.engine.Claim()
			inside := s.engine.Delegate(params{"chat": behind.Chat, "task": "deeper", "background": true})
			s.Owner().Watch("turns.watch", params{"chat": awaited}).Until(func(j *nytetest.JSON) bool {
				return !strings.Contains(string(j.Raw("chat.parent")), "background")
			})

			s.Owner().Call("runs.stop", params{"chat": s.chat, "run": parent.ID, "force": force}).AssertOK()

			for call, answer := range map[string]*nytetest.Stream{awaited: waits, front.Chat: fronts} {
				answer.End().JSON().Equals("entry.message.outcome", "stopped")
				if got := s.read(call).Runs[0].Status; got != "stopped" {
					t.Errorf("a subagent the reply waited on is %s, want it stopped", got)
				}
			}
			behind.Reply("going on")

			s.Owner().Call("runs.stop", params{"chat": behind.Chat, "run": behind.ID, "force": force}).AssertOK()
			inside.Reply("found it")
			inside.Finish()
			if seen := s.read(behind.Chat); !seen.Chat.Held || len(seen.Inbox) != 1 || len(seen.Runs) != 1 {
				t.Fatalf("the stopped subagent is held %t with inbox %+v and runs %+v, want its own subagent's report held", seen.Chat.Held, seen.Inbox, seen.Runs)
			}
			s.send(behind.Chat, "go on", "steer")
			woken := s.engine.Claim()
			woken.Equals("chat.id", behind.Chat)
			woken.Reply("all done")
			woken.Finish()

			if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 1 || len(seen.Runs) != 2 {
				t.Fatalf("the stopped parent is held %t with inbox %+v and runs %+v, want the subagent's report held", seen.Chat.Held, seen.Inbox, seen.Runs)
			}
			s.say("and now?", "steer")
			told := s.engine.Claim()
			told.Equals("chat.id", s.chat)
			if got := history(told); !slices.Contains(got, "user: all done") {
				t.Errorf("the parent's history is %q, want the report in it", got)
			}
			told.Finish()
			if seen := s.read(s.chat); len(seen.Runs) != 3 || len(seen.Inbox) != 0 || seen.Chat.Held {
				t.Errorf("the parent has runs %+v, held %t and inbox %+v, want the one report and its run", seen.Runs, seen.Chat.Held, seen.Inbox)
			}
		})
	}
}

func TestTheTagOfAHarnessThatEndedByItselfIsForgottenAtTheNextHold(t *testing.T) {
	t.Parallel()

	s := play(t)
	holds := func(tag string) {
		t.Helper()

		s.say("go", "")
		s.claims()
		s.held.Reply("on it")
		lease := s.held.Watch("runs.hold", params{"tree": tag})
		lease.Next().Equals("state", "ready")
		lease.Cancel()
		lease.End()
		s.held.Finish()
	}
	recorded := func() int {
		files, err := os.ReadDir(filepath.Join(s.Home(), "trees"))
		if err != nil {
			t.Fatal(err)
		}
		return len(files)
	}
	warm := "nyte-test-warm-" + uuid.NewV7().String()
	startHoldChild(t, warm)

	holds(warm)
	holds("nyte-test-gone-" + uuid.NewV7().String())
	if got := recorded(); got != 2 {
		t.Fatalf("want both harnesses recorded, but there are %d", got)
	}
	holds("nyte-test-new-" + uuid.NewV7().String())

	for deadline := time.Now().Add(nytetest.Patience); recorded() != 2; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("want the harness that is gone forgotten and the warm one kept, but %d are recorded", recorded())
		}
	}
}

func TestAHarnessHeldAgainWhileItsTagIsForgottenStaysRecorded(t *testing.T) {
	t.Parallel()

	s := start(t)
	holds := func(tag string) *nytetest.Stream {
		t.Helper()

		s.chat = s.create()
		s.say("go", "")
		s.claims()
		lease := s.held.Watch("runs.hold", params{"tree": tag})
		lease.Next().Equals("state", "ready")
		return lease
	}
	recorded := func(tag string) bool {
		t.Helper()

		files, err := filepath.Glob(filepath.Join(s.Home(), "trees", "*"))
		if err != nil {
			t.Fatal(err)
		}
		return slices.ContainsFunc(files, func(file string) bool {
			body, _ := os.ReadFile(file)
			return string(body) == tag
		})
	}
	suffix := uuid.NewV7().String()
	first, last := "nyte-test-a-"+suffix, "nyte-test-b-"+suffix
	for _, lease := range []*nytetest.Stream{holds(first), holds(last)} {
		lease.Cancel()
		lease.End()
	}
	atFirst, passFirst := chats.HoldScan(first)
	defer passFirst()
	atLast, passLast := chats.HoldScan(last)
	defer passLast()

	holds("nyte-test-c-" + suffix)
	<-atFirst
	holds(first)
	passFirst()
	<-atLast

	if !recorded(first) {
		t.Error("the record of a harness a run holds was taken away, so a server that ends now would leave it running")
	}
}
