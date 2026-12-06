package workspace_test

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// within is how long a test waits for a state it expects to see.
const within = 10 * time.Second

type params = map[string]any

// TestMain gives the user's git that the server runs what gittest gives its
// own: no configuration of the user's or the system's, a HOME of its own and
// a fixed identity. The shell tool's watcher is this binary started again,
// and the supervisor answers that start before TestMain runs.
func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "nyte-workspace-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	for name, value := range map[string]string{
		"HOME":                home,
		"XDG_CONFIG_HOME":     filepath.Join(home, ".config"),
		"GIT_CONFIG_NOSYSTEM": "1",
		"GIT_CONFIG_GLOBAL":   os.DevNull,
		"GIT_AUTHOR_NAME":     "Ada",
		"GIT_AUTHOR_EMAIL":    "ada@example.com",
		"GIT_COMMITTER_NAME":  "Ada",
		"GIT_COMMITTER_EMAIL": "ada@example.com",
	} {
		if err := os.Setenv(name, value); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	code := m.Run()

	_ = os.RemoveAll(home)

	os.Exit(code)
}

// place is where a server keeps its store and its workspace files, so a
// second server can start on what the first left.
type place struct {
	database  string
	workspace string
}

func newPlace(t *testing.T) place {
	t.Helper()

	return place{database: filepath.Join(t.TempDir(), "nyte.db"), workspace: realTempDir(t)}
}

// rig is a server on real sockets and a client on the owner's socket. No
// engine works its runs: a test that needs one answered plays the engine.
type rig struct {
	owner *client.Client

	// socket is the owner's socket, for what is served over plain HTTP.
	socket string

	// engine is the socket an engine connects to.
	engine string

	close func()
}

func start(t *testing.T, at place) *rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nw-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	server := open(t, at)

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Caller: func(uint64) api.Caller { return api.Owner{} }, Routes: server.Routes},
			connections.Socket{Path: engineSocket, Caller: func(n uint64) api.Caller { return api.Engine{Connection: n} }})
	}()

	r := &rig{socket: ownerSocket, engine: engineSocket}
	r.close = sync.OnceFunc(func() {
		if r.owner != nil {
			_ = r.owner.Close()
		}

		stopServing()

		if err := <-served; err != nil {
			t.Errorf("the server stopped with %v", err)
		}

		if err := server.Close(); err != nil {
			t.Errorf("closing the server: %v", err)
		}
	})

	t.Cleanup(r.close)

	deadline := time.Now().Add(within)

	for {
		c, err := client.Dial(t.Context(), ownerSocket)
		if err == nil {
			r.owner = c

			return r
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", ownerSocket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

// open builds a server's modules. A server started where another stopped
// may find the store still locked for a moment: a process forked anywhere in
// this test binary holds a copy of the lock until it has started its
// program.
func open(t *testing.T, at place) *app.App {
	t.Helper()

	deadline := time.Now().Add(within)

	for {
		server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: at.database, Workspace: at.workspace, Stop: func() {}})
		if err == nil {
			return server
		}

		if !errors.Is(err, syscall.EWOULDBLOCK) || time.Now().After(deadline) {
			t.Fatal(err)
		}

		time.Sleep(time.Millisecond)
	}
}

func call[R any](t *testing.T, r *rig, method string, input params) R {
	t.Helper()

	var got R

	if err := r.owner.Call(t.Context(), method, input, &got); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}

	return got
}

// refused makes a call that must be refused, and returns the refusal.
func refused(t *testing.T, r *rig, method string, input params) *api.Error {
	t.Helper()

	err := r.owner.Call(t.Context(), method, input, nil)

	refusal, ok := errors.AsType[*api.Error](err)
	if !ok {
		t.Fatalf("%s %v answered %v, want a refusal", method, input, err)
	}

	return refusal
}

// await reads events until one is as wanted.
func await(t *testing.T, events <-chan workspace.Change, what string, wanted func(workspace.Change) bool) workspace.Change {
	t.Helper()

	deadline := time.NewTimer(within)
	defer deadline.Stop()

	for {
		select {
		case event, open := <-events:
			if !open {
				t.Fatalf("the watch ended before %s", what)
			}

			if wanted(event) {
				return event
			}
		case <-deadline.C:
			t.Fatalf("no event within %v: %s", within, what)
		}
	}
}

func listed(event workspace.Change, path string) (workspace.File, bool) {
	at := slices.IndexFunc(event.Files, func(file workspace.File) bool { return file.Path == path })
	if at < 0 {
		return workspace.File{}, false
	}

	return event.Files[at], true
}

func realTempDir(t *testing.T) string {
	t.Helper()

	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	return folder
}

func head(r *gittest.Repo, rev string) string {
	return strings.TrimSpace(string(r.Git("rev-parse", rev)))
}

// porcelain is git's short status of a repository.
func porcelain(r *gittest.Repo) string {
	return string(r.Git("status", "--porcelain", "--untracked-files=all"))
}

// answers makes a call and checks that its answer holds want: the same
// values under the same names, with lists in the same order. want leaves out
// what may be anything, and has nil for what must be absent.
func answers(t *testing.T, r *rig, method string, input params, want any) {
	t.Helper()

	raw := call[jsontext.Value](t, r, method, input)

	encoded, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}

	var got, wanted any

	if err := errors.Join(json.Unmarshal(raw, &got), json.Unmarshal(encoded, &wanted)); err != nil {
		t.Fatal(err)
	}

	if !holds(got, wanted) {
		t.Errorf("%s %v answered\n%s\nwant it to hold\n%s", method, input, raw, encoded)
	}
}

func holds(got, want any) bool {
	switch want := want.(type) {
	case map[string]any:
		object, ok := got.(map[string]any)
		if !ok {
			return false
		}

		for name, value := range want {
			if !holds(object[name], value) {
				return false
			}
		}

		return true
	case []any:
		list, ok := got.([]any)
		if !ok || len(list) != len(want) {
			return false
		}

		for i, value := range want {
			if !holds(list[i], value) {
				return false
			}
		}

		return true
	}

	return got == want
}

// TestReadsAnswerAsGitReports asks each read about one repository, and asks
// for each kind of state name the comparison it names.
func TestReadsAnswerAsGitReports(t *testing.T) {
	t.Parallel()

	// The repository is on topic, a commit ahead of its upstream and apart
	// from main. In its work tree a.txt has a staged change and another not
	// staged, old.txt is staged as renamed to new.txt, d.txt is deleted and
	// n.txt is untracked.
	r := gittest.New(t)
	remote := filepath.Join(realTempDir(t), "remote.git")

	r.Git("init", "--bare", "-q", "-b", "main", remote)
	r.Git("remote", "add", "origin", remote)

	commit := func(n int, message string) {
		date := fmt.Sprintf("%d +0000", 1_700_000_000+n*3600)
		r.With("GIT_AUTHOR_DATE="+date, "GIT_COMMITTER_DATE="+date).Commit(message)
	}

	r.Write("a.txt", "1\n2\n3\n4\n")
	r.Write("old.txt", "old\n")
	r.Write("d.txt", "d\n")
	commit(1, "first")
	r.Write("a.txt", "1\ntwo\n3\n4\n")
	commit(2, "second")
	r.Git("push", "-q", "-u", "origin", "main")
	r.Git("switch", "-q", "-c", "topic")
	r.Write("t.txt", "third\n")
	commit(3, "third")
	r.Git("push", "-q", "-u", "origin", "topic")
	r.Write("t.txt", "fourth\n")
	commit(4, "fourth")
	r.Git("switch", "-q", "main")
	r.Write("m.txt", "fifth\n")
	commit(5, "fifth")
	r.Git("switch", "-q", "topic")

	r.Write("a.txt", "one\ntwo\n3\n4\n")
	r.Git("add", "a.txt")
	r.Write("a.txt", "one\ntwo\n3\nfour\n")
	r.Git("mv", "old.txt", "new.txt")
	r.Write("n.txt", "untracked\n")

	if err := os.Remove(filepath.Join(r.Dir, "d.txt")); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))
	first, second, fourth, fifth := head(r, "main~2"), head(r, "main~1"), head(r, "topic"), head(r, "main")
	firstCommit := params{"id": first, "parents": []string{}, "author": "Ada", "email": "ada@example.com", "time": 1_700_003_600, "subject": "first"}
	secondCommit := params{"id": second, "parents": []string{first}, "author": "Ada", "email": "ada@example.com", "time": 1_700_007_200, "subject": "second"}

	answers(t, server, "git.status", params{"folder": r.Dir}, params{
		"snapshot":   true,
		"repository": params{"root": r.Dir, "head": fourth, "branch": "topic", "upstream": params{"name": "origin/topic", "ahead": 1, "behind": 0}},
		"files": []params{
			{"path": "a.txt", "index": "modified", "worktree": "modified"},
			{"path": "d.txt", "worktree": "deleted"},
			{"path": "n.txt", "worktree": "untracked"},
			{"path": "new.txt", "index": "renamed", "from": "old.txt"},
		},
		"removed": []string{},
	})

	for _, view := range []struct {
		old, new string
		files    []params
	}{
		{old: "index", new: "worktree", files: []params{
			{"path": "a.txt", "status": "modified", "added": 1, "removed": 1},
			{"path": "d.txt", "status": "deleted", "added": 0, "removed": 1},
			{"path": "n.txt", "status": "added", "untracked": true, "added": 1, "removed": 0},
		}},
		{old: "HEAD", new: "index", files: []params{
			{"path": "a.txt", "status": "modified", "added": 1, "removed": 1},
			{"path": "new.txt", "from": "old.txt", "status": "renamed", "added": 0, "removed": 0},
		}},
		{old: "HEAD^", new: "HEAD", files: []params{{"path": "t.txt", "status": "modified"}}},
		{old: "main...HEAD", new: "HEAD", files: []params{{"path": "t.txt", "status": "added"}}},
	} {
		answers(t, server, "git.changes", params{"folder": r.Dir, "old": view.old, "new": view.new}, params{"files": view.files})
	}

	answers(t, server, "git.patches", params{"folder": r.Dir, "old": "HEAD", "new": "index", "paths": []string{"a.txt"}}, params{"patches": []params{
		{"path": "a.txt", "status": "modified", "added": 1, "removed": 1, "patch": string(r.Git("diff", "--cached", "--full-index", "--", "a.txt"))},
	}})
	answers(t, server, "git.file", params{"folder": r.Dir, "old": "HEAD", "new": "index", "path": "new.txt"}, params{"old": params{"text": "old\n"}, "new": params{"text": "old\n"}})
	answers(t, server, "git.file", params{"folder": r.Dir, "old": "index", "new": "worktree", "path": "d.txt"}, params{"old": params{"text": "d\n"}, "new": nil})
	answers(t, server, "git.refs", params{"folder": r.Dir}, params{
		"head":     fourth,
		"branch":   "topic",
		"branches": []params{{"name": "main", "commit": fifth, "upstream": "origin/main"}, {"name": "topic", "commit": fourth, "upstream": "origin/topic"}},
		"remotes":  []string{"origin"},
	})
	answers(t, server, "git.log", params{"folder": r.Dir, "rev": "main", "skip": 1, "limit": 1}, params{"commits": []params{secondCommit}, "more": true})
	answers(t, server, "git.blame", params{"folder": r.Dir, "path": "a.txt"}, params{
		"ranges":  []params{{"start": 1, "count": 1, "commit": nil}, {"start": 2, "count": 1, "commit": second}, {"start": 3, "count": 1, "commit": first}, {"start": 4, "count": 1, "commit": nil}},
		"commits": []params{secondCommit, firstCommit},
	})

	// A file that becomes a link is one change that git prints as two
	// patches, a deletion and an addition.
	if err := errors.Join(os.Remove(filepath.Join(r.Dir, "t.txt")), os.Symlink("a.txt", filepath.Join(r.Dir, "t.txt"))); err != nil {
		t.Fatal(err)
	}

	answers(t, server, "git.patches", params{"folder": r.Dir, "old": "index", "new": "worktree", "paths": []string{"t.txt"}}, params{"patches": []params{
		{"path": "t.txt", "status": "type_changed", "patch": string(r.Git("diff", "--full-index", "--", "t.txt"))},
	}})
}

// TestTheStatusFollowsRandomChanges makes random changes in batches and,
// after each, compares git.status with what git status says. Most batches
// change only the work tree, so the server reads the status of just the
// paths that changed and merges it into the status it held; the rest change
// the index, HEAD or the ignore rules, so it reads the whole status. A
// failure names its seed; NYTE_WALK_SEED replays it.
func TestTheStatusFollowsRandomChanges(t *testing.T) {
	t.Parallel()

	seed := uint64(time.Now().UnixNano())

	if replay, err := strconv.ParseUint(os.Getenv("NYTE_WALK_SEED"), 10, 64); err == nil {
		seed = replay
	}

	random := rand.New(rand.NewPCG(seed, seed))
	r := gittest.New(t)
	names := []string{"a.txt", "b.txt", "c.log", "d/a.txt", "d/b.txt", "d/e/a.txt", "f/a.txt", "f/g/b.txt", "h.md"}

	r.Write("a.txt", "a\n")
	r.Write("d/a.txt", "a\n")
	r.Write("d/e/a.txt", "a\n")
	r.Commit("first")

	server := start(t, newPlace(t))
	pick := func() string { return names[random.IntN(len(names))] }
	full := func(name string) string { return filepath.Join(r.Dir, name) }

	changes := []struct {
		weight int
		make   func() string
	}{
		{4, func() string {
			name := pick()
			r.Write(name, strconv.Itoa(random.IntN(3))+"\n")

			return "write " + name
		}},
		{2, func() string {
			name := pick()
			file, err := os.OpenFile(full(name), os.O_APPEND|os.O_WRONLY, 0)
			if err == nil {
				_, _ = file.WriteString("more\n")
				_ = file.Close()
			}

			return "append to " + name
		}},
		{2, func() string {
			name := pick()
			_ = os.Remove(full(name))

			return "delete " + name
		}},
		{2, func() string {
			from, to := pick(), pick()
			_ = os.MkdirAll(filepath.Dir(full(to)), 0o755)
			_ = os.Rename(full(from), full(to))

			return "rename " + from + " to " + to
		}},
		{1, func() string {
			from, to := []string{"d", "f", "d/e", "f/g"}[random.IntN(4)], []string{"d", "f", "f/g"}[random.IntN(3)]
			_ = os.Rename(full(from), full(to))

			return "rename folder " + from + " to " + to
		}},
		{1, func() string {
			name := pick()
			_ = os.Chmod(full(name), []os.FileMode{0o644, 0o755}[random.IntN(2)])

			return "chmod " + name
		}},
		{1, func() string {
			name := pick()
			_, _ = r.Try("add", "-A", "--", name)

			return "git add " + name
		}},
		{1, func() string {
			_, _ = r.Try("add", "-A")

			return "git add -A"
		}},
		{1, func() string {
			name := pick()
			_, _ = r.Try("rm", "--cached", "-r", "-q", "--", name)

			return "git rm --cached " + name
		}},
		{1, func() string {
			_, _ = r.Try("commit", "-q", "-m", "next")

			return "git commit"
		}},
		{1, func() string {
			name := pick()
			_, _ = r.Try("checkout", "--", name)

			return "git checkout -- " + name
		}},
		{1, func() string {
			rules := slices.DeleteFunc([]string{"*.log", "f/g/", "h.md"}, func(string) bool { return random.IntN(2) == 0 })
			r.Write(".gitignore", strings.Join(rules, "\n")+"\n")

			return "ignore " + strings.Join(rules, " ")
		}},
	}

	var weighted []func() string

	for _, change := range changes {
		for range change.weight {
			weighted = append(weighted, change.make)
		}
	}

	for batch := range 150 {
		var done []string

		for range 1 + random.IntN(4) {
			done = append(done, weighted[random.IntN(len(weighted))]())
		}

		got := call[workspace.Change](t, server, "git.status", params{"folder": r.Dir}).Files
		want := gitStatus(r)

		// The one word is folded from the states, and the states are what
		// git is compared on.
		for i := range got {
			got[i].Status = ""
		}

		if !slices.Equal(got, want) {
			t.Fatalf("seed %d, batch %d, after\n%s\ngit.status says\n%+v\ngit says\n%+v", seed, batch, strings.Join(done, "\n"), got, want)
		}
	}
}

// gitStatus is git status --porcelain=v2 in git.status's words.
func gitStatus(r *gittest.Repo) []workspace.File {
	states := map[byte]string{'M': "modified", 'T': "type_changed", 'A': "added", 'D': "deleted", 'R': "renamed"}
	records := strings.Split(string(r.Git("status", "--porcelain=v2", "-z", "--untracked-files=all")), "\x00")

	var files []workspace.File

	for i := 0; i < len(records); i++ {
		fields := strings.Fields(records[i])

		switch {
		case len(fields) == 9 && fields[0] == "1":
			files = append(files, workspace.File{Path: fields[8], Index: states[fields[1][0]], Worktree: states[fields[1][1]]})
		case len(fields) == 10 && fields[0] == "2":
			files = append(files, workspace.File{Path: fields[9], Index: states[fields[1][0]], Worktree: states[fields[1][1]], From: records[i+1]})
			i++
		case len(fields) == 2 && fields[0] == "?":
			// A path deleted from the index and back in the folder is listed
			// twice, and git.status makes it one file.
			if at := slices.IndexFunc(files, func(file workspace.File) bool { return file.Path == fields[1] }); at >= 0 {
				files[at].Worktree = "untracked"

				continue
			}

			files = append(files, workspace.File{Path: fields[1], Worktree: "untracked"})
		}
	}

	slices.SortFunc(files, func(a, b workspace.File) int { return strings.Compare(a.Path, b.Path) })

	return files
}

// TestTheWatchFollowsTheRepository makes one change at a time and waits for
// the event each one causes.
func TestTheWatchFollowsTheRepository(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("f.txt", "one\n")
	r.Commit("first")

	server := start(t, newPlace(t))
	events := follow[workspace.Change](t, server, "git.watch", params{"folder": r.Dir})

	first := await(t, events, "the first event", func(workspace.Change) bool { return true })

	if !first.Snapshot || first.Repository == nil || first.Repository.Head != head(r, "HEAD") || len(first.Files) != 0 {
		t.Fatalf("the first event is %+v, want a snapshot of a clean repository at HEAD", first)
	}

	r.Write("f.txt", "two\n")
	await(t, events, "f.txt changed", func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Worktree == "modified"
	})

	r.Write("f.txt", "three\n")
	await(t, events, "f.txt changed again, with the same status", func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Worktree == "modified"
	})

	staged := call[cursored](t, server, "git.stage", params{"folder": r.Dir, "paths": []string{"f.txt"}})

	shown := await(t, events, "f.txt staged", func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Index == "modified" && file.Worktree == ""
	})

	if shown.Cursor < staged.Cursor {
		t.Errorf("the event that shows the stage has the cursor %d, before %d, which git.stage answered", shown.Cursor, staged.Cursor)
	}

	r.Git("commit", "-q", "-m", "second")
	committed := head(r, "HEAD")

	await(t, events, "f.txt removed by a commit outside the server", func(event workspace.Change) bool {
		return slices.Contains(event.Removed, "f.txt") && event.Repository != nil && event.Repository.Head == committed
	})

	if err := os.RemoveAll(filepath.Join(r.Dir, ".git")); err != nil {
		t.Fatal(err)
	}

	await(t, events, "no repository once .git is gone", func(event workspace.Change) bool { return event.Repository == nil })

	r.Git("init", "-q", "-b", "main")
	await(t, events, "a repository once git init made one", func(event workspace.Change) bool {
		return event.Repository != nil && event.Repository.Root == r.Dir && event.Snapshot
	})

	latest := call[workspace.Change](t, server, "git.status", params{"folder": r.Dir}).Cursor
	resumed := follow[workspace.Change](t, server, "git.watch", params{"folder": r.Dir, "after": latest})

	// The watch with an old cursor is opened after the one with the latest,
	// so once it has answered the other is surely open before the change.
	stale := follow[workspace.Change](t, server, "git.watch", params{"folder": r.Dir, "after": first.Cursor})

	if again := await(t, stale, "the first event of a watch with an old cursor", func(workspace.Change) bool { return true }); !again.Snapshot || again.Cursor != latest {
		t.Errorf("a watch after an old cursor began with %+v, want a snapshot at %d", again, latest)
	}

	r.Write("g.txt", "new\n")

	if next := await(t, resumed, "the first event of a watch with the latest cursor", func(workspace.Change) bool { return true }); next.Snapshot || len(next.Files) != 1 || next.Files[0].Path != "g.txt" {
		t.Errorf("a watch after the latest cursor began with %+v, want only the change to g.txt", next)
	}
}

type cursored struct {
	Cursor workspace.Cursor `json:"cursor"`
	Before string           `json:"before"`
}

type restoredFiles struct {
	Restored []string `json:"restored"`
	Kept     []string `json:"kept"`
}

// TestWritesRunTheUsersGit runs each write and reads the repository with git
// after it.
func TestWritesRunTheUsersGit(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Commit("first")
	r.Write("a.txt", "a changed\n")
	r.Write("n.txt", "new\n")

	server := start(t, newPlace(t))
	paths := params{"folder": r.Dir, "paths": []string{"a.txt", "n.txt"}}

	var discarded string

	for _, step := range []struct {
		method string
		status string
	}{
		{method: "git.stage", status: "M  a.txt\nA  n.txt\n"},
		{method: "git.unstage", status: " M a.txt\n?? n.txt\n"},
		{method: "git.discard", status: ""},
	} {
		discarded = call[cursored](t, server, step.method, paths).Before

		if got := porcelain(r); got != step.status {
			t.Fatalf("after %s git says\n%s\nwant\n%s", step.method, got, step.status)
		}
	}

	back := call[restoredFiles](t, server, "git.restore", params{"folder": r.Dir, "to": discarded})

	if got := porcelain(r); got != " M a.txt\n?? n.txt\n" || !slices.Equal(back.Restored, []string{"a.txt", "n.txt"}) {
		t.Fatalf("git.restore to the discard's before restored %q and git says\n%s\nwant both changes back", back.Restored, got)
	}

	refuses := filepath.Join(r.Dir, ".git", "hooks", "pre-commit")
	hook(t, refuses, "echo 'the hook says no' >&2\nexit 1\n")
	call[cursored](t, server, "git.stage", paths)

	message := params{"folder": r.Dir, "message": "second\n\nwith a body"}

	if refusal := refused(t, server, "git.commit", message); refusal.Code != api.CodeConflict || !strings.Contains(refusal.Message, "the hook says no") {
		t.Errorf("git.commit with a failing hook was refused with %s %q, want a conflict carrying the hook's output", refusal.Code, refusal.Message)
	}

	if err := os.Remove(refuses); err != nil {
		t.Fatal(err)
	}

	call[cursored](t, server, "git.commit", message)

	if got := strings.TrimSpace(string(r.Git("log", "-1", "--format=%B"))); got != message["message"] {
		t.Errorf("after git.commit HEAD says %q, want %q", got, message["message"])
	}

	branch := func() string { return strings.TrimSpace(string(r.Git("branch", "--show-current"))) }

	call[cursored](t, server, "git.branch", params{"folder": r.Dir, "name": "topic"})
	branched := branch()
	call[cursored](t, server, "git.checkout", params{"folder": r.Dir, "branch": "main"})

	if checkedOut := branch(); branched != "topic" || checkedOut != "main" {
		t.Errorf("git.branch topic left HEAD on %s and git.checkout main on %s", branched, checkedOut)
	}

	if refusal := refused(t, server, "git.status", params{"folder": "relative"}); refusal.Code != api.CodeBadRequest {
		t.Errorf("a relative folder was refused with %s, want bad_request", refusal.Code)
	}
}

type chatRun struct {
	Status string `json:"status"`
	Error  string `json:"error"`
	Before string `json:"before"`
	After  string `json:"after"`
}

// answerWithShell plays the engine for the next queued run: it claims the run,
// has the server run one shell command for it, and completes it.
func answerWithShell(t *testing.T, r *rig, command string) {
	t.Helper()

	engine, err := client.Dial(t.Context(), r.engine)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = engine.Close() }()

	err = engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		var claimed struct {
			Run struct {
				ID string `json:"id"`
			} `json:"run"`
		}

		if decodeErr := json.Unmarshal(event, &claimed); decodeErr != nil {
			return decodeErr
		}

		run, shell := claimed.Run.ID, "call_"+uuid.NewV7().String()
		parts := []params{{"type": "tool_call", "id": shell, "name": "shell", "input": params{"command": command}}}

		if appendErr := engine.Call(t.Context(), "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": parts}, nil); appendErr != nil {
			return appendErr
		}

		if callErr := engine.Call(t.Context(), "tools.call", params{"run": run, "call": shell}, nil); callErr != nil {
			return callErr
		}

		return engine.Call(t.Context(), "runs.finish", params{"run": run}, nil)
	}, nil)
	if err != nil {
		t.Fatalf("answering the run with %q: %v", command, err)
	}
}

// TestARunCanBeUndone has a run change two files, then undoes the run around
// an edit the owner made to one of them since.
func TestARunCanBeUndone(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("k1.txt", "k1\n")
	r.Write("k2.txt", "k2\n")
	r.Commit("first")

	server := start(t, newPlace(t))
	chat := "chat_" + uuid.NewV7().String()

	call[struct{}](t, server, "chats.create", params{"id": chat, "folder": r.Dir})

	ended := make(chan chatRun, 1)
	ctx, cancel := context.WithCancel(t.Context())

	defer cancel()

	go func() {
		_ = server.owner.Stream(ctx, "chats.watch", params{"chat": chat}, func(event jsontext.Value) error {
			var got struct {
				Runs []chatRun `json:"runs"`
			}

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			if len(got.Runs) > 0 && got.Runs[0].Status != "queued" && got.Runs[0].Status != "running" {
				ended <- got.Runs[0]

				return errors.New("the run has ended")
			}

			return nil
		}, nil)
	}()

	call[struct{}](t, server, "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "change k1.txt and k2.txt"})
	answerWithShell(t, server, "printf 'agent\\n' > k1.txt; printf 'agent\\n' > k2.txt")

	var run chatRun

	select {
	case run = <-ended:
	case <-time.After(within):
		t.Fatal("the run never ended")
	}

	if run.Status != "completed" {
		t.Fatalf("the run ended %s: %s", run.Status, run.Error)
	}

	r.Write("k2.txt", "the owner's\n")

	undone := call[restoredFiles](t, server, "git.restore", params{"folder": r.Dir, "to": run.Before, "from": run.After})

	if got := porcelain(r); !slices.Equal(undone.Restored, []string{"k1.txt"}) || !slices.Equal(undone.Kept, []string{"k2.txt"}) || got != " M k2.txt\n" {
		t.Errorf("git.restore restored %q and kept %q, and git says\n%s\nwant k1.txt restored and the owner's k2.txt kept", undone.Restored, undone.Kept, got)
	}
}

// remote is a bare repository that counts the pushes that reach it, and a
// clone of it whose main follows origin/main.
func remote(t *testing.T) (local, bare *gittest.Repo, count string) {
	t.Helper()

	local = gittest.New(t)
	dir := filepath.Join(realTempDir(t), "remote.git")

	local.Git("init", "--bare", "-q", "-b", "main", dir)
	local.Write("a.txt", "first\n")
	local.Commit("first")
	local.Git("remote", "add", "origin", dir)
	local.Git("push", "-q", "-u", "origin", "main")

	bare = gittest.At(t, dir)
	count = filepath.Join(realTempDir(t), "pushes")
	hook(t, filepath.Join(dir, "hooks", "pre-receive"), "echo push >> '"+count+"'\n")

	return local, bare, count
}

// hook installs a hook at a path.
func hook(t *testing.T, path, script string) {
	t.Helper()

	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}
}

func lines(t *testing.T, path string) int {
	t.Helper()

	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return 0
	}

	if err != nil {
		t.Fatal(err)
	}

	return bytes.Count(data, []byte("\n"))
}

func newPush() string {
	return "push_" + uuid.NewV7().String()
}

// TestAPushHappensOnce pushes to a bare repository and asks again with the
// same IDs.
func TestAPushHappensOnce(t *testing.T) {
	t.Parallel()

	local, bare, count := remote(t)
	server := start(t, newPlace(t))
	first := head(local, "HEAD")

	local.Write("a.txt", "second\n")
	local.Commit("second")

	second := head(local, "HEAD")
	once := newPush()
	pushed := call[workspace.Push](t, server, "git.push", params{"folder": local.Dir, "id": once})

	if pushed.Outcome != workspace.OutcomePushed || pushed.Remote != "origin" || pushed.Ref != "refs/heads/main" || pushed.Old != first || pushed.New != second || head(bare, "main") != second {
		t.Fatalf("git.push answered %+v and the remote has %s, want %s pushed over %s", pushed, head(bare, "main"), second, first)
	}

	local.Write("a.txt", "third\n")
	local.Commit("third")

	if again := call[workspace.Push](t, server, "git.push", params{"folder": local.Dir, "id": once}); again.Outcome != pushed.Outcome || again.New != second || head(bare, "main") != second || lines(t, count) != 1 {
		t.Errorf("the same ID again answered %+v with the remote at %s after %d pushes, want %+v with the remote unmoved after one", again, head(bare, "main"), lines(t, count), pushed)
	}

	other := gittest.At(t, realTempDir(t))
	other.Git("clone", "-q", bare.Dir, other.Dir)
	other.Write("a.txt", "from elsewhere\n")
	other.Commit("elsewhere")
	other.Git("push", "-q")

	elsewhere := head(bare, "main")

	if rejected := call[workspace.Push](t, server, "git.push", params{"folder": local.Dir, "id": newPush()}); rejected.Outcome != workspace.OutcomeRejected || head(bare, "main") != elsewhere {
		t.Errorf("a push that isn't a fast-forward answered %+v with the remote at %s, want rejected with the remote at %s", rejected, head(bare, "main"), elsewhere)
	}

	if refusal := refused(t, server, "git.push", params{"folder": other.Dir, "id": once}); refusal.Code != api.CodeConflict {
		t.Errorf("an ID used by another repository was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}
}

// TestAPushCutShortIsSettledAfterARestart stops the server while the remote
// runs a hook, then asks a new server on the same folders with the same ID.
func TestAPushCutShortIsSettledAfterARestart(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string

		// blocked is the hook that waits; the push lands before
		// post-receive runs and never lands while pre-receive waits.
		blocked string
		outcome workspace.Outcome
		lands   bool
	}{
		{name: "the remote took it", blocked: "post-receive", outcome: workspace.OutcomePushed, lands: true},
		{name: "it never arrived", blocked: "pre-receive", outcome: workspace.OutcomeFailed},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			local, bare, count := remote(t)
			first := head(local, "HEAD")

			local.Write("a.txt", "second\n")
			local.Commit("second")

			second := head(local, "HEAD")
			gate := filepath.Join(realTempDir(t), "gate")

			if err := syscall.Mkfifo(gate, 0o600); err != nil {
				t.Fatal(err)
			}

			// The hook waits only the first time, so a second push fails the
			// test instead of hanging it.
			script := "mkdir '" + gate + ".held' 2> /dev/null || exit 0\ncat '" + gate + "' > /dev/null\nexit 1\n"

			if c.blocked == "pre-receive" {
				script = "echo push >> '" + count + "'\n" + script
			}

			hook(t, filepath.Join(bare.Dir, "hooks", c.blocked), script)

			at := newPlace(t)
			before := start(t, at)
			once := newPush()
			answered := make(chan error, 1)

			go func() {
				answered <- before.owner.Call(context.Background(), "git.push", params{"folder": local.Dir, "id": once}, nil)
			}()

			// Opening the pipe returns once the hook has opened its end.
			opened := make(chan *os.File, 1)

			go func() {
				writer, err := os.OpenFile(gate, os.O_WRONLY, 0)
				if err == nil {
					opened <- writer
				}
			}()

			select {
			case writer := <-opened:
				t.Cleanup(func() { _ = writer.Close() })
			case err := <-answered:
				t.Fatalf("git.push answered %v before the remote's hook ran", err)
			case <-time.After(within):
				t.Fatal("the remote's hook never ran")
			}

			before.close()

			if err := <-answered; err == nil {
				t.Errorf("git.push answered as its server closed under it")
			}

			data, err := os.ReadFile(filepath.Join(at.workspace, "pushes.jsonl"))

			var recorded workspace.Push

			if err == nil {
				err = json.Unmarshal(data, &recorded)
			}

			if err != nil || recorded.ID.String() != once || recorded.Outcome != "" || recorded.New != second {
				t.Fatalf("the journal holds %q (%v), want the push's intent alone", data, err)
			}

			want := first

			if c.lands {
				want = second
			}

			if settled := call[workspace.Push](t, start(t, at), "git.push", params{"folder": local.Dir, "id": once}); settled.Outcome != c.outcome || settled.New != second || settled.Old != first || head(bare, "main") != want || lines(t, count) != 1 {
				t.Errorf("after the restart the same ID answered %+v, with the remote at %s after %d pushes; want %s with the remote at %s after one", settled, head(bare, "main"), lines(t, count), c.outcome, want)
			}
		})
	}
}
