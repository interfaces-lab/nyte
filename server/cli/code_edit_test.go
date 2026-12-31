package cli_test

import (
	"context"
	"errors"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

// read is the text of each of a tree's files, as it is on disk.
func read(t *testing.T, dir string, files map[string]string) map[string]string {
	t.Helper()

	found := map[string]string{}
	for name := range files {
		text, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		found[name] = string(text)
	}
	return found
}

func TestRenameMakesTheEditOrPlansItAsADiffGitApplies(t *testing.T) {
	t.Parallel()

	planned, renamed := gittest.New(t).Dir, gittest.New(t).Dir
	for _, repo := range []string{planned, renamed} {
		writeTree(t, repo, hosts)
		lsptest.Install(t, repo, "typescript-language-server")
	}
	home := serveTrusting(t)
	after := map[string]string{
		"lib/host.ts":  "def guest\nclass Box\n  def open\nuse guest\n",
		"app/main.ts":  "import ../lib/host.ts\nuse guest\nuse Box.open\n",
		"app/other.ts": "def host\nuse host\n",
	}

	// A plan changes nothing. Its diff has paths from the folder, and its
	// last line is one git apply passes over.
	stdout, stderr, code := runIn(t, filepath.Join(planned, "app"), home, "code", "rename", "../lib/host.ts:host", "guest", "--plan")
	diff, last, _ := strings.Cut(stdout, "complete: ")
	said := regexp.MustCompile(`^3 edits in 2 files planned as ([0-9a-f]{16}); nothing changed; git -C \.\. apply takes the diff\n$`).FindStringSubmatch(last)
	if code != 0 || stderr != "" || said == nil || !strings.HasPrefix(diff, "diff --git a/app/main.ts b/app/main.ts\n") || !strings.Contains(diff, "\n-use host\n+use guest\n") || !strings.Contains(diff, "\ndiff --git a/lib/host.ts b/lib/host.ts\n") {
		t.Fatalf("nyte code rename --plan = exit %d, stderr %q, stdout\n%s\nwant exit 0, a diff of both files, then the plan's ID and that nothing changed", code, stderr, stdout)
	}
	if got := read(t, planned, hosts); !maps.Equal(got, hosts) {
		t.Errorf("after a plan the files are %q, want them as they were", got)
	}

	// The edit is made only while it is still the one planned.
	if stdout, stderr, code := runIn(t, planned, home, "code", "rename", "lib/host.ts:host", "guest", "--expect", "0123456789abcdef"); code != 1 || stdout != "" || !strings.Contains(stderr, "nothing was changed") || !strings.Contains(stderr, "nyte code rename lib/host.ts:host guest --plan") {
		t.Errorf("nyte code rename --expect another edit = exit %d, stdout %q, stderr\n%s\nwant exit 1, that nothing was changed, and how to plan again", code, stdout, stderr)
	}
	if got := read(t, planned, hosts); !maps.Equal(got, hosts) {
		t.Errorf("after an edit that was not the one expected the files are %q, want them as they were", got)
	}

	apply := exec.CommandContext(t.Context(), "git", "-C", "..", "apply")
	apply.Dir, apply.Stdin = filepath.Join(planned, "app"), strings.NewReader(stdout)
	if out, err := apply.CombinedOutput(); err != nil {
		t.Fatalf("git -C .. apply of the plan: %v\n%s", err, out)
	}

	want := "main.ts: 1 edit\n../lib/host.ts: 2 edits\ncomplete: 3 edits in 2 files made\n"
	if stdout, stderr, code := runIn(t, filepath.Join(renamed, "app"), home, "code", "rename", "../lib/host.ts:host", "guest", "--expect", said[1]); stdout != want || stderr != "" || code != 0 {
		t.Errorf("nyte code rename --expect the plan = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", code, stderr, stdout, want)
	}
	if a, b := read(t, planned, hosts), read(t, renamed, hosts); !maps.Equal(a, after) || !maps.Equal(b, after) {
		t.Errorf("the plan git applied gives %q and the rename %q, want both %q", a, b, after)
	}

	want = "unavailable: typescript: nothing may be named refused; nothing changed\n"
	if stdout, stderr, code := runIn(t, renamed, home, "code", "rename", "Box.open", "refused"); stdout != want || stderr != "" || code != 5 {
		t.Errorf("nyte code rename to a name the server refuses = exit %d, stderr %q, stdout %q; want exit 5 and %q", code, stderr, stdout, want)
	}
	if _, stderr, code := runIn(t, renamed, home, "code", "rename", "Box.open"); code != 2 || !strings.Contains(stderr, "nyte code rename takes a symbol and its new name") {
		t.Errorf("nyte code rename with no new name = exit %d, stderr %q; want exit 2 and what it takes", code, stderr)
	}
}

func TestAPartialRenameChangesNothingUntilToldTo(t *testing.T) {
	t.Parallel()

	// The server can't say what the host in notes.ts is, so the uses there
	// are not checked.
	files := map[string]string{"host.ts": "def host\nuse host\n", "notes.ts": "the host is only written about here\n"}
	repo := gittest.New(t).Dir
	writeTree(t, repo, files)
	lsptest.Install(t, repo, "typescript-language-server", "NYTE_TEST_LACKS=definitionProvider")
	home := serveTrusting(t)

	stdout, stderr, code := runIn(t, repo, home, "code", "rename", "host", "guest")
	if code != 4 || stderr != "" || !strings.HasPrefix(stdout, "partial: nothing changed; --partial makes the 2 edits in 1 file; not checked: ") || !strings.Contains(stdout, "notes.ts") || strings.Count(stdout, "\n") != 1 {
		t.Errorf("nyte code rename with a file not checked = exit %d, stderr %q, stdout\n%s\nwant exit 4 and one line that says nothing changed and names --partial", code, stderr, stdout)
	}
	if got := read(t, repo, files); !maps.Equal(got, files) {
		t.Errorf("after a partial rename the files are %q, want them as they were", got)
	}

	// The lines --all adds to a plan are ones git apply passes over.
	stdout, _, _ = runIn(t, repo, home, "code", "rename", "host", "guest", "--plan", "--all")
	apply := exec.CommandContext(t.Context(), "git", "apply", "--check", "-")
	apply.Dir, apply.Stdin = repo, strings.NewReader(stdout)
	if out, err := apply.CombinedOutput(); err != nil || !strings.Contains(stdout, "\nnot checked: notes.ts (") {
		t.Errorf("git apply of a partial plan printed with --all: %v\n%s\n%s\nwant it taken, with the file not checked on a line of its own", err, out, stdout)
	}

	stdout, stderr, code = runIn(t, repo, home, "code", "rename", "host", "guest", "--partial")
	if code != 4 || stderr != "" || !strings.HasPrefix(stdout, "host.ts: 2 edits\npartial: 2 edits in 1 file made; not checked: ") {
		t.Errorf("nyte code rename --partial = exit %d, stderr %q, stdout\n%s\nwant exit 4, the file's row, and that the edits were made", code, stderr, stdout)
	}
	if got := read(t, repo, files)["host.ts"]; got != "def guest\nuse guest\n" {
		t.Errorf("after nyte code rename --partial host.ts is %q, want the symbol renamed", got)
	}
}

func TestRelocateMovesAFileAndUpdatesWhatRefersToIt(t *testing.T) {
	t.Parallel()

	// The server refuses to say what a move of refused.ts changes.
	tree := maps.Clone(hosts)
	tree["lib/refused.ts"] = "refuse\n"
	repo := gittest.New(t).Dir
	writeTree(t, repo, tree)
	lsptest.Install(t, repo, "typescript-language-server", "NYTE_TEST_MOVES=file")
	home := serveTrusting(t)

	want := "main.ts: 1 edit\n../lib/host.ts: moved to ../lib/server/host.ts\ncomplete: 1 move and 1 edit in 1 file made; typescript said what refers to lib/host.ts\n"
	if stdout, stderr, code := runIn(t, filepath.Join(repo, "app"), home, "code", "relocate", "../lib/host.ts", "../lib/server/host.ts"); stdout != want || stderr != "" || code != 0 {
		t.Errorf("nyte code relocate = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", code, stderr, stdout, want)
	}
	if got := read(t, repo, map[string]string{"app/main.ts": "", "lib/server/host.ts": ""}); got["app/main.ts"] != "import ../lib/server/host.ts\nuse host\nuse Box.open\n" || got["lib/server/host.ts"] != hosts["lib/host.ts"] {
		t.Errorf("after nyte code relocate the files are %q, want the file moved and its import followed", got)
	}
	if _, stderr, code := runIn(t, repo, home, "code", "relocate", "lib/server/host.ts"); code != 2 || !strings.Contains(stderr, "nyte code relocate takes a path and where it goes") {
		t.Errorf("nyte code relocate with one path = exit %d, stderr %q; want exit 2 and what it takes", code, stderr)
	}

	stdout, stderr, code := runIn(t, repo, home, "code", "relocate", "lib/refused.ts", "lib/server/refused.ts")
	if want := "partial: nothing changed; --partial makes the 1 move; not checked: what refers to lib/refused.ts (typescript couldn't say what moving lib/refused.ts changes: typescript: the project is still loading)\n"; code != 4 || stderr != "" || stdout != want {
		t.Errorf("nyte code relocate whose server can't answer = exit %d, stderr %q, stdout\n%s\nwant exit 4 and\n%s", code, stderr, stdout, want)
	}
	if got := read(t, repo, map[string]string{"lib/refused.ts": ""}); got["lib/refused.ts"] != tree["lib/refused.ts"] {
		t.Errorf("after a partial move lib/refused.ts is %q, want it where it was", got)
	}
}

func TestARenameWhoseAnswerIsLostPointsAtWhatChanged(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	hung := filepath.Join(t.TempDir(), "hung")
	lsptest.Install(t, repo, "typescript-language-server", "NYTE_TEST_HANGS=textDocument/rename", "NYTE_TEST_HUNG="+hung)

	// This server is killed, so it is not one serve starts.
	home := shortHome(t, "nl-")
	server := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, "server", "run", "--home", home, "--engine=false")
	server.Stdout, server.Stderr = t.Output(), t.Output()
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = server.Process.Kill()
		_ = server.Wait()
	})
	until := func(what string, done func() bool) {
		for deadline := time.Now().Add(10 * time.Second); !done(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("%s never happened", what)
			}
		}
	}
	until("the server answering", func() bool {
		owner, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
		if err == nil {
			_ = owner.Close()
		}
		return err == nil
	})
	trustTemporary(t, home)

	rename := exec.CommandContext(t.Context(), nyte, "code", "rename", "Box.open", "shut", "--home", home)
	rename.Dir = filepath.Join(repo, "app")
	var stdout, stderr strings.Builder
	rename.Stdout, rename.Stderr = &stdout, &stderr
	if err := rename.Start(); err != nil {
		t.Fatal(err)
	}
	until("the language server being asked to rename", func() bool {
		_, err := os.Stat(hung)
		return err == nil
	})
	if err := server.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	err := rename.Wait()
	exited, _ := errors.AsType[*exec.ExitError](err)
	if exited == nil || exited.ExitCode() != 1 || stdout.Len() > 0 || !strings.Contains(stderr.String(), "Lost the connection to the Nyte server before code.rename answered") || !strings.Contains(stderr.String(), "The edit may still be made. See what changed:\n    git diff\n") || strings.Contains(stderr.String(), "nyte server status") {
		t.Errorf("nyte code rename with its server killed = %v, stdout %q, stderr\n%s\nwant exit 1 and a pointer to git diff, not to a retry", err, stdout.String(), stderr.String())
	}
}
