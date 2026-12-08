package cli_test

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestTheEngineIsToldTheServersHome(t *testing.T) {
	t.Parallel()

	home, err := os.MkdirTemp("/tmp", "ne-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(home) })

	installed, tools := t.TempDir(), t.TempDir()
	binary := filepath.Join(installed, "nyte")

	built, err := os.ReadFile(nyte)
	if err != nil {
		t.Fatal(err)
	}

	writes := []struct {
		path string
		text []byte
		mode os.FileMode
	}{
		{binary, built, 0o755},
		{filepath.Join(installed, "nyte-agent.cjs"), []byte("// the engine stands in here\n"), 0o644},
		{filepath.Join(tools, "node"), []byte("#!/bin/sh\nenv > engine-env.part && mv engine-env.part engine-env\nexec sleep 600\n"), 0o755},
	}

	for _, w := range writes {
		if writeErr := os.WriteFile(w.path, w.text, w.mode); writeErr != nil {
			t.Fatal(writeErr)
		}
	}

	var log bytes.Buffer

	server := exec.CommandContext(context.WithoutCancel(t.Context()), binary, "server", "run", "--home", home)
	server.Env = append(os.Environ(), "PATH="+tools+":"+os.Getenv("PATH"), "NYTE_HOME=/somewhere/else")
	server.Stdout, server.Stderr = &log, &log

	if startErr := server.Start(); startErr != nil {
		t.Fatal(startErr)
	}

	t.Cleanup(func() {
		_ = server.Process.Signal(syscall.SIGTERM)

		if waitErr := server.Wait(); waitErr != nil {
			t.Errorf("the server exited with %v:\n%s", waitErr, log.String())
		}
	})

	var env []byte

	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if env, err = os.ReadFile(filepath.Join(home, "engine-env")); err == nil {
			break
		}

		if time.Now().After(deadline) {
			t.Fatalf("the engine never started:\n%s", log.String())
		}
	}

	var told []string

	for line := range strings.SplitSeq(string(env), "\n") {
		if strings.HasPrefix(line, "NYTE_HOME=") {
			told = append(told, line)
		}
	}

	if want := "NYTE_HOME=" + home; len(told) != 1 || told[0] != want {
		t.Errorf("the engine was started with %q, want only %s: the home the server runs in, not the one it inherited", told, want)
	}
}
