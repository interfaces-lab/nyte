package supervisor_test

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/supervisor"
)

// playServer names the command this test binary runs when it is started to
// stand in for a server.
const playServer = "NYTE_TEST_SERVER_RUNS"

// daemon and hold name the modes this test binary runs in to leave a
// process behind in a session of its own, holding a pipe open while it lives.
// record names the mode it runs in to write its pid to a file and wait.
const (
	daemon = "NYTE_TEST_DAEMON"
	hold   = "NYTE_TEST_HOLD"
	record = "NYTE_TEST_RECORD"
)

func TestMain(m *testing.M) {
	if pipe := os.Getenv(daemon); pipe != "" {
		left := exec.CommandContext(context.Background(), os.Args[0])
		left.Env = append(os.Environ(), daemon+"=", hold+"="+pipe)
		left.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		_ = left.Start()

		os.Exit(0)
	}

	if file := os.Getenv(record); file != "" {
		_ = os.WriteFile(file, []byte(strconv.Itoa(os.Getpid())), 0o600)
		time.Sleep(10 * time.Minute)

		os.Exit(0)
	}

	if pipe := os.Getenv(hold); pipe != "" {
		held, _ := os.OpenFile(pipe, os.O_WRONLY, 0)
		time.Sleep(10 * time.Minute)
		_ = held.Close()

		os.Exit(0)
	}

	if command := os.Getenv(playServer); command != "" {
		_, _ = supervisor.Run(context.Background(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", command}, Dir: os.TempDir()})

		os.Exit(0)
	}

	os.Exit(m.Run())
}

func TestACommandEndsWhenItsServerIsKilled(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		prepare string
	}{
		{name: "a command and the process it left in the background"},
		{name: "a command that ignores SIGTERM", prepare: "trap '' TERM; "},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			hold := filepath.Join(t.TempDir(), "hold")

			if err := syscall.Mkfifo(hold, 0o600); err != nil {
				t.Fatal(err)
			}

			server := exec.CommandContext(t.Context(), os.Args[0])
			server.Env = append(os.Environ(), playServer+"="+c.prepare+"sleep 600 > '"+hold+"' & wait")

			if err := server.Start(); err != nil {
				t.Fatal(err)
			}

			// Opening the pipe returns once the background process has opened
			// its end. It then holds the pipe open for as long as it lives, so
			// reading to the end is waiting for it to be gone.
			child, err := os.Open(hold)
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = child.Close() }()

			if err := server.Process.Kill(); err != nil {
				t.Fatal(err)
			}

			_ = server.Wait()

			if left, err := io.ReadAll(child); err != nil || len(left) != 0 {
				t.Errorf("after its server was killed the background process wrote %q, %v; want it gone", left, err)
			}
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
		{name: "a job in a process group of its own", leave: func(pipe string) string { return "set -m; sleep 600 > '" + pipe + "' &" }},
		{name: "a process in a session of its own", leave: func(string) string { return "'" + os.Args[0] + "'" }, env: func(pipe string) []string { return []string{daemon + "=" + pipe} }},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			folder := t.TempDir()
			pipe, release := filepath.Join(folder, "hold"), filepath.Join(folder, "release")

			for _, made := range []string{pipe, release} {
				if err := syscall.Mkfifo(made, 0o600); err != nil {
					t.Fatal(err)
				}
			}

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

			// The command ends once what it left behind holds the pipe.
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

func TestAProcessOnItsWayIntoASessionOfItsOwnEndsWithItsCommand(t *testing.T) {
	t.Parallel()

	if _, err := exec.LookPath("perl"); err != nil {
		t.Skip("needs perl")
	}

	folder := t.TempDir()
	written := filepath.Join(folder, "pid")

	// perl is a platform program on macOS, which shows no environment. The
	// command exits while the process that left is still perl, as it is
	// while a version manager's shim finds the program to run.
	leave := "perl -MPOSIX -e 'fork and exit; POSIX::setsid(); select(undef, undef, undef, 0.3); exec @ARGV' '" + os.Args[0] + "'"
	if _, err := supervisor.Run(t.Context(), supervisor.Command{Path: "/bin/sh", Args: []string{"-c", leave}, Dir: folder, Env: []string{record + "=" + written}}); err != nil {
		t.Fatal(err)
	}

	// What escaped writes its pid as soon as it runs.
	time.Sleep(time.Second)

	raw, err := os.ReadFile(written)
	if err != nil {
		return
	}

	if pid, _ := strconv.Atoi(string(raw)); pid > 0 && syscall.Kill(pid, 0) == nil {
		_ = syscall.Kill(pid, syscall.SIGKILL)

		t.Error("a process that passed through perl into a session of its own is still running after its command ended")
	}
}
