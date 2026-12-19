package chats_test

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
	"uuid"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const (
	predecessorTrees = "NYTE_TEST_PREDECESSOR_TREES"
	predecessorFifo  = "NYTE_TEST_PREDECESSOR_FIFO"
)

// A predecessor is a server that records a command in its ledger and is
// killed while the command runs.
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

// pidFifo makes a named pipe a command writes its PID to, and the function
// that waits for it.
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

// interrupted makes a named pipe for a command that ignores SIGTERM. The
// command writes its PID to it, then a line on each SIGTERM, and holds it
// open until it is killed. It answers with the PID, and sends name's events
// to events as they happen: that it got SIGTERM, then that it was killed.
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

	// Each command outlives its SIGTERM until the server kills it, so a stop
	// that ended one child before interrupting the next would show a kill
	// before the last SIGTERM.
	const children = 3
	events := make(chan string, 4*children)

	var groups []int

	for i := range children {
		call := fmt.Sprintf("c%d", i)
		parent.Append(enginetest.ToolCall(call, "delegate", params{"task": "task " + call, "background": true})).AssertOK()
		delegated(t, parent.Call("tools.call", params{"call": call}))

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

	watcher, err := unix.Getsid(orphan)
	if err != nil {
		t.Fatal(err)
	}

	for _, kill := range []struct {
		pid    int
		signal syscall.Signal
	}{{watcher, syscall.SIGSTOP}, {predecessor.Process.Pid, syscall.SIGKILL}, {watcher, syscall.SIGKILL}} {
		if err := syscall.Kill(kill.pid, kill.signal); err != nil {
			t.Fatal(err)
		}
	}
	_ = predecessor.Wait()

	if gone(orphan) {
		t.Fatal("the command ended with the server that started it, so nothing was left to reap")
	}

	s.Restart()

	if _, err := procinfo.Environ(orphan); err == nil {
		t.Errorf("the restarted server left process %d running", orphan)
	}
}
