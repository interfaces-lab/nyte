package cli_test

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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

func TestPairingNeedsATerminalAndDevicesAreListedAndRemovedByKey(t *testing.T) {
	t.Parallel()

	home := serve(t)
	run := func(args ...string) (string, string, int) {
		t.Helper()

		cmd := exec.CommandContext(t.Context(), nyte, append(args, "--home", home)...)

		var stdout, stderr strings.Builder
		cmd.Stdout, cmd.Stderr = &stdout, &stderr

		err := cmd.Run()

		var exited *exec.ExitError
		if errors.As(err, &exited) {
			return stdout.String(), stderr.String(), exited.ExitCode()
		}

		if err != nil {
			t.Fatal(err)
		}

		return stdout.String(), stderr.String(), 0
	}

	if _, stderr, code := run("server", "pair"); code != 2 || !strings.Contains(stderr, "Can't pair a device without a terminal to confirm it on") {
		t.Errorf("nyte server pair without a terminal exited %d with %q, want 2 saying it needs one", code, stderr)
	}

	if stdout, stderr, code := run("server", "devices"); code != 0 || stdout != "" || strings.TrimSpace(stderr) != "No paired devices." {
		t.Errorf("nyte server devices with none paired printed %q, %q and exited %d, want only the note", stdout, stderr, code)
	}

	if stdout, _, code := run("server", "devices", "--json"); code != 0 || strings.TrimSpace(stdout) != "[]" {
		t.Errorf("nyte server devices --json with none paired printed %q and exited %d, want []", stdout, code)
	}

	unknown := "nodekey:" + strings.Repeat("0", 64)
	if _, stderr, code := run("server", "devices", "remove", unknown); code != 1 || !strings.Contains(stderr, "No device with that key is paired") || !strings.Contains(stderr, "nyte server devices") {
		t.Errorf("removing a device that isn't paired exited %d with %q, want 1 saying so and pointing at the list", code, stderr)
	}

	if _, stderr, code := run("server", "devices", "remove", "phone"); code != 2 || !strings.Contains(stderr, "nodekey:") {
		t.Errorf("removing a device by a name exited %d with %q, want 2 asking for its key", code, stderr)
	}
}

func TestAQRCodeIsDrawnTwoRowsToALineInsideAMargin(t *testing.T) {
	t.Parallel()

	drawn := strings.Split(strings.TrimSuffix(cli.DrawQR([]string{"10", "01"}, false), "\n"), "\n")

	if len(drawn) != 5 {
		t.Fatalf("a 2-module code was drawn in %d lines, want 5: ten rows with the margin, two to a line", len(drawn))
	}

	want := "████▄▀████"
	if drawn[2] != want || drawn[0] != strings.Repeat("█", 10) {
		t.Errorf("the line with the code is %q, want %q between lines of margin", drawn[2], want)
	}
}
