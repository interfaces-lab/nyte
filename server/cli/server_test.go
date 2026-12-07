package cli_test

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/cli"
)

// stopping is set in the process TestASecondSignalWhileStoppingExitsAtOnce
// starts: it takes the server's signals, and once the first arrives it says
// so and drains forever, as a server whose calls won't end does.
const stopping = "NYTE_TEST_STOPPING"

func stopForever() {
	ctx, stop := cli.StopOnSignal()
	defer stop()

	fmt.Println("running")
	<-ctx.Done()
	fmt.Println("stopping")
	time.Sleep(time.Hour)
}

// TestASecondSignalWhileStoppingExitsAtOnce signals a server that is
// stopping and can't finish, then signals it again. The second signal ends
// it at once, as the owner pressing Ctrl+C twice expects.
func TestASecondSignalWhileStoppingExitsAtOnce(t *testing.T) {
	t.Parallel()

	for _, sig := range []syscall.Signal{syscall.SIGINT, syscall.SIGTERM} {
		t.Run(sig.String(), func(t *testing.T) {
			t.Parallel()

			server := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^$")
			server.Env = append(os.Environ(), stopping+"=1")

			said, err := server.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}

			if err := server.Start(); err != nil {
				t.Fatal(err)
			}

			t.Cleanup(func() { _ = server.Process.Kill() })

			exited := make(chan error, 1)
			lines := bufio.NewScanner(said)

			expect := func(line string) {
				t.Helper()

				if !lines.Scan() || lines.Text() != line {
					t.Fatalf("the server said %q, want %q", lines.Text(), line)
				}
			}

			expect("running")

			if err := server.Process.Signal(sig); err != nil {
				t.Fatal(err)
			}

			expect("stopping")

			go func() { exited <- server.Wait() }()

			if err := server.Process.Signal(sig); err != nil {
				t.Fatal(err)
			}

			select {
			case err := <-exited:
				var ended *exec.ExitError
				if !errors.As(err, &ended) || ended.Sys().(syscall.WaitStatus).Signal() != sig {
					t.Errorf("after the second %v the server ended with %v, want it ended by the signal", sig, err)
				}
			case <-time.After(10 * time.Second):
				t.Errorf("the server was still stopping 10s after a second %v", sig)
			}
		})
	}
}

func TestTheChatAppLearnsWhichNyteOpenedIt(t *testing.T) {
	t.Parallel()

	app := filepath.Join(filepath.Dir(nyte), "nyte-tui")
	if err := os.WriteFile(app, []byte("#!/bin/sh\nprintf '%s %s' \"$NYTE_EXECUTABLE\" \"$*\"\n"), 0o700); err != nil {
		t.Fatal(err)
	}

	printed, err := exec.CommandContext(t.Context(), nyte, "--resume").Output()
	if err != nil {
		t.Fatal(err)
	}

	resolved, err := filepath.EvalSymlinks(nyte)
	if err != nil {
		t.Fatal(err)
	}

	if want := resolved + " --resume"; string(printed) != want {
		t.Errorf("nyte-tui got %q, want %q: the path of the nyte that opened it, then the options", printed, want)
	}
}
