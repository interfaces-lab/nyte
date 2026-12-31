package chats_test

import (
	"io"
	"os"
	"os/exec"
	"slices"
	"testing"
	"time"
	"uuid"

	"go.uber.org/goleak"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const holdChildEnv = "NYTE_TEST_HOLD_CHILD"

func TestMain(m *testing.M) {
	if os.Getenv(holdChildEnv) == "1" {
		time.AfterFunc(30*time.Second, func() { os.Exit(0) })
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}

	goleak.VerifyTestMain(m)
}

func startHoldChild(t *testing.T, tag string) (*exec.Cmd, <-chan struct{}) {
	t.Helper()

	readEnd, writeEnd, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}

	child := exec.CommandContext(t.Context(), os.Args[0])
	child.Env = append(os.Environ(), holdChildEnv+"=1", tree.Var+"="+tag+"/child")
	child.Stdin = readEnd

	if err = child.Start(); err != nil {
		_ = readEnd.Close()
		_ = writeEnd.Close()
		t.Fatal(err)
	}

	_ = readEnd.Close()

	done := make(chan struct{})
	go func() {
		_ = child.Wait()
		close(done)
	}()

	t.Cleanup(func() {
		_ = writeEnd.Close()
		if child.Process != nil {
			_ = child.Process.Kill()
		}
		<-done
	})

	return child, done
}

func TestRunsHoldStopAndReap(t *testing.T) {
	t.Parallel()

	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": gittest.New(t).Dir}).AssertOK()
	s.say("start external work", "")
	s.claims()
	s.held.Reply("starting")

	tag := "nyte-test-hold-" + uuid.NewV7().String()
	_, childDone := startHoldChild(t, tag)

	lease := s.held.Watch("runs.hold", params{"tree": tag})
	lease.Next().Equals("state", "ready")

	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool { return j.Count("runs", 1).String("runs.0.status") == "stopping" })

	if stopped.Answered() {
		t.Fatal("runs.stop returned before runs.hold closed")
	}

	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Equals("runs.0.status", "stopping").Missing("runs.0.after")

	lease.Cancel()
	stopped.End().AssertOK()

	select {
	case <-childDone:
	case <-time.After(3 * time.Second):
		t.Fatal("detached child carrying NYTE_TREE was not reaped on runs.stop")
	}

	s.held.End().JSON().Equals("run.id", s.held.ID)
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Count("runs", 1).Equals("runs.0.status", "stopped")
	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool { return j.Decode[[]run]("runs")[0].After != "" })
}

func TestAHeldRunIsQueuedAgainAfterARestart(t *testing.T) {
	t.Parallel()

	s := start(t)

	regular := s.create()
	s.send(regular, "regular", "")
	s.claims()

	external := s.create()
	s.send(external, "external", "")
	s.claims()

	s.held.Watch("runs.hold", params{}).Next().Equals("state", "ready")
	s.Restart()

	s.Owner().Call("chats.read", params{"chat": regular}).JSON().Count("runs", 1).Equals("runs.0.status", "queued")
	s.Owner().Call("chats.read", params{"chat": external}).JSON().Count("runs", 1).Equals("runs.0.status", "queued")

	engine := enginetest.New(s.App)
	engine.Claim().Equals("chat.id", regular).Missing("cut_off")
	engine.Claim().Equals("chat.id", external).Equals("cut_off", true)
}

func TestRunsContinueAndMultiRunViews(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("hello", "")
	s.claims()
	firstRun := s.held.ID
	reply := s.held.Reply("first answer")
	s.held.Finish()

	s.engine.Call("runs.continue", params{"chat": s.chat, "after": first}).AssertCode(api.CodeConflict)

	continued := s.engine.Continue(s.chat, reply)
	continued.Equals("run.status", "running")

	s.engine.Call("runs.continue", params{"chat": s.chat, "after": reply}).AssertCode(api.CodeConflict)

	continued.Reply("detached follow-up")

	continued.Finish()

	runIDs := func(j *nytetest.JSON) []string {
		var listed []string

		for _, r := range j.Decode[[]run]("runs") {
			listed = append(listed, r.ID)
		}

		return listed
	}

	snap := s.Owner().Watch("turns.watch", params{"chat": s.chat}).Next()
	snap.Count("turns", 1).Equals("turns.0.answer.text", "detached follow-up")

	if got := runIDs(snap); !slices.Contains(got, firstRun) || !slices.Contains(got, continued.ID) {
		t.Fatalf("turns.watch runs = %v, want both %s and %s", got, firstRun, continued.ID)
	}

	second := s.say("turn two", "")
	s.claims()
	s.held.Reply("second answer")
	s.held.Finish()

	if got := runIDs(s.Owner().Call("turns.list", params{"chat": s.chat, "before": second}).JSON()); !slices.Contains(got, firstRun) || !slices.Contains(got, continued.ID) {
		t.Fatalf("turns.list runs = %v, want both %s and %s", got, firstRun, continued.ID)
	}
}

func TestRunsWaitLeavesSteersInInboxUntilTake(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("start", "")
	s.claims()

	waiting := s.held.Watch("runs.wait", params{})
	s.say("mid-turn steer", "steer")
	waiting.End().AssertOK()

	if seen := s.read(s.chat); seen.Head != first || len(seen.Inbox) != 1 {
		t.Fatalf("after runs.wait head = %s inbox = %+v, want head %s and 1 waiting steer", seen.Head, seen.Inbox, first)
	}
	reply := s.held.Reply("before steer")
	taken := s.held.Call("runs.take", params{"after": reply}).Decode[[]entry]("entries")
	if len(taken) != 1 || taken[0].Message.text() != "mid-turn steer" {
		t.Fatalf("taken entries = %+v, want mid-turn steer after reply", taken)
	}

	call := s.held.Append(enginetest.ToolCall("call-1", "shell", params{"command": "echo hi"})).String("entry.id")
	s.say("steer after tool", "steer")

	waitingAfterTool := s.held.Watch("runs.wait", params{})
	s.held.Respond("call-1", "hi")
	waitingAfterTool.End().AssertOK()

	afterTool := s.held.Call("runs.take", params{"after": call}).Decode[[]entry]("entries")
	if len(afterTool) < 2 || afterTool[len(afterTool)-1].Message.text() != "steer after tool" {
		t.Fatalf("afterTool entries = %+v, want tool result + steer after tool", afterTool)
	}

	stopped := s.held.Watch("runs.wait", params{})
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).AssertOK()
	stopped.End().AssertCode(api.CodeEnded)
}

func TestRunsHoldReapsOnConnectionDrop(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("disconnect reap", "")
	s.claims()

	tag := "nyte-test-drop-" + uuid.NewV7().String()
	_, childDone := startHoldChild(t, tag)

	lease := s.held.Watch("runs.hold", params{"tree": tag})
	lease.Next().Equals("state", "ready")

	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	s.engine.Close()

	select {
	case <-childDone:
	case <-time.After(3 * time.Second):
		t.Fatal("child process was not reaped when engine connection dropped")
	}

	following.Until(func(j *nytetest.JSON) bool { return j.Decode[[]run]("runs")[0].EndedAt != "" }).Count("runs", 1).Equals("runs.0.status", "failed")
}
