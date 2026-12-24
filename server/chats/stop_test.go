package chats_test

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const (
	predecessorTrees = "NYTE_TEST_PREDECESSOR_TREES"
	predecessorFifo  = "NYTE_TEST_PREDECESSOR_FIFO"
)

func init() {
	trees := os.Getenv(predecessorTrees)
	if trees == "" {
		return
	}

	ledger, err := tree.OpenLedger(trees, time.Second)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	_, err = supervisor.Run(context.Background(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", `echo $$ > "$` + predecessorFifo + `"; exec sleep 600`}, Dir: os.TempDir(), Ledger: ledger})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
	}

	os.Exit(0)
}

func pidFifo(t *testing.T, name string) (string, func() int) {
	t.Helper()

	fifo := filepath.Join(t.TempDir(), name)
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}

	return fifo, func() int {
		t.Helper()

		written, err := os.ReadFile(fifo)
		if err != nil {
			t.Fatal(err)
		}

		pid, err := strconv.Atoi(strings.TrimSpace(string(written)))
		if err != nil {
			t.Fatal(err)
		}

		return pid
	}
}

func gone(pid int) bool {
	return errors.Is(syscall.Kill(pid, 0), syscall.ESRCH)
}

func interrupted(t *testing.T, name string, events chan<- string) (fifo string, follow func() int) {
	t.Helper()

	fifo = filepath.Join(t.TempDir(), name)
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}

	return fifo, func() int {
		t.Helper()

		pipe, err := os.Open(fifo)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = pipe.Close() })

		lines := bufio.NewScanner(pipe)
		if !lines.Scan() {
			t.Fatalf("%s's command ended before it wrote its PID", name)
		}
		pid, err := strconv.Atoi(lines.Text())
		if err != nil {
			t.Fatal(err)
		}

		go func() {
			for lines.Scan() {
				events <- name + " got SIGTERM"
			}
			events <- name + " was killed"
		}()

		return pid
	}
}

func TestStoppingAParentStopsItsChildrenAtOnce(t *testing.T) {
	t.Parallel()

	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": t.TempDir()}).AssertOK()
	s.say("go", "steer")
	s.claims()

	parent := s.held

	const children = 3
	events := make(chan string, 4*children)

	var groups []int
	var calls []params

	for i := range children {
		call := fmt.Sprintf("c%d", i)
		calls = append(calls, enginetest.ToolCall(call, "delegate", params{"task": "task " + call}))
	}
	parent.Append(calls...).AssertOK()

	for i := range children {
		call := fmt.Sprintf("c%d", i)
		parent.Watch("tools.call", params{"call": call})

		fifo, follow := interrupted(t, call, events)
		child := s.engine.Claim()
		child.Append(enginetest.ToolCall("sh", "shell", params{"command": `exec 3>'` + fifo + `'; trap 'echo term >&3' TERM; echo $$ >&3; while :; do sleep 600 3>&- & wait; done`})).AssertOK()
		child.Watch("tools.call", params{"call": "sh"})
		groups = append(groups, follow())
	}

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": parent.ID}).AssertOK()

	for _, group := range groups {
		if !gone(-group) {
			t.Errorf("process group %d was left running after runs.stop answered", group)
		}
	}

	var seen []string

	for killed := 0; killed < children; {
		select {
		case event := <-events:
			seen = append(seen, event)
			if strings.HasSuffix(event, "killed") {
				killed++
			}
		case <-time.After(nytetest.Patience):
			t.Fatalf("after runs.stop answered, the children's commands showed only %q", seen)
		}
	}

	interruptedFirst := map[string]bool{}
	for _, event := range seen {
		if strings.HasSuffix(event, "killed") {
			break
		}
		interruptedFirst[event] = true
	}

	if len(interruptedFirst) != children {
		t.Errorf("the children's commands saw %q, want all %d interrupted before the first was killed", seen, children)
	}
}

func TestAHoldThatNeverConfirmsIsUnresponsiveUntilForced(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("external work", "")
	s.claims()
	s.held.Reply("starting")

	tag := "nyte-test-unresponsive-" + uuid.NewV7().String()
	child, childDone := startHoldChild(t, tag)

	lease := s.held.Watch("runs.hold", params{"tree": tag})
	lease.Next().Equals("state", "ready")

	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool { return j.Count("runs", 1).String("runs.0.status") == "stopping" })

	s.Clock().Pass(10 * time.Second)
	stopped.End().AssertCode(api.CodeConflict)

	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Next().Equals("runs.0.status", "unresponsive").
		Where("runs.0.error", func(why string) bool { return strings.Contains(why, "didn't confirm") })
	s.Owner().Watch("chats.watch", params{}).Next().Equals("chats.0.id", s.chat).Equals("chats.0.status", "unresponsive")

	if gone(child.Process.Pid) {
		t.Fatal("the harness was killed before anyone forced the stop")
	}

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID, "force": true}).AssertOK()

	select {
	case <-childDone:
	case <-time.After(nytetest.Patience):
		t.Fatal("a forced stop left the process carrying the hold's NYTE_TREE running")
	}

	lease.End().AssertOK()
	s.held.End().JSON().Equals("run.id", s.held.ID)
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Equals("runs.0.status", "stopped").
		Where("runs.0.error", func(why string) bool { return strings.HasPrefix(why, "Force stopped") })
}

func TestARestartedServerEndsWhatAKilledOneLeftRunning(t *testing.T) {
	t.Parallel()

	s := start(t)
	fifo, pid := pidFifo(t, "orphan")

	predecessor := exec.CommandContext(t.Context(), os.Args[0])
	predecessor.Env = append(os.Environ(), predecessorTrees+"="+filepath.Join(s.Home(), "trees"), predecessorFifo+"="+fifo)
	if err := predecessor.Start(); err != nil {
		t.Fatal(err)
	}

	orphan := pid()
	t.Cleanup(func() { _ = syscall.Kill(-orphan, syscall.SIGKILL) })

	children, err := exec.CommandContext(t.Context(), "pgrep", "-P", strconv.Itoa(predecessor.Process.Pid)).Output()
	if err != nil {
		t.Fatal(err)
	}
	guard, err := strconv.Atoi(strings.TrimSpace(strings.Replace("\n"+string(children), fmt.Sprintf("\n%d\n", orphan), "\n", 1)))
	if err != nil {
		t.Fatalf("the server has the children %q, want the command and its guard", children)
	}

	for _, kill := range []struct {
		pid    int
		signal syscall.Signal
	}{{guard, syscall.SIGSTOP}, {predecessor.Process.Pid, syscall.SIGKILL}, {guard, syscall.SIGKILL}} {
		if err := syscall.Kill(kill.pid, kill.signal); err != nil {
			t.Fatal(err)
		}
	}
	_ = predecessor.Wait()

	if gone(orphan) {
		t.Fatal("the command ended with the server that started it, so nothing was left to reap")
	}

	s.Restart()

	if !gone(orphan) {
		t.Errorf("the restarted server left process %d running", orphan)
	}
}

type withdrawn struct {
	ID    string `json:"id"`
	Text  string `json:"text"`
	Files []struct {
		Path string `json:"path"`
		Name string `json:"name"`
	} `json:"files"`
}

func TestTheOwnersStopTakesBackARunThatAnsweredNothing(t *testing.T) {
	t.Parallel()

	t.Run("its messages and the steers sent to join it come back, and the chat is as it was", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		note := filepath.Join(t.TempDir(), "note.txt")
		if err := os.WriteFile(note, []byte("look at this"), 0o600); err != nil {
			t.Fatal(err)
		}

		first := newID("entry")
		sending := params{"chat": s.chat, "id": first, "text": "first", "files": []params{{"path": note}}}
		s.Owner().Call("chats.send", sending).AssertOK()
		s.claims()
		also := s.say("also", "steer")

		taken := s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).Decode[[]withdrawn]("withdrawn")

		if len(taken) != 2 || taken[0].ID != first || taken[0].Text != "first" || len(taken[0].Files) != 1 || taken[0].Files[0].Path != note || taken[0].Files[0].Name != "note.txt" ||
			taken[1].ID != also || taken[1].Text != "also" || len(taken[1].Files) != 0 {
			t.Fatalf("runs.stop took back %+v, want first with note.txt, then also", taken)
		}

		if again := s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).Decode[[]withdrawn]("withdrawn"); !slices.EqualFunc(again, taken, func(a, b withdrawn) bool { return a.ID == b.ID && a.Text == b.Text }) {
			t.Errorf("runs.stop sent again took back %+v, want what the first took back", again)
		}

		seen := s.read(s.chat)
		if len(seen.Turns) != 0 || len(seen.Runs) != 0 || seen.Head != "" || len(seen.Inbox) != 0 || seen.Chat.Held || seen.Chat.Title != "" {
			t.Errorf("after the Stop the chat reads %+v, want it as it was before its first message, untitled", seen)
		}

		if nodes := s.Owner().Call("entries.list", params{"chat": s.chat}).Decode[[]any]("nodes"); len(nodes) != 0 {
			t.Errorf("the chat's tree still offers %d entries", len(nodes))
		}

		s.Owner().Call("chats.send", sending).AssertOK()
		s.Owner().Call("chats.send", params{"chat": s.chat, "id": first, "text": "other"}).AssertCode(api.CodeConflict)

		if seen := s.read(s.chat); len(seen.Turns) != 0 || len(seen.Inbox) != 0 {
			t.Errorf("a resend of a message taken back landed: %+v", seen)
		}

		s.say("first, again", "steer")

		if seen := s.read(s.chat); !slices.Equal(turns(seen), []string{"queued: first, again"}) || seen.Chat.Title != "first, again" {
			t.Errorf("sent again, the chat has runs %q titled %q, want the new message's run and title", turns(seen), seen.Chat.Title)
		}
	})

	t.Run("a message sent while it stops starts once it is taken back", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()

		lease := s.held.Watch("runs.hold", params{})
		lease.Next().Equals("state", "ready")

		stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
		s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool { return j.String("runs.0.status") == "stopping" })
		s.say("now", "steer")
		lease.Cancel()

		if taken := stopped.End().Decode[[]withdrawn]("withdrawn"); len(taken) != 1 || taken[0].Text != "first" {
			t.Errorf("runs.stop took back %+v, want first alone", taken)
		}

		if got := turns(s.read(s.chat)); !slices.Equal(got, []string{"queued: now"}) {
			t.Errorf("runs are %q, want the message sent after the Stop queued", got)
		}
	})

	t.Run("an edit stops it without taking it back", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.edit("first", "reworded")

		if got := turns(s.read(s.chat)); !slices.Equal(got, []string{"queued: reworded"}) {
			t.Errorf("runs are %q, want the edit's", got)
		}

		s.entry("first")
	})

	t.Run("a subagent's run isn't taken back", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := s.delegating()
		running := s.read(child).Runs[0].ID

		s.Owner().Call("runs.stop", params{"chat": child, "run": running}).JSON().Missing("withdrawn")

		if got := turns(s.read(child)); !slices.Equal(got, []string{"stopped: look around"}) {
			t.Errorf("the subagent's runs are %q, want its stopped task", got)
		}
	})
}

func TestAServerThatStopsWaitsForTheSnapshotOfARunItStopped(t *testing.T) {
	t.Parallel()

	s := start(t)
	folder := gittest.New(t).Dir
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": folder}).AssertOK()
	s.say("go", "")
	s.claims()
	// While the engine holds the run, a stop can't finish.
	s.held.Watch("runs.hold", params{}).Next()
	s.held.Reply("looking")
	s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	s.held.End()

	s.Restart()

	if left := s.read(s.chat).Runs[0]; left.Status != "stopped" || left.After == "" {
		t.Errorf("after the restart the run is %s and what it left is %q, want it stopped with a snapshot", left.Status, left.After)
	}
}
