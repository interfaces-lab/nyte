package cli_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

// slowShell is a login shell that prints its environment only once the file
// release is made, and a git that notes each time it runs without what that
// shell exports.
func slowShell(t *testing.T) (env []string, release, early string) {
	t.Helper()

	dir := t.TempDir()
	release, early = filepath.Join(dir, "release"), filepath.Join(dir, "early")
	git, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	shell := filepath.Join(dir, "shell")
	for path, text := range map[string]string{
		shell:                            "#!/bin/sh\necho $$ > " + dir + "/pid\nwhile [ ! -f " + release + " ]; do /bin/sleep 0.02; done\nexport FROM_SHELL=1\nfor arg in \"$@\"; do script=\"$arg\"; done\neval \"$script\"\n",
		filepath.Join(dir, "bin", "git"): "#!/bin/sh\n[ -n \"$FROM_SHELL\" ] || echo \"$@\" >> " + early + "\nexec " + git + " \"$@\"\n",
	} {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	return []string{"HOME=" + dir, "SHELL=" + shell, "PATH=" + filepath.Join(dir, "bin") + ":/usr/bin:/bin"}, release, early
}

func startWith(t *testing.T, home string, env []string) {
	t.Helper()

	start := exec.CommandContext(t.Context(), nyte, "server", "start", "--engine=false", "--home", home)
	start.Env = env
	if out, err := start.CombinedOutput(); err != nil {
		t.Fatalf("nyte server start = %v\n%s", err, out)
	}
}

func dialOwner(t *testing.T, home string) *client.Client {
	t.Helper()

	owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = owner.Close() })
	return owner
}

func TestAWindowReadsItsChatsWhileTheLoginShellStillStarts(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "no-")
	repo := gittest.New(t)
	startWith(t, home, append(os.Environ(), "NYTE_SHELL_ENV=1"))
	owner := dialOwner(t, home)
	const chat = "chat_019b0000-0000-7000-8000-000000000001"
	for method, params := range map[string]any{
		"workspaces.add": map[string]any{"id": "workspace_019b0000-0000-7000-8000-000000000002", "path": repo.Dir},
		"chats.create":   map[string]any{"id": chat, "folder": repo.Dir, "title": "A chat"},
	} {
		if err := owner.Call(t.Context(), method, params, nil); err != nil {
			t.Fatal(err)
		}
	}
	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 0 {
		t.Fatalf("nyte server stop = exit %d, %s", code, stderr)
	}

	env, release, early := slowShell(t)
	startWith(t, home, env)
	t.Cleanup(func() { _, _, _ = runNyte(t, home, "server", "stop") })
	owner = dialOwner(t, home)

	for _, method := range []string{"server.watch", "desks.watch", "chats.watch", "activity.watch", "models.watch", "settings.watch", "turns.watch"} {
		params := map[string]any{}
		if method == "turns.watch" {
			params["chat"] = chat
		}
		within, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		if err := owner.First(within, method, params, new(any)); err != nil {
			t.Errorf("%s while the login shell starts = %v, want its first event", method, err)
		}
		cancel()
	}

	if status, stderr, code := runNyte(t, home, "server", "status"); code != 0 || !strings.Contains(status, "Memory") {
		t.Errorf("nyte server status while the login shell starts = exit %d, %q %s; want all it reports", code, status, stderr)
	}

	var workspaces struct {
		Workspaces []struct {
			Git bool `json:"git"`
		} `json:"workspaces"`
	}
	wrote := filepath.Join(filepath.Dir(release), "wrote")
	listed, started := make(chan error, 1), make(chan error, 1)
	go func() { listed <- owner.First(t.Context(), "workspaces.watch", nil, &workspaces) }()
	go func() {
		started <- owner.Call(t.Context(), "terminals.start", map[string]any{
			"id": "term_019b0000-0000-7000-8000-000000000003", "folder": repo.Dir, "columns": 80, "rows": 24,
			"command": `echo "$FROM_SHELL" > ` + wrote + `.part && mv ` + wrote + `.part ` + wrote,
		}, nil)
	}()
	if err := owner.Call(t.Context(), "server.version", nil, nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond) // What must not happen has no event to wait for.
	select {
	case err := <-listed:
		t.Fatalf("workspaces.watch, which runs git, answered (%v) before the environment was the owner's", err)
	case err := <-started:
		t.Fatalf("terminals.start answered (%v) before the environment was the owner's", err)
	default:
	}

	if err := os.WriteFile(release, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := <-listed; err != nil || len(workspaces.Workspaces) != 1 || !workspaces.Workspaces[0].Git {
		t.Errorf("workspaces.watch once the shell answered = %+v, %v; want the repository", workspaces, err)
	}
	if err := <-started; err != nil {
		t.Errorf("terminals.start once the shell answered = %v", err)
	}
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if text, err := os.ReadFile(wrote); err == nil {
			if string(text) != "1\n" {
				t.Errorf("the terminal's command had FROM_SHELL=%q, want what the login shell exports", text)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the terminal's command never ran")
		}
	}
	if ran, err := os.ReadFile(early); err == nil {
		t.Errorf("git ran before the login shell's environment was there:\n%s", ran)
	}
}

func TestAServerStoppedWhileTheLoginShellHangsEndsTheShell(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "no-")
	env, release, _ := slowShell(t)
	startWith(t, home, env)

	var pid int
	for deadline := time.Now().Add(10 * time.Second); pid == 0; time.Sleep(10 * time.Millisecond) {
		written, _ := os.ReadFile(filepath.Join(filepath.Dir(release), "pid"))
		pid, _ = strconv.Atoi(strings.TrimSpace(string(written)))
		if time.Now().After(deadline) {
			t.Fatal("the login shell never started")
		}
	}

	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 0 {
		t.Fatalf("nyte server stop = exit %d, %s", code, stderr)
	}
	for deadline := time.Now().Add(10 * time.Second); syscall.Kill(pid, 0) == nil; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("the login shell %d outlived the server that started it", pid)
		}
	}
}
