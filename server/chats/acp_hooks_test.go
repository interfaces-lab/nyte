package chats_test

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"syscall"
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

func TestRunsRead(t *testing.T) {
	t.Parallel()

	s := start(t)
	folder := t.TempDir()
	outside := filepath.Join(t.TempDir(), "secret.txt")

	if err := os.WriteFile(outside, []byte("outside\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	diskFile := filepath.Join(folder, "notes.txt")
	if err := os.WriteFile(diskFile, []byte("line 1\nline 2\nline 3\nline 4\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(folder, "blob.bin"), []byte{0x00, 0x01, 0x02, 0xff}, 0o600); err != nil {
		t.Fatal(err)
	}

	if err := os.Symlink(outside, filepath.Join(folder, "escape.txt")); err != nil {
		t.Fatal(err)
	}

	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": folder}).AssertOK()
	s.say("read files", "")
	s.claims()

	reads := func(input params) *nytetest.Result { return s.held.Call("runs.read", input) }

	reads(params{"path": "notes.txt"}).JSON().Equals("text", "line 1\nline 2\nline 3\nline 4\n")
	reads(params{"path": diskFile, "line": 2, "limit": 2}).JSON().Equals("text", "line 2\nline 3")

	version := s.Owner().Watch("documents.open", params{"folder": folder, "path": "notes.txt"}).Next().Decode[int]("version")
	s.Owner().Call("documents.change", params{"folder": folder, "path": "notes.txt", "version": version, "changes": []params{{"text": "unsaved"}}}).AssertOK()
	reads(params{"path": "notes.txt"}).JSON().Equals("text", "line 1\nline 2\nline 3\nline 4\n")

	reads(params{"path": "missing.txt"}).AssertCode(api.CodeNotFound)

	for _, bad := range []params{
		{"path": "blob.bin"},
		{"path": "../secret.txt"},
		{"path": outside},
		{"path": "escape.txt"},
	} {
		if refused := reads(bad).Err(); refused == nil || (refused.Code != api.CodeBadRequest && refused.Code != api.CodeNotFound && refused.Code != api.CodeDenied) {
			t.Fatalf("bad %v returned %v", bad, refused)
		}
	}

	s.Engine().Call("runs.read", params{"run": s.held.ID, "path": "notes.txt"}).AssertCode(api.CodeDenied)

	s.chat = s.create()
	s.say("no folder", "")
	s.claims()

	reads(params{"path": "notes.txt"}).AssertCode(api.CodeBadRequest)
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
	child, childDone := startHoldChild(t, tag)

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

	if err := syscall.Kill(child.Process.Pid, 0); err == nil {
		t.Fatal("child process still alive after runs.stop")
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

	s.Owner().Call("chats.move", params{"chat": s.chat, "entry": first}).AssertCode(api.CodeConflict)
	s.engine.Call("runs.continue", params{"chat": s.chat, "after": reply}).AssertCode(api.CodeConflict)

	continued.Reply("detached follow-up")

	s.Owner().Call("chats.fork", params{"id": newID("chat"), "chat": s.chat}).AssertCode(api.CodeConflict)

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

	again := s.engine.Continue(s.chat, s.read(s.chat).Head)
	s.Restart()

	for _, r := range s.read(s.chat).Runs {
		if r.ID == again.ID && r.Status != "failed" {
			t.Fatalf("continuation %s after Recover = %s, want failed", r.ID, r.Status)
		}
	}
}

func TestRunsTakeWait(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("start", "")
	s.claims()

	waiting := s.held.Watch("runs.take", params{"after": first, "wait": true})
	s.say("mid-turn steer", "steer")
	waiting.End().JSON().Count("entries", 1).Equals("entries.0.message.parts.0.text", "mid-turn steer")

	call := s.held.Append(enginetest.ToolCall("call-1", "shell", params{"command": "echo hi"})).String("entry.id")
	s.say("steer after tool", "steer")

	waitingAfterTool := s.held.Watch("runs.take", params{"after": call, "wait": true})
	s.held.Respond("call-1", "hi")

	afterTool := waitingAfterTool.End().Decode[[]entry]("entries")
	if len(afterTool) < 2 || afterTool[len(afterTool)-1].Message.text() != "steer after tool" {
		t.Fatalf("afterTool entries = %+v, want tool result + steer after tool", afterTool)
	}

	stopped := s.held.Watch("runs.take", params{"after": afterTool[len(afterTool)-1].ID, "wait": true})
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
