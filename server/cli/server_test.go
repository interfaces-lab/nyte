package cli_test

import (
	"bufio"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/cli"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

const stopping = "NYTE_TEST_STOPPING"

var nyte string

func TestMain(m *testing.M) {
	if since := os.Getenv(hangsInStop); since != "" {
		hangInStop(os.Args[4], since)
	}
	if filepath.Base(os.Args[0]) == "nyte" {
		os.Exit(cli.Main("dev", os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
	}
	if lsptest.Served() {
		return
	}
	if os.Getenv(stopping) != "" {
		ctx, stop := cli.StopOnSignal()
		fmt.Println("running")
		<-ctx.Done()
		stop()
		fmt.Println("stopping")
		time.Sleep(time.Hour)
		return
	}

	// Ensure children inherit SIG_DFL for SIGHUP even when go test runs with SIGHUP ignored.
	if signal.Ignored(syscall.SIGHUP) {
		signal.Notify(make(chan os.Signal, 1), syscall.SIGHUP)
	}

	dir, err := os.MkdirTemp("", "nyte-cli-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	if err := os.Setenv("NYTE_HOME", filepath.Join(dir, "home")); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	if err := os.Setenv("GORACE", "atexit_sleep_ms=0"); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	nyte = filepath.Join(dir, "nyte")
	if err := copyTestBinary(nyte); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	code := m.Run()
	_ = os.RemoveAll(dir)
	os.Exit(code)
}

func copyTestBinary(to string) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	binary, err := os.ReadFile(self)
	if err != nil {
		return err
	}
	return os.WriteFile(to, binary, 0o700)
}

func shortHome(t *testing.T, prefix string) string {
	t.Helper()

	home, err := os.MkdirTemp("/tmp", prefix) //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) })

	return home
}

func runNyte(t *testing.T, home string, args ...string) (stdout, stderr string, code int) {
	t.Helper()

	if home != "" {
		args = append(args, "--home", home)
	}
	cmd := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, args...)
	var out, errBuf strings.Builder
	cmd.Stdout, cmd.Stderr = &out, &errBuf

	err := cmd.Run()
	if exited, ok := errors.AsType[*exec.ExitError](err); ok {
		return out.String(), errBuf.String(), exited.ExitCode()
	}
	if err != nil {
		t.Fatal(err)
	}

	return out.String(), errBuf.String(), 0
}

func serve(t *testing.T, env ...string) string {
	t.Helper()

	home := shortHome(t, "nf-")
	server := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, "server", "run", "--home", home, "--engine=false")
	server.Env = append(os.Environ(), env...)
	server.Stdout, server.Stderr = t.Output(), t.Output()
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = server.Process.Signal(syscall.SIGTERM)
		if err := server.Wait(); err != nil {
			t.Errorf("server exited with %v", err)
		}
	})

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
		if err == nil {
			_ = owner.Close()

			return home
		}
		if time.Now().After(deadline) {
			t.Fatalf("server never answered: %v", err)
		}
	}
}

// serveTrusting is serve for an owner who trusts the test's temporary folders,
// whose own language servers are then started.
func serveTrusting(t *testing.T, env ...string) string {
	t.Helper()

	home := serve(t, env...)
	trustTemporary(t, home)

	return home
}

func trustTemporary(t *testing.T, home string) {
	t.Helper()

	owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = owner.Close() }()
	if err := owner.Call(t.Context(), "workspace.trust", map[string]any{"folder": filepath.Dir(t.TempDir()), "trusted": true}, nil); err != nil {
		t.Fatal(err)
	}
}

func TestASecondSignalWhileStoppingExitsAtOnce(t *testing.T) {
	t.Parallel()

	for _, sig := range []syscall.Signal{syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP} {
		t.Run(sig.String(), func(t *testing.T) {
			t.Parallel()

			server := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^$")
			server.Env = append(os.Environ(), stopping+"=1")
			stdout, err := server.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := server.Start(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = server.Process.Kill() })

			lines := bufio.NewScanner(stdout)
			expect := func(line string) {
				t.Helper()
				if !lines.Scan() || lines.Text() != line {
					t.Fatalf("server said %q, want %q", lines.Text(), line)
				}
			}

			expect("running")
			if err := server.Process.Signal(sig); err != nil {
				t.Fatal(err)
			}
			expect("stopping")

			exited := make(chan error, 1)
			go func() { exited <- server.Wait() }()
			if err := server.Process.Signal(sig); err != nil {
				t.Fatal(err)
			}

			select {
			case err := <-exited:
				if ended, ok := errors.AsType[*exec.ExitError](err); !ok || ended.Sys().(syscall.WaitStatus).Signal() != sig {
					t.Errorf("after second %v server ended with %v, want signal %v", sig, err, sig)
				}
			case <-time.After(10 * time.Second):
				t.Errorf("server still stopping 10s after second %v", sig)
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

	cmd := exec.CommandContext(t.Context(), nyte, "--resume")
	cmd.Env = append(os.Environ(), "NYTE_EXECUTABLE=/stale/nyte")
	printed, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := filepath.EvalSymlinks(nyte)
	if err != nil {
		t.Fatal(err)
	}
	if want := resolved + " --resume"; string(printed) != want {
		t.Errorf("nyte-tui got %q, want %q", printed, want)
	}
}

func TestRenamingTheServerIsWhatItThenSaysItIsCalled(t *testing.T) {
	t.Parallel()

	home := serve(t)

	if stdout, stderr, code := runNyte(t, home, "server", "rename", "Studio"); code != 0 || stdout != "" || !strings.Contains(stderr, "Renamed the Nyte server") || !strings.Contains(stderr, "Studio") {
		t.Errorf("nyte server rename Studio = exit %d, stdout=%q stderr=%q", code, stdout, stderr)
	}
	if stdout, _, code := runNyte(t, home, "api", "call", "server.version"); code != 0 || !strings.Contains(stdout, `"name":"Studio"`) {
		t.Errorf("after the rename server.version = exit %d, %q, want the name Studio", code, stdout)
	}
	if stdout, _, code := runNyte(t, home, "api", "call", "server.watch", "--first"); code != 0 || strings.Count(stdout, `"name":"Studio"`) != 1 {
		t.Errorf("nyte api call server.watch --first = exit %d, %q, want one event naming Studio", code, stdout)
	}
	if stdout, _, code := runNyte(t, home, "server", "status"); code != 0 || !strings.Contains(stdout, "Studio") {
		t.Errorf("after the rename nyte server status = exit %d, %q, want it to name the server Studio", code, stdout)
	}
	if _, stderr, code := runNyte(t, home, "server", "rename"); code != 2 || !strings.Contains(stderr, "takes one name") {
		t.Errorf("nyte server rename with no name = exit %d, %q", code, stderr)
	}
}

func TestPairingNeedsATerminalAndDevicesAreListedAndRemovedByKey(t *testing.T) {
	t.Parallel()

	home := serve(t)

	if _, stderr, code := runNyte(t, home, "server", "pair"); code != 2 || !strings.Contains(stderr, "Can't pair a device without a terminal to confirm it on") {
		t.Errorf("nyte server pair without a terminal = exit %d, %q", code, stderr)
	}
	if stdout, stderr, code := runNyte(t, home, "server", "devices"); code != 0 || stdout != "" || strings.TrimSpace(stderr) != "No paired devices." {
		t.Errorf("nyte server devices = exit %d, stdout=%q stderr=%q", code, stdout, stderr)
	}
	if stdout, _, code := runNyte(t, home, "server", "devices", "--json"); code != 0 || strings.TrimSpace(stdout) != "[]" {
		t.Errorf("nyte server devices --json = exit %d, stdout=%q, want []", code, stdout)
	}
	unknown := "nodekey:" + strings.Repeat("0", 64)
	if _, stderr, code := runNyte(t, home, "server", "devices", "remove", unknown); code != 1 || !strings.Contains(stderr, "No device with that key is paired") || !strings.Contains(stderr, "nyte server devices") {
		t.Errorf("removing unknown device = exit %d, %q", code, stderr)
	}
	if _, stderr, code := runNyte(t, home, "server", "devices", "remove", "phone"); code != 2 || !strings.Contains(stderr, "nodekey:") {
		t.Errorf("removing device by name = exit %d, %q", code, stderr)
	}
}

func TestHelpAndJSONErrorContract(t *testing.T) {
	t.Parallel()

	for _, args := range [][]string{{"server", "help"}, {"api", "help"}, {"help", "server"}} {
		stdout, stderr, code := runNyte(t, "", args...)
		if code != 0 || !strings.Contains(stdout, "Usage:") || stderr != "" {
			t.Errorf("nyte %v = exit %d, stdout=%q stderr=%q; want exit 0 help on stdout", args, code, stdout, stderr)
		}
	}

	if _, stderr, code := runNyte(t, "", "help", "nonexistent"); code != 2 || !strings.Contains(stderr, `has no command "nonexistent"`) {
		t.Errorf("nyte help nonexistent = exit %d, %q; want exit 2", code, stderr)
	}

	emptyHome := shortHome(t, "nc-")
	for _, args := range [][]string{{"api", "list", "--json"}, {"server", "devices", "--json"}} {
		stdout, stderr, code := runNyte(t, emptyHome, args...)
		if code != 2 || stdout != "" {
			t.Errorf("nyte %v on stopped server = exit %d, stdout=%q stderr=%q; want exit 2", args, code, stdout, stderr)
		}
		var doc struct {
			Status string `json:"status"`
			Reason string `json:"reason"`
		}
		if err := json.Unmarshal([]byte(stderr), &doc); err != nil {
			t.Fatalf("nyte %v stderr %q isn't JSON: %v", args, stderr, err)
		}
		if doc.Status != "action_required" || doc.Reason != "server_not_running" {
			t.Errorf("nyte %v JSON error = %+v, want status=action_required reason=server_not_running", args, doc)
		}
	}
}

func TestAQRCodeIsDrawnTwoRowsToALineInsideAMargin(t *testing.T) {
	t.Parallel()

	drawn := strings.Split(strings.TrimSuffix(cli.DrawQR([]string{"10", "01"}), "\n"), "\n")
	if len(drawn) != 5 {
		t.Fatalf("2-module QR drawn in %d lines, want 5", len(drawn))
	}
	if want := "████▄▀████"; drawn[2] != want || drawn[0] != strings.Repeat("█", 10) {
		t.Errorf("QR row 2 = %q, want %q between margin rows", drawn[2], want)
	}
}
