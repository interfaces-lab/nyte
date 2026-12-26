package cli_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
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
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, f.text, f.mode); err != nil {
			t.Fatal(err)
		}
	}

	seedDatabase(t, home)
	server := exec.CommandContext(context.WithoutCancel(t.Context()), binary, append([]string{"server", "run", "--home", home}, args...)...)
	server.Env = env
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

	var written []byte
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if written, err = os.ReadFile(filepath.Join(home, "engine-env")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("engine never started")
		}
	}

	engineEnv = map[string]string{}
	for line := range strings.SplitSeq(string(written), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			engineEnv[k] = v
		}
	}
	if argvText, err := os.ReadFile(filepath.Join(home, "engine-argv")); err == nil {
		argv = strings.Fields(string(argvText))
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
	if want := filepath.Join(home, "server", "bin") + ":" + tools + ":"; !strings.HasPrefix(got["PATH"], want) {
		t.Errorf("engine PATH = %q, want it to begin with the server's link to itself, %q", got["PATH"], want)
	}
}

func TestANyteCommandAChatRunsReachesTheServerThatRunsTheChat(t *testing.T) {
	t.Parallel()

	other := t.TempDir()
	if err := os.WriteFile(filepath.Join(other, "nyte"), []byte("#!/bin/sh\necho another nyte\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	home := serve(t, "NYTE_HOME="+filepath.Join(other, "home"), "PATH="+other+":"+os.Getenv("PATH"))

	owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	engine, err := client.Dial(t.Context(), filepath.Join(home, "server", "engine.sock"))
	if err != nil {
		t.Fatal(err)
	}

	chat := nytetest.NewID("chat")
	if err := owner.Call(t.Context(), "chats.create", map[string]string{"id": chat}, nil); err != nil {
		t.Fatal(err)
	}
	if err := owner.Call(t.Context(), "chats.send", map[string]string{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}, nil); err != nil {
		t.Fatal(err)
	}
	claimed := make(chan string, 1)
	go func() {
		defer close(claimed)
		err := engine.Stream(context.WithoutCancel(t.Context()), "runs.claim", map[string]bool{"wait": true}, func(event jsontext.Value) error {
			var claim struct {
				Run struct {
					ID string `json:"id"`
				} `json:"run"`
			}
			if err := json.Unmarshal(event, &claim); err != nil {
				return err
			}
			select {
			case claimed <- claim.Run.ID:
			default:
			}
			return nil
		}, nil)
		if !errors.Is(err, client.ErrClosed) {
			t.Errorf("the claim ended with %v, want it held until the engine hangs up", err)
		}
	}()
	run := <-claimed
	t.Cleanup(func() {
		_, _ = owner.Close(), engine.Close()
		for range claimed {
		}
	})

	reached := func(how, printed string) {
		t.Helper()

		var status struct {
			State     string `json:"state"`
			Home      string `json:"home"`
			Build     string `json:"build"`
			ThisBuild string `json:"this_build"`
		}
		if err := json.Unmarshal([]byte(printed), &status); err != nil || status.State != "running" || status.Home != home || status.Build != status.ThisBuild {
			t.Errorf("nyte server status from %s printed %q (%v), want the server at %s, running the build that asked", how, printed, err, home)
		}
	}
	shell := func(input map[string]any) string {
		t.Helper()

		var ran struct {
			Output string `json:"output"`
		}
		if err := engine.Call(t.Context(), "tools.run", map[string]any{"run": run, "name": "shell", "input": input}, &ran); err != nil {
			t.Fatal(err)
		}
		return ran.Output
	}

	reached("a shell command", shell(map[string]any{"command": "nyte server status --json"}))

	told := filepath.Join(other, "told")
	if err := syscall.Mkfifo(told, 0o600); err != nil {
		t.Fatal(err)
	}
	shell(map[string]any{"command": "nyte server status --json > '" + told + "'", "background": true})
	printed, err := os.ReadFile(told)
	if err != nil {
		t.Fatal(err)
	}
	reached("a background job", string(printed))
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

func TestASwappedLinkNeverChangesTheBuildARunningServerStartsItsEngineFrom(t *testing.T) {
	t.Parallel()

	for _, how := range []string{"start", "run"} {
		t.Run(how, func(t *testing.T) {
			t.Parallel()

			swapUnderServer(t, how)
		})
	}
}

func swapUnderServer(t *testing.T, how string) {
	t.Helper()

	home, tools, installed, newer := shortHome(t, "nk-"), t.TempDir(), t.TempDir(), t.TempDir()
	built, err := os.ReadFile(nyte)
	if err != nil {
		t.Fatal(err)
	}

	marker := filepath.Join(newer, "ran")
	for _, f := range []fakeFile{
		{filepath.Join(installed, "nyte"), built, 0o755},
		{filepath.Join(installed, "nyte-agent.cjs"), []byte("// the running build's engine\n"), 0o644},
		{filepath.Join(newer, "nyte"), []byte("#!/bin/sh\n: > '" + marker + "'\nexit 1\n"), 0o755},
		{filepath.Join(newer, "nyte-agent.cjs"), []byte("// the newer build's engine\n"), 0o644},
		{filepath.Join(tools, "node"), []byte("#!/bin/sh\necho $$ \"$1\" >> engine-starts\nexec /bin/sleep 600\n"), 0o755},
	} {
		if err := os.WriteFile(f.path, f.text, f.mode); err != nil {
			t.Fatal(err)
		}
	}

	link := filepath.Join(t.TempDir(), "nyte")
	if err := os.Symlink(filepath.Join(installed, "nyte"), link); err != nil {
		t.Fatal(err)
	}

	env := append(os.Environ(), "PATH="+tools+":"+os.Getenv("PATH"))
	command := func(executable string, args ...string) *exec.Cmd {
		cmd := exec.CommandContext(context.WithoutCancel(t.Context()), executable, append(args, "--home", home)...)
		cmd.Env = env
		return cmd
	}

	switch how {
	case "start":
		if out, err := command(link, "server", "start").CombinedOutput(); err != nil {
			t.Fatalf("nyte server start: %v\n%s", err, out)
		}
		t.Cleanup(func() {
			if out, err := command(filepath.Join(installed, "nyte"), "server", "stop").CombinedOutput(); err != nil {
				t.Errorf("nyte server stop: %v\n%s", err, out)
			}
		})
	case "run":
		server := command(link, "server", "run")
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
	}

	starts := func(n int) [][]string {
		t.Helper()

		for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
			written, _ := os.ReadFile(filepath.Join(home, "engine-starts"))
			var lines [][]string
			for line := range strings.Lines(string(written)) {
				lines = append(lines, strings.Fields(line))
			}
			if len(lines) >= n {
				return lines
			}
			if time.Now().After(deadline) {
				t.Fatalf("the engine started %d times, want %d", len(lines), n)
			}
		}
	}

	first := starts(1)[0]

	swapped := link + ".new"
	if err := os.Symlink(filepath.Join(newer, "nyte"), swapped); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(swapped, link); err != nil {
		t.Fatal(err)
	}

	pid, err := strconv.Atoi(first[0])
	if err != nil {
		t.Fatal(err)
	}
	if err := syscall.Kill(pid, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}

	again := starts(2)[1]
	if want := filepath.Join(installed, "nyte-agent.cjs"); !strings.HasSuffix(first[1], want) || !strings.HasSuffix(again[1], want) {
		t.Errorf("the engine ran %s, then %s after the link moved, want %s both times", first[1], again[1], want)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Error("the server ran the newer build the link moved to")
	}
}
