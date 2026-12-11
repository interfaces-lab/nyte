package chats_test

import (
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
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/procinfo"
	"github.com/interfaces-lab/nyte/server/supervisor"
	"github.com/interfaces-lab/nyte/server/tree"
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

//nolint:paralleltest // It times the stop, so it doesn't run beside the package's other tests.
func TestStoppingAParentStopsItsChildrenAtOnce(t *testing.T) {
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": t.TempDir()}).AssertOK()
	s.say("go", "steer")
	s.claims()

	parent := s.held

	var groups []int

	for i := range 3 {
		call := fmt.Sprintf("c%d", i)
		parent.Append(enginetest.ToolCall(call, "delegate", params{"task": "task " + call, "background": true})).AssertOK()
		delegated(t, parent.Call("tools.call", params{"call": call}))

		fifo, pid := pidFifo(t, call)
		child := s.engine.Claim()
		child.Append(enginetest.ToolCall("sh", "shell", params{"command": `trap '' TERM; echo $$ > '` + fifo + `'; exec sleep 600`})).AssertOK()
		child.Watch("tools.call", params{"call": "sh"})
		groups = append(groups, pid())
	}

	began := time.Now()
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": parent.ID}).AssertOK()

	if took := time.Since(began); took > 2500*time.Millisecond {
		t.Errorf("stopping a run whose 3 children each ran a command that ignores SIGTERM took %v, want under 2.5s", took)
	}

	for _, group := range groups {
		if !gone(-group) {
			t.Errorf("process group %d was left running after runs.stop answered", group)
		}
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
	lease.Next().Equals("state", "stopping")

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
