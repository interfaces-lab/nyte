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

type fakeFile struct {
	path string
	text []byte
	mode os.FileMode
}

func runServerWithFakeEngine(t *testing.T, extraFiles []fakeFile, env []string, args ...string) (home string, engineEnv map[string]string, argv []string) {
	t.Helper()

	home = shortHome(t, "ne-")
	installed := t.TempDir()
	binary := filepath.Join(installed, "nyte")
	built, err := os.ReadFile(nyte)
	if err != nil {
		t.Fatal(err)
	}

	files := append([]fakeFile{
		{binary, built, 0o755},
		{filepath.Join(installed, "nyte-agent.cjs"), []byte("// stand-in engine\n"), 0o644},
	}, extraFiles...)
	for _, f := range files {
		path := f.path
		if !filepath.IsAbs(path) {
			path = filepath.Join(installed, path)
		}
		if mkdirErr := os.MkdirAll(filepath.Dir(path), 0o755); mkdirErr != nil {
			t.Fatal(mkdirErr)
		}
		if writeErr := os.WriteFile(path, f.text, f.mode); writeErr != nil {
			t.Fatal(writeErr)
		}
	}

	var log bytes.Buffer
	server := exec.CommandContext(context.WithoutCancel(t.Context()), binary, append([]string{"server", "run", "--home", home}, args...)...)
	server.Env = env
	server.Stdout, server.Stderr = &log, &log
	if startErr := server.Start(); startErr != nil {
		t.Fatal(startErr)
	}
	t.Cleanup(func() {
		_ = server.Process.Signal(syscall.SIGTERM)
		if waitErr := server.Wait(); waitErr != nil {
			t.Errorf("server exited with %v:\n%s", waitErr, log.String())
		}
	})

	var written []byte
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if written, err = os.ReadFile(filepath.Join(home, "engine-env")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("engine never started:\n%s", log.String())
		}
	}

	engineEnv = map[string]string{}
	for line := range strings.SplitSeq(string(written), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			engineEnv[k] = v
		}
	}
	if said, err := os.ReadFile(filepath.Join(home, "engine-argv")); err == nil {
		argv = strings.Fields(string(said))
	}

	return home, engineEnv, argv
}

func TestTheEngineIsToldTheServersHome(t *testing.T) {
	t.Parallel()

	tools := t.TempDir()
	standIn := []byte("#!/bin/sh\n/usr/bin/env > engine-env.part && /bin/mv engine-env.part engine-env\nexec /bin/sleep 600\n")
	env := append(os.Environ(), "PATH="+tools+":"+os.Getenv("PATH"), "NYTE_HOME=/somewhere/else")

	home, got, _ := runServerWithFakeEngine(t, []fakeFile{{filepath.Join(tools, "node"), standIn, 0o755}}, env)
	if got["NYTE_HOME"] != home {
		t.Errorf("engine NYTE_HOME = %q, want %q", got["NYTE_HOME"], home)
	}
}

func TestTheEngineRunsOnTheNodeItIsGivenAsNode(t *testing.T) {
	t.Parallel()

	standIn := []byte("#!/bin/sh\n/usr/bin/env > engine-env.part && printf '%s\\n' \"$0\" \"$@\" > engine-argv && /bin/mv engine-env.part engine-env\nexec /bin/sleep 600\n")
	_, got, argv := runServerWithFakeEngine(t, []fakeFile{{"../MacOS/Nyte", standIn, 0o755}}, os.Environ(), "--node", "../MacOS/Nyte")

	if len(argv) != 3 || !strings.HasSuffix(argv[0], "/MacOS/Nyte") || !strings.HasSuffix(argv[1], "/nyte-agent.cjs") || !strings.HasSuffix(argv[2], "/server/engine.sock") {
		t.Errorf("engine argv = %q, want --node, nyte-agent.cjs, engine.sock", argv)
	}
	if got["ELECTRON_RUN_AS_NODE"] != "1" {
		t.Errorf("ELECTRON_RUN_AS_NODE = %q, want 1", got["ELECTRON_RUN_AS_NODE"])
	}
}
