package supervisor_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"go.uber.org/goleak"

	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const (
	playServer = "NYTE_TEST_SERVER_RUNS"
	daemon     = "NYTE_TEST_DAEMON"
	hold       = "NYTE_TEST_HOLD"
	record     = "NYTE_TEST_RECORD"
	unguarded  = "NYTE_TEST_UNGUARDED"
	playFirst  = "NYTE_TEST_SERVER_RUNS_FIRST"
)

func TestMain(m *testing.M) {
	switch {
	case os.Getenv(daemon) != "":
		left := exec.CommandContext(context.Background(), os.Args[0])
		left.Env = append(os.Environ(), daemon+"=", hold+"="+os.Getenv(daemon))
		left.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		_ = left.Start()
		os.Exit(0)
	case os.Getenv(record) != "":
		_ = os.WriteFile(os.Getenv(record), []byte(strconv.Itoa(os.Getpid())), 0o600)
		time.Sleep(10 * time.Minute)
		os.Exit(0)
	case os.Getenv(hold) != "":
		held, _ := os.OpenFile(os.Getenv(hold), os.O_WRONLY, 0)
		time.Sleep(10 * time.Minute)
		_ = held.Close()
		os.Exit(0)
	case os.Getenv(unguarded) != "":
		_ = os.Remove(os.Args[0])
		_, err := supervisor.Run(context.Background(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", "echo ran"}, Dir: os.TempDir(), Output: os.Stdout})
		fmt.Println(errors.Is(err, os.ErrNotExist))
		os.Exit(0)
	case os.Getenv(playServer) != "":
		for _, script := range []string{os.Getenv(playFirst), os.Getenv(playServer)} {
			_, _ = supervisor.Run(context.Background(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", script}, Dir: os.TempDir(), Output: os.Stdout})
		}
		os.Exit(0)
	}
	goleak.VerifyTestMain(m)
}

func mkfifo(t *testing.T, dir, name string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// endsWithItsServer kills a server once its command, which holds fifo open, has
// printed a line: a server passes output on only after it told its guard of the
// command.
func endsWithItsServer(t *testing.T, fifo string, env ...string) {
	t.Helper()

	server := exec.CommandContext(t.Context(), os.Args[0])
	server.Env = append(os.Environ(), env...)
	printed, err := server.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	child, err := os.Open(fifo)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Close()
	if _, err := printed.Read(make([]byte, 1)); err != nil {
		t.Fatal(err)
	}

	if err := server.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = server.Wait()

	if left, err := io.ReadAll(child); err != nil || len(left) != 0 {
		t.Errorf("the command wrote %q, %v; want EOF", left, err)
	}
}

func TestACommandEndsWhenItsServerIsKilled(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		prepare string
	}{
		{name: "background process"},
		{name: "process ignoring SIGTERM", prepare: "trap '' TERM; "},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			fifo := mkfifo(t, t.TempDir(), "hold")
			endsWithItsServer(t, fifo, playServer+"="+c.prepare+"sleep 600 > '"+fifo+"' & echo started; wait")
		})
	}
}

func TestEverythingACommandStartedEndsWithIt(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		leave func(pipe string) string
		env   func(pipe string) []string
	}{
		{name: "own process group", leave: func(pipe string) string { return "set -m; sleep 600 > '" + pipe + "' &" }},
		{name: "own session", leave: func(string) string { return "'" + os.Args[0] + "'" }, env: func(pipe string) []string { return []string{daemon + "=" + pipe} }},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			folder := t.TempDir()
			pipe, release := mkfifo(t, folder, "hold"), mkfifo(t, folder, "release")

			command := supervisor.Command{Path: "/bin/sh", Args: []string{"-c", c.leave(pipe) + "\nread line < '" + release + "'"}, Dir: folder}
			if c.env != nil {
				command.Env = c.env(pipe)
			}

			opened := make(chan *os.File, 1)
			go func() {
				held, _ := os.Open(pipe)
				opened <- held
			}()

			ran := make(chan error, 1)
			go func() {
				_, err := supervisor.Run(t.Context(), command)
				ran <- err
			}()

			var held *os.File
			select {
			case held = <-opened:
			case <-time.After(10 * time.Second):
				t.Fatalf("%s never opened its pipe", c.name)
			}
			defer func() { _ = held.Close() }()

			if err := os.WriteFile(release, []byte("\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := <-ran; err != nil {
				t.Fatal(err)
			}

			ended := make(chan struct{})
			go func() {
				_, _ = io.ReadAll(held)
				close(ended)
			}()
			select {
			case <-ended:
			case <-time.After(5 * time.Second):
				t.Errorf("%s is still running after its command ended", c.name)
			}
		})
	}
}

func TestCancelStopsCommandBeforeReturning(t *testing.T) {
	t.Parallel()

	fifo := mkfifo(t, t.TempDir(), "hold")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	type result struct {
		exit supervisor.Exit
		err  error
	}
	done := make(chan result, 1)
	go func() {
		exit, err := supervisor.Run(ctx, supervisor.Command{Path: "/bin/sh", Args: []string{"-c", "sleep 600 > '" + fifo + "'"}, Dir: t.TempDir()})
		done <- result{exit, err}
	}()

	child, err := os.Open(fifo)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = child.Close() }()

	cancel()
	got := <-done
	if got.err != nil || !got.exit.Killed {
		t.Fatalf("Run = %+v, %v; want Killed=true, err=nil", got.exit, got.err)
	}
	if left, err := io.ReadAll(child); err != nil || len(left) != 0 {
		t.Errorf("child still open after Run returned: %q, %v", left, err)
	}
}

func TestAProcessOnItsWayIntoASessionOfItsOwnEndsWithItsCommand(t *testing.T) {
	t.Parallel()

	if _, err := exec.LookPath("perl"); err != nil {
		t.Skip("needs perl")
	}

	folder := t.TempDir()
	written := filepath.Join(folder, "pid")
	leave := "perl -MPOSIX -e 'fork and exit; POSIX::setsid(); select(undef, undef, undef, 0.3); exec @ARGV' '" + os.Args[0] + "'"
	if _, err := supervisor.Run(t.Context(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", leave}, Dir: folder, Env: []string{record + "=" + written}}); err != nil {
		t.Fatal(err)
	}

	time.Sleep(time.Second)

	raw, err := os.ReadFile(written)
	if err != nil {
		return
	}
	if pid, _ := strconv.Atoi(string(raw)); pid > 0 && syscall.Kill(pid, 0) == nil {
		_ = syscall.Kill(pid, syscall.SIGKILL)
		t.Error("escaped perl child is still running after its command ended")
	}
}

func TestOutputKeepsWholeLinesOfTheHeadAndTheTail(t *testing.T) {
	t.Parallel()

	var lines []string
	for n := range 10000 {
		lines = append(lines, fmt.Sprintf("%07d\n", n))
	}
	cases := []struct {
		name, before, after, want string
	}{
		{"lines end where the cut does", "", "", strings.Join(lines[:1024], "") + "[… 47232 bytes cut …]\n" + strings.Join(lines[6928:], "")},
		{"lines broken by the cut", "x", "y", "x" + strings.Join(lines[:1023], "") + "[… 47248 bytes cut …]\n" + strings.Join(lines[6929:], "") + "y"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			exit, err := supervisor.Run(t.Context(), supervisor.Command{
				Path: "/bin/sh",
				Args: []string{"-c", "printf '" + c.before + "'; seq -f %07g 0 9999; printf '" + c.after + "'"},
				Dir:  t.TempDir(),
			})
			if err != nil {
				t.Fatal(err)
			}
			if exit.Output != c.want {
				t.Errorf("the output is %d bytes around %q, want %d bytes around %q", len(exit.Output), exit.Output[8170:8220], len(c.want), c.want[8170:8220])
			}
		})
	}
}

func TestACommandNothingCouldEndIsNotStarted(t *testing.T) {
	t.Parallel()

	t.Run("without a guard", func(t *testing.T) {
		t.Parallel()

		server := filepath.Join(t.TempDir(), "server")
		if err := exec.CommandContext(t.Context(), "cp", os.Args[0], server).Run(); err != nil {
			t.Fatal(err)
		}
		playing := exec.CommandContext(t.Context(), server)
		playing.Env = append(os.Environ(), unguarded+"=1")
		printed, err := playing.CombinedOutput()

		if err != nil || string(printed) != "true\n" {
			t.Errorf("a server whose guard can't start printed %q, %v; want only that the guard doesn't exist", printed, err)
		}
	})

	t.Run("without a record of it", func(t *testing.T) {
		t.Parallel()

		dir := filepath.Join(t.TempDir(), "trees")
		ledger, err := tree.OpenLedger(dir, time.Second)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Remove(dir); err != nil {
			t.Fatal(err)
		}
		exit, err := supervisor.Run(t.Context(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", "echo ran"}, Ledger: ledger})

		if !errors.Is(err, os.ErrNotExist) || exit.Output != "" {
			t.Errorf("Run = %+v, %v; want nothing run, because the ledger's folder is gone", exit, err)
		}
	})
}

func TestAnotherGuardTakesOverFromOneThatDied(t *testing.T) {
	t.Parallel()

	fifo := mkfifo(t, t.TempDir(), "hold")
	// The server's children are its guard and the command that ends it.
	endsWithItsServer(t, fifo, playFirst+"=for child in $(pgrep -P $PPID); do [ $child = $$ ] || kill -9 $child; done", playServer+"=echo started; exec sleep 600 > '"+fifo+"'")
}
