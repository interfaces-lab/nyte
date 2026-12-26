package workspace_test

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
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

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const within = 10 * time.Second

type params = nytetest.Params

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

	// WARNING: git.discard moves files to the Trash, which must never be the one of whoever runs the tests.
	bin := filepath.Join(home, "bin")
	if err := errors.Join(
		os.MkdirAll(filepath.Join(home, "trash"), 0o755),
		os.Mkdir(bin, 0o755),
		os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec mv \"$@\" '"+filepath.Join(home, "trash")+"'\n"), 0o755),
		os.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH")),
	); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	code := m.Run()

	_ = os.RemoveAll(home)

	os.Exit(code)
}

func await(events *nytetest.Stream, wanted func(workspace.Change) bool) workspace.Change {
	return events.Until(func(j *nytetest.JSON) bool {
		j.Missing("snapshot").Missing("removed")
		return wanted(j.Decode[workspace.Change](""))
	}).Decode[workspace.Change]("")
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

func porcelain(r *gittest.Repo) string {
	return string(r.Git("status", "--porcelain", "--untracked-files=all"))
}

func answers(t *testing.T, r *nytetest.Client, method string, input params, want any) {
	t.Helper()

	raw := r.Call(method, input).JSON().Raw("")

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

func TestReadsAnswerAsGitReports(t *testing.T) {
	t.Parallel()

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

	server := nytetest.New(t).Owner()
	first, second, fourth, fifth := head(r, "main~2"), head(r, "main~1"), head(r, "topic"), head(r, "main")
	firstCommit := params{"id": first, "parents": []string{}, "author": "Ada", "email": "ada@example.com", "time": 1_700_003_600, "subject": "first"}
	secondCommit := params{"id": second, "parents": []string{first}, "author": "Ada", "email": "ada@example.com", "time": 1_700_007_200, "subject": "second"}

	answers(t, server, "git.status", params{"folder": r.Dir}, params{
		"repository": params{"root": r.Dir, "head": fourth, "branch": "topic", "upstream": params{"name": "origin/topic", "ahead": 1, "behind": 0}},
		"files": []params{
			{"path": "a.txt", "index": "modified", "worktree": "modified"},
			{"path": "d.txt", "worktree": "deleted"},
			{"path": "n.txt", "worktree": "untracked"},
			{"path": "new.txt", "index": "renamed", "from": "old.txt"},
		},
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
		{old: "main...", new: "worktree", files: []params{
			{"path": "a.txt", "status": "modified"},
			{"path": "d.txt", "status": "deleted"},
			{"path": "n.txt", "status": "added", "untracked": true},
			{"path": "new.txt", "from": "old.txt", "status": "renamed"},
			{"path": "t.txt", "status": "added"},
		}},
	} {
		answers(t, server, "git.changes", params{"folder": r.Dir, "old": view.old, "new": view.new}, params{"files": view.files})
	}

	answers(t, server, "git.patches", params{"folder": r.Dir, "old": "HEAD", "new": "index", "paths": []string{"a.txt"}}, params{"patches": []params{
		{"path": "a.txt", "status": "modified", "added": 1, "removed": 1, "patch": string(r.Git("diff", "--cached", "--full-index", "--", "a.txt"))},
	}})
	answers(t, server, "git.file", params{"folder": r.Dir, "old": "HEAD", "new": "index", "path": "new.txt"}, params{"old": params{"text": "old\n"}, "new": params{"text": "old\n"}})
	answers(t, server, "git.file", params{"folder": r.Dir, "old": "index", "new": "worktree", "path": "d.txt"}, params{"old": params{"text": "d\n"}, "new": nil})
	answers(t, server, "git.blob", params{"folder": r.Dir, "id": head(r, "HEAD:t.txt")}, params{"blob": params{"text": string(r.Git("cat-file", "blob", "HEAD:t.txt"))}})
	server.Call("git.blob", params{"folder": r.Dir, "id": strings.Repeat("0", 40)}).AssertCode(api.CodeNotFound)
	server.Call("git.blob", params{"folder": r.Dir, "id": "HEAD"}).AssertCode(api.CodeBadRequest)
	refs := params{
		"head":     fourth,
		"branch":   "topic",
		"branches": []params{{"name": "main", "commit": fifth, "upstream": "origin/main"}, {"name": "topic", "commit": fourth, "upstream": "origin/topic"}},
		"remotes":  []string{"origin"},
		"default":  "main",
	}
	answers(t, server, "git.refs", params{"folder": r.Dir}, refs)
	r.Git("remote", "set-head", "origin", "main")
	refs["default"] = "origin/main"
	answers(t, server, "git.refs", params{"folder": r.Dir}, refs)
	r.Git("update-ref", "--no-deref", "refs/remotes/origin/HEAD", "main")
	refs["default"] = "main"
	answers(t, server, "git.refs", params{"folder": r.Dir}, refs)
	r.Git("remote", "set-head", "origin", "main")
	answers(t, server, "git.log", params{"folder": r.Dir, "rev": "main", "skip": 1, "limit": 1}, params{"commits": []params{secondCommit}, "more": true})
	answers(t, server, "git.blame", params{"folder": r.Dir, "path": "a.txt"}, params{
		"ranges":  []params{{"start": 1, "count": 1, "commit": nil}, {"start": 2, "count": 1, "commit": second}, {"start": 3, "count": 1, "commit": first}, {"start": 4, "count": 1, "commit": nil}},
		"commits": []params{secondCommit, firstCommit},
	})

	if err := errors.Join(os.Remove(filepath.Join(r.Dir, "t.txt")), os.Symlink("a.txt", filepath.Join(r.Dir, "t.txt"))); err != nil {
		t.Fatal(err)
	}

	answers(t, server, "git.patches", params{"folder": r.Dir, "old": "index", "new": "worktree", "paths": []string{"t.txt"}}, params{"patches": []params{
		{"path": "t.txt", "status": "type_changed", "patch": string(r.Git("diff", "--full-index", "--", "t.txt"))},
	}})
}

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

	server := nytetest.New(t).Owner()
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

	for batch := range 50 {
		var done []string

		for range 1 + random.IntN(4) {
			done = append(done, weighted[random.IntN(len(weighted))]())
		}

		got := server.Call("git.status", params{"folder": r.Dir}).Decode[workspace.Change]("").Files
		want := gitStatus(r)

		for i := range got {
			if got[i].ID == "" {
				t.Fatalf("git.status omitted the change id for %s", got[i].Path)
			}
			got[i].ID, got[i].Status = "", ""
		}

		if !slices.Equal(got, want) {
			t.Fatalf("seed %d, batch %d, after\n%s\ngit.status says\n%+v\ngit says\n%+v", seed, batch, strings.Join(done, "\n"), got, want)
		}
	}
}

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

func TestTheWatchFollowsTheRepository(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("f.txt", "one\n")
	r.Commit("first")

	server := nytetest.New(t).Owner()
	events := server.Watch("git.watch", params{"folder": r.Dir})

	first := events.Next().Equals("files", []workspace.File{}).Missing("removed").Decode[workspace.Change]("")

	if first.Repository == nil || first.Repository.Head != head(r, "HEAD") || len(first.Files) != 0 {
		t.Fatalf("the first event is %+v, want a snapshot of a clean repository at HEAD", first)
	}

	r.Write("f.txt", "two\n")
	changed := await(events, func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Worktree == "modified"
	})

	r.Write("f.txt", "three\n")
	again := await(events, func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Worktree == "modified"
	})

	if changed.Files[0].ID == "" || changed.Files[0].ID == again.Files[0].ID {
		t.Fatalf("a second edit kept file id %q", changed.Files[0].ID)
	}
	staged := server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"f.txt"}}).Decode[cursored]("")

	event := await(events, func(event workspace.Change) bool {
		file, ok := listed(event, "f.txt")

		return ok && file.Index == "modified" && file.Worktree == ""
	})

	if event.Cursor < staged.Cursor {
		t.Errorf("the event that shows the stage has the cursor %d, before %d, which git.stage answered", event.Cursor, staged.Cursor)
	}

	r.Git("commit", "-q", "-m", "second")
	committed := head(r, "HEAD")

	await(events, func(event workspace.Change) bool {
		return len(event.Files) == 0 && event.Repository != nil && event.Repository.Head == committed
	})

	if err := os.RemoveAll(filepath.Join(r.Dir, ".git")); err != nil {
		t.Fatal(err)
	}

	await(events, func(event workspace.Change) bool { return event.Repository == nil })

	r.Git("init", "-q", "-b", "main")
	await(events, func(event workspace.Change) bool {
		return event.Repository != nil && event.Repository.Root == r.Dir
	})

	latest := server.Call("git.status", params{"folder": r.Dir}).Decode[workspace.Change]("")
	fresh := server.Watch("git.watch", params{"folder": r.Dir})
	fresh.Next().Equals("cursor", latest.Cursor).Equals("files", latest.Files).Missing("snapshot")

	r.Write("g.txt", "new\n")
	next := await(fresh, func(event workspace.Change) bool {
		_, ok := listed(event, "g.txt")
		return ok
	})
	if len(next.Files) != 2 || next.Files[0] != latest.Files[0] || next.Files[1].Path != "g.txt" {
		t.Errorf("snapshot after adding g.txt = %+v, want unchanged f.txt alongside it", next)
	}
}

type cursored struct {
	Cursor workspace.Cursor `json:"cursor"`
}

func TestWritesRunTheUsersGit(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Commit("first")
	r.Write("a.txt", "a changed\n")
	r.Write("n.txt", "new\n")

	server := trusted(nytetest.New(t).Owner(), r)
	paths := params{"folder": r.Dir, "paths": []string{"a.txt", "n.txt"}}

	for _, step := range []struct {
		method string
		status string
	}{
		{method: "git.stage", status: "M  a.txt\nA  n.txt\n"},
		{method: "git.unstage", status: " M a.txt\n?? n.txt\n"},
		{method: "git.discard", status: ""},
	} {
		server.Call(step.method, paths).AssertOK()

		if got := porcelain(r); got != step.status {
			t.Fatalf("after %s git says\n%s\nwant\n%s", step.method, got, step.status)
		}
	}

	r.Write("a.txt", "a changed\n")
	r.Write("n.txt", "new\n")

	refuses := filepath.Join(r.Dir, ".git", "hooks", "pre-commit")
	hook(t, refuses, "echo 'the hook says no' >&2\nexit 1\n")
	server.Call("git.stage", paths).AssertOK()

	message := params{"folder": r.Dir, "message": "second\n\nwith a body"}

	if refusal := server.Call("git.commit", message).AssertCode(api.CodeConflict).Err(); refusal == nil || !strings.Contains(refusal.Message, "the hook says no") {
		t.Errorf("git.commit with a failing hook returned %v, want a conflict carrying the hook output", refusal)
	}

	if err := os.Remove(refuses); err != nil {
		t.Fatal(err)
	}

	server.Call("git.commit", message).AssertOK()

	if got := strings.TrimSpace(string(r.Git("log", "-1", "--format=%B"))); got != message["message"] {
		t.Errorf("after git.commit HEAD says %q, want %q", got, message["message"])
	}

	branch := func() string { return strings.TrimSpace(string(r.Git("branch", "--show-current"))) }

	server.Call("git.branch", params{"folder": r.Dir, "name": "topic"}).AssertOK()
	branched := branch()
	server.Call("git.checkout", params{"folder": r.Dir, "branch": "main"}).AssertOK()

	if checkedOut := branch(); branched != "topic" || checkedOut != "main" {
		t.Errorf("git.branch topic left HEAD on %s and git.checkout main on %s", branched, checkedOut)
	}

	server.Call("git.status", params{"folder": "relative"}).AssertCode(api.CodeBadRequest)
}

func TestDiscardingKeepsARepositoryInsideTheFolderAndTrashesAFile(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Commit("first")
	r.Write("a.txt", "a changed\n")
	loose := nytetest.NewID("loose")
	r.Write(loose, "loose\n")
	nested := gittest.At(t, filepath.Join(r.Dir, "nested"))
	nested.Write("n.txt", "n\n")
	r.Git("init", "-q", nested.Dir)
	nested.Commit("inside")

	server := nytetest.New(t).Owner()
	refused := server.Call("git.discard", params{"folder": r.Dir, "paths": []string{"a.txt", "nested/"}}).AssertCode(api.CodeConflict).Err()

	if refused == nil || head(nested, "HEAD") == "" || !strings.Contains(refused.Message, "nested is a Git repository") {
		t.Errorf("discarding a repository answered %v", refused)
	}
	if got, want := porcelain(r), " M a.txt\n?? "+loose+"\n?? nested/\n"; got != want {
		t.Errorf("the refused discard left\n%s\nwant\n%s", got, want)
	}

	server.Call("git.discard", params{"folder": r.Dir, "paths": []string{loose}}).AssertOK()

	if kept, err := os.ReadFile(filepath.Join(os.Getenv("HOME"), "trash", loose)); err != nil || string(kept) != "loose\n" {
		t.Errorf("the discarded file in the Trash holds %q (%v)", kept, err)
	}
}

func TestStagingTakesPathsThatAreGoneAndStaged(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("moved.txt", "one\ntwo\nthree\n")
	r.Write("removed.txt", "removed\n")
	r.Write("changed.txt", "changed\n")
	r.Commit("first")
	r.Git("mv", "moved.txt", "new.txt")
	r.Git("rm", "-q", "removed.txt")
	r.Write("changed.txt", "changed again\n")

	server := nytetest.New(t).Owner()
	paths := []string{"changed.txt", "new.txt", "moved.txt", "removed.txt"}
	server.Call("git.stage", params{"folder": r.Dir, "paths": paths}).AssertOK()

	if got, want := porcelain(r), "M  changed.txt\nR  moved.txt -> new.txt\nD  removed.txt\n"; got != want {
		t.Errorf("after git.stage git says\n%s\nwant\n%s", got, want)
	}

	server.Call("git.stage", params{"folder": r.Dir, "paths": paths}).AssertOK()
	server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"never.txt"}}).AssertCode(api.CodeConflict)
}

func TestACommitStagesItsPathsAndUnstagesThemWhenItFails(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("src/a.txt", "a\n")
	r.Write("docs/d.txt", "d\n")
	r.Write("gone.txt", "gone\n")
	r.Commit("first")
	r.Git("rm", "-q", "gone.txt")
	r.Write("src/a.txt", "staged\n")
	r.Git("add", "src/a.txt")
	r.Write("src/a.txt", "changed later\n")
	r.Write("src/new.txt", "new\n")
	r.Write("docs/d.txt", "d changed\n")

	refuses := filepath.Join(r.Dir, ".git", "hooks", "pre-commit")
	hook(t, refuses, "exit 1\n")

	server := trusted(nytetest.New(t).Owner(), r)
	was, first := porcelain(r), head(r, "HEAD")
	server.Call("git.commit", params{"folder": r.Dir, "message": "second", "stage": []string{"."}}).AssertCode(api.CodeConflict)

	if now := porcelain(r); now != was || head(r, "HEAD") != first {
		t.Errorf("a refused commit left\n%s\nwant what was staged before\n%s", now, was)
	}

	if err := os.Remove(refuses); err != nil {
		t.Fatal(err)
	}

	server.Call("git.commit", params{"folder": r.Dir, "message": "second", "stage": []string{"src"}}).AssertOK()

	if now := porcelain(r); now != " M docs/d.txt\n" {
		t.Errorf("committing src left\n%s\nwant only docs changed", now)
	}

	server.Call("git.commit", params{"folder": r.Dir, "message": "third", "stage": []string{"."}}).AssertOK()

	if now := porcelain(r); now != "" {
		t.Errorf("committing everything left\n%s", now)
	}
}

func TestACommitIsRefusedWhileAFileIsConflicted(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("f.txt", "base\n")
	r.Commit("first")
	r.Git("switch", "-q", "-c", "other")
	r.Write("f.txt", "theirs\n")
	r.Commit("theirs")
	r.Git("switch", "-q", "main")
	r.Write("f.txt", "ours\n")
	r.Commit("ours")
	if _, err := r.Try("merge", "other"); err == nil {
		t.Fatal("the merge didn't stop on a conflict")
	}

	server := nytetest.New(t).Owner()
	ours := head(r, "HEAD")

	refused := server.Call("git.commit", params{"folder": r.Dir, "message": "merge", "stage": []string{"."}}).AssertCode(api.CodeConflict).Err()

	if refused == nil || !strings.Contains(refused.Message, "f.txt") || head(r, "HEAD") != ours || porcelain(r) != "UU f.txt\n" {
		t.Errorf("committing a conflict answered %v and left\n%s", refused, porcelain(r))
	}

	r.Write("f.txt", "both\n")
	server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"f.txt"}}).AssertOK()
	server.Call("git.commit", params{"folder": r.Dir, "message": "merge"}).AssertOK()

	if parents := strings.Fields(string(r.Git("log", "-1", "--format=%P"))); len(parents) != 2 {
		t.Errorf("the resolved merge has the parents %v, want two", parents)
	}
}

// A client reverts a file to the last commit by unstaging it and then discarding it.
func TestUnstagingThenDiscardingGoesBackToTheLastCommit(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	server := nytetest.New(t).Owner()
	r.Write("both.txt", "base\n")
	r.Write("dropped.txt", "base\n")
	r.Write("uncached.txt", "kept\n")
	r.Commit("first")
	r.Git("switch", "-q", "-c", "other")
	r.Write("both.txt", "theirs\n")
	r.Write("dropped.txt", "theirs\n")
	r.Commit("theirs")
	r.Git("switch", "-q", "main")
	r.Write("both.txt", "ours\n")
	r.Git("rm", "-q", "dropped.txt")
	r.Commit("ours")
	if _, err := r.Try("merge", "other"); err == nil {
		t.Fatal("the merge didn't stop on a conflict")
	}
	r.Git("rm", "-q", "--cached", "uncached.txt")
	r.Write("vanished.txt", "new\n")
	r.Git("add", "vanished.txt")
	if err := os.Remove(filepath.Join(r.Dir, "vanished.txt")); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{"both.txt", "dropped.txt", "uncached.txt", "vanished.txt"} {
		at := params{"folder": r.Dir, "paths": []string{path}}
		server.Call("git.unstage", at).AssertOK()
		server.Call("git.discard", at).AssertOK()
	}

	if got := porcelain(r); got != "" {
		t.Errorf("after reverting every file git says\n%s", got)
	}
	if text, err := os.ReadFile(filepath.Join(r.Dir, "uncached.txt")); err != nil || string(text) != "kept\n" {
		t.Errorf("the file taken out of git holds %q (%v), want it as committed", text, err)
	}
}

func TestABranchIsSwitchedOnlyAfterTheCommitBeforeIt(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Commit("first")
	r.Git("branch", "topic")
	first := head(r, "HEAD")
	r.Write("a.txt", "a changed\n")
	r.Git("add", "a.txt")

	inHook, goOn := filepath.Join(realTempDir(t), "in"), filepath.Join(realTempDir(t), "on")
	for _, pipe := range []string{inHook, goOn} {
		if err := syscall.Mkfifo(pipe, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	hook(t, filepath.Join(r.Dir, ".git", "hooks", "pre-commit"), "echo in > '"+inHook+"'\ncat '"+goOn+"'\n")

	server := trusted(nytetest.New(t).Owner(), r)
	var both sync.WaitGroup
	both.Go(func() {
		server.Call("git.commit", params{"folder": r.Dir, "message": "second"}).AssertOK()
	})
	if _, err := os.ReadFile(inHook); err != nil {
		t.Fatal(err)
	}
	both.Go(func() {
		server.Call("git.checkout", params{"folder": r.Dir, "branch": "topic"}).AssertOK()
	})
	// A switch that didn't wait would have landed by the time a read sent after it answers.
	server.Call("git.refs", params{"folder": r.Dir}).AssertOK()
	if err := os.WriteFile(goOn, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	both.Wait()

	if head(r, "topic") != first || head(r, "main") == first {
		t.Errorf("main is at %s and topic at %s, want the commit on main only", head(r, "main"), head(r, "topic"))
	}
}

func TestBlameReadsALineThatLooksLikeItsOwnOutput(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("saved.txt", "0123456789012345678901234567890123456789 1 1 1\n012345678901234567890123456789012345678 1 1 1\nlast\n")
	r.Commit("first")

	answers(t, nytetest.New(t).Owner(), "git.blame", params{"folder": r.Dir, "path": "saved.txt"}, params{
		"ranges": []params{{"start": 1, "count": 3, "commit": head(r, "HEAD")}},
	})
}

func TestPatchesPairOnlyTheRenamesTheListingPaired(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	body := func(i int) string {
		return strings.Repeat(fmt.Sprintf("line of file %d\n", i), 8)
	}
	const many = 1010
	for i := range many {
		r.Write(fmt.Sprintf("old/%04d/index.ts", i), body(i))
	}
	r.Commit("first")
	if err := os.Rename(filepath.Join(r.Dir, "old"), filepath.Join(r.Dir, "new")); err != nil {
		t.Fatal(err)
	}
	for i := range many {
		r.Write(fmt.Sprintf("new/%04d/index.ts", i), body(i)+"edited\n")
	}
	r.Git("add", "-A")

	server := nytetest.New(t).Owner()
	between := params{"folder": r.Dir, "old": "HEAD", "new": "worktree"}
	listed := server.Call("git.changes", between).Decode[[]workspace.Changed]("files")
	if len(listed) != 2*many {
		t.Fatalf("git.changes lists %d files; this test needs the %d that git leaves unpaired", len(listed), 2*many)
	}

	between["paths"] = []string{"old/0007/index.ts", "new/0007/index.ts"}
	patches := server.Call("git.patches", between).Decode[[]workspace.Changed]("patches")
	if len(patches) != 2 || patches[0].Status != "added" || patches[1].Status != "deleted" || !strings.Contains(patches[0].Patch, "new file mode") || !strings.Contains(patches[1].Patch, "deleted file mode") {
		t.Errorf("git.patches answered %+v, want the added and the deleted file git.changes lists", patches)
	}
}

func TestAFileTakenOutOfTheIndexIsListedAsItDiffers(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("same.txt", "same\n")
	r.Write("edited.txt", "one\ntwo\n")
	r.Write("dropped.txt", "dropped\n")
	r.Commit("first")
	r.Git("branch", "base")
	r.Git("rm", "-q", "--cached", "dropped.txt")
	r.Git("commit", "-q", "-m", "second")
	r.Write("dropped.txt", "dropped, then edited\n")
	r.Git("rm", "-q", "--cached", "same.txt", "edited.txt")
	r.Write("edited.txt", "one\nthree\n")
	staged := porcelain(r)

	server := nytetest.New(t).Owner()
	type row struct {
		path, status   string
		untracked      bool
		added, removed int
	}
	list := func(old string) []row {
		var rows []row
		for _, f := range server.Call("git.changes", params{"folder": r.Dir, "old": old, "new": "worktree"}).Decode[[]workspace.Changed]("files") {
			rows = append(rows, row{f.Path, f.Status, f.Untracked, f.Added, f.Removed})
		}
		return rows
	}

	edited := row{"edited.txt", "modified", false, 1, 1}
	if got, want := list("HEAD"), []row{{"dropped.txt", "added", true, 1, 0}, edited}; !slices.Equal(got, want) {
		t.Errorf("HEAD against the work tree lists %+v, want %+v", got, want)
	}
	if got, want := list("base..."), []row{{"dropped.txt", "modified", false, 1, 1}, edited}; !slices.Equal(got, want) {
		t.Errorf("base against the work tree lists %+v, want %+v", got, want)
	}

	patches := server.Call("git.patches", params{"folder": r.Dir, "old": "base...", "new": "worktree", "paths": []string{"dropped.txt", "edited.txt", "same.txt"}}).Decode[[]workspace.Changed]("patches")
	if len(patches) != 2 || !strings.Contains(patches[0].Patch, "-dropped\n+dropped, then edited\n") || !strings.Contains(patches[1].Patch, "-two\n+three\n") {
		t.Errorf("git.patches answered %+v, want what changed in each file", patches)
	}
	if got := porcelain(r); got != staged {
		t.Errorf("reading the changes left the index\n%s\nwant\n%s", got, staged)
	}
}

func TestARepositorysFSMonitorNeverRuns(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Commit("first")
	ran := filepath.Join(realTempDir(t), "ran")
	monitor := filepath.Join(r.Dir, ".git", "monitor")
	hook(t, monitor, "echo ran >> '"+ran+"'\n")
	r.Git("config", "core.fsmonitor", monitor)
	r.Write("a.txt", "a changed\n")
	if err := os.RemoveAll(ran); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()
	server.Call("git.status", params{"folder": r.Dir}).AssertOK()
	server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"a.txt"}}).AssertOK()
	server.Call("git.commit", params{"folder": r.Dir, "message": "second"}).AssertOK()

	if got := lines(t, ran); got != 0 {
		t.Errorf("core.fsmonitor from the repository's config ran %d times, want 0", got)
	}
}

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

// trusted has the owner trust a repository, whose hooks then run.
func trusted(owner *nytetest.Client, repo *gittest.Repo) *nytetest.Client {
	owner.Call("workspace.trust", params{"folder": repo.Dir, "trusted": true}).AssertOK()
	return owner
}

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
	return nytetest.NewID("push")
}

// twoRemotes is a repository whose origin has the default branch main, and whose
// upstream has main and the default branch trunk.
func twoRemotes(t *testing.T) (local, origin, upstream *gittest.Repo) {
	t.Helper()

	local, origin, _ = remote(t)
	dir := filepath.Join(realTempDir(t), "upstream.git")
	local.Git("init", "--bare", "-q", "-b", "trunk", dir)
	local.Git("remote", "add", "upstream", dir)
	local.Git("push", "-q", "upstream", "main", "main:trunk")
	local.Git("push", "-q", "origin", "main:topic1")
	local.Git("fetch", "-q", "--all")
	local.Git("remote", "set-head", "origin", "main")
	return local, origin, gittest.At(t, dir)
}

func branches(r *gittest.Repo) string {
	return string(r.Git("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"))
}

func TestAPullRequestPushesOnlyToItsOwnBranch(t *testing.T) {
	t.Parallel()

	for name, c := range map[string]struct {
		setUp func(local, origin *gittest.Repo)
		means string
		says  string
	}{
		"made from another remote's main": {
			func(local, _ *gittest.Repo) { local.Git("switch", "-q", "-c", "topic", "upstream/main") },
			"topic", "upstream/main",
		},
		"made from another branch": {
			func(local, _ *gittest.Repo) { local.Git("switch", "-q", "-c", "topic", "origin/topic1") },
			"topic", "origin/topic1",
		},
		"the default of the remote it goes to": {
			func(local, _ *gittest.Repo) { local.Git("switch", "-q", "-c", "trunk", "upstream/trunk") },
			"trunk", "default branch",
		},
		"the default of the address it is pushed to": {
			func(local, origin *gittest.Repo) {
				local.Git("switch", "-q", "-c", "topic")
				local.Git("push", "-q", "-u", "upstream", "topic")
				local.Git("config", "remote.upstream.pushurl", origin.Dir)
				origin.Git("branch", "topic", "main")
				origin.Git("symbolic-ref", "HEAD", "refs/heads/topic")
			},
			"topic", "default branch",
		},
		"the default without an upstream": {
			func(local, _ *gittest.Repo) { local.Git("branch", "--unset-upstream") },
			"main", "default branch",
		},
		"no known default": {
			func(local, origin *gittest.Repo) {
				local.Git("switch", "-q", "-c", "topic")
				origin.Git("symbolic-ref", "HEAD", "refs/heads/gone")
			},
			"topic", "doesn't say",
		},
		"switched since it was checked": {
			func(local, _ *gittest.Repo) { local.Git("switch", "-q", "-c", "other") },
			"topic", "no longer checked out",
		},
		"on no branch": {
			func(local, _ *gittest.Repo) { local.Git("switch", "-q", "--detach") },
			"main", "no longer checked out",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			local, origin, upstream := twoRemotes(t)
			c.setUp(local, origin)
			local.Write("a.txt", "work\n")
			local.Commit("work")
			before := branches(origin) + branches(upstream)

			server := trusted(nytetest.New(t).Owner(), local)
			checked := server.Call("git.check_push", params{"folder": local.Dir, "pull_request": c.means}).AssertCode(api.CodeConflict).Err()
			refused := server.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": c.means}).AssertCode(api.CodeConflict).Err()

			if refused == nil || !strings.Contains(refused.Message, c.says) {
				t.Errorf("the push answered %v, want a refusal that says %q", refused, c.says)
			}
			if checked == nil || refused == nil || checked.Message != refused.Message {
				t.Errorf("the check answered %v, want the push's refusal, %v", checked, refused)
			}
			if after := branches(origin) + branches(upstream); after != before {
				t.Errorf("the remotes had\n%s\nand now have\n%s", before, after)
			}
		})
	}
}

func TestAPullRequestAsksEveryAddressItsRemotePushesTo(t *testing.T) {
	t.Parallel()

	for _, key := range []string{"url", "pushurl"} {
		t.Run(key, func(t *testing.T) {
			t.Parallel()

			local, origin, upstream := twoRemotes(t)
			local.Git("switch", "-q", "-c", "topic")
			local.Write("a.txt", "work\n")
			local.Commit("work")
			if key == "pushurl" {
				local.Git("config", "remote.origin.pushurl", origin.Dir)
			}
			local.Git("config", "--add", "remote.origin."+key, upstream.Dir)
			upstream.Git("branch", "topic", "main")
			upstream.Git("symbolic-ref", "HEAD", "refs/heads/topic")
			before := branches(origin) + branches(upstream)
			server := trusted(nytetest.New(t).Owner(), local)

			refused := server.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "topic"}).AssertCode(api.CodeConflict).Err()

			if refused == nil || !strings.Contains(refused.Message, "default branch") {
				t.Errorf("the push answered %v, want a refusal that names the default branch", refused)
			}
			if after := branches(origin) + branches(upstream); after != before {
				t.Errorf("the remotes had\n%s\nand now have\n%s", before, after)
			}

			upstream.Git("symbolic-ref", "HEAD", "refs/heads/trunk")
			server.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "topic"}).AssertOK()

			if want := head(local, "topic"); head(origin, "topic") != want || head(upstream, "topic") != want {
				t.Errorf("topic is on neither or one of the two addresses, want %s on both", want)
			}
		})
	}
}

func TestAPullRequestsFirstPushMakesItsBranch(t *testing.T) {
	t.Parallel()

	local, origin, upstream := twoRemotes(t)
	server := trusted(nytetest.New(t).Owner(), local)
	server.Call("git.refs", params{"folder": local.Dir}).AssertOK()
	local.Git("switch", "-q", "-c", "topic")
	local.Write("a.txt", "work\n")
	local.Commit("work")
	main, others := head(origin, "main"), branches(upstream)

	was := branches(origin)
	server.Call("git.check_push", params{"folder": local.Dir, "pull_request": "topic"}).AssertOK()
	if now := branches(origin); now != was {
		t.Errorf("checking the push changed origin from\n%s\nto\n%s", was, now)
	}

	pushed := server.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "topic"}).Decode[workspace.Push]("")

	if pushed.Outcome != workspace.OutcomePushed || head(origin, "topic") != head(local, "topic") || head(origin, "main") != main || branches(upstream) != others {
		t.Errorf("the push answered %+v and origin has\n%s", pushed, branches(origin))
	}
	if tracked := strings.TrimSpace(string(local.Git("rev-parse", "--abbrev-ref", "topic@{upstream}"))); tracked != "origin/topic" {
		t.Errorf("topic tracks %s, want origin/topic", tracked)
	}
}

func TestABranchSwitchedWhileItsPushIsCheckedIsPushedAsChecked(t *testing.T) {
	t.Parallel()

	local, origin, _ := twoRemotes(t)
	local.Git("switch", "-q", "-c", "other")
	local.Write("a.txt", "other work\n")
	local.Commit("other work")
	local.Git("switch", "-q", "-c", "topic", "main")
	local.Write("a.txt", "work\n")
	local.Commit("work")
	was := branches(origin)

	answersAfterASwitch := filepath.Join(realTempDir(t), "upload-pack")
	hook(t, answersAfterASwitch, "git -C '"+local.Dir+"' switch -q other && exec git-upload-pack \"$@\"\n")
	local.Git("config", "remote.origin.uploadpack", answersAfterASwitch)

	pushed := trusted(nytetest.New(t).Owner(), local).Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "topic"}).Decode[workspace.Push]("")

	if on := strings.TrimSpace(string(local.Git("branch", "--show-current"))); on != "other" {
		t.Fatalf("%s is checked out, so nothing was switched during the check", on)
	}
	if pushed.Branch != "topic" || pushed.Ref != "refs/heads/topic" || head(origin, "topic") != head(local, "topic") {
		t.Errorf("the push answered %+v", pushed)
	}
	origin.Git("branch", "-D", "topic")
	if now := branches(origin); now != was {
		t.Errorf("origin's other branches were\n%s\nand are\n%s", was, now)
	}
}

// twoAddresses is a repository whose origin pushes to two bare ones, which both
// have the branch main at the commit before the last.
func twoAddresses(t *testing.T) (local, one, two *gittest.Repo) {
	t.Helper()

	local, one, _ = remote(t)
	dir := filepath.Join(realTempDir(t), "two.git")
	local.Git("init", "--bare", "-q", "-b", "main", dir)
	local.Git("push", "-q", dir, "main")
	local.Git("config", "--add", "remote.origin.url", dir)
	local.Write("a.txt", "second\n")
	local.Commit("second")
	return local, one, gittest.At(t, dir)
}

func TestAPushToSeveralAddressesAnswersWithTheWorst(t *testing.T) {
	t.Parallel()

	for name, c := range map[string]struct {
		has, refuses, missing string
		outcome               workspace.Outcome
		took                  string
		says                  []string
	}{
		"both take it":              {outcome: workspace.OutcomePushed},
		"the first has it already":  {has: "ONE", outcome: workspace.OutcomePushed},
		"the second has it already": {has: "TWO", outcome: workspace.OutcomePushed},
		"the second refuses": {
			refuses: "TWO", outcome: workspace.OutcomeRejected, took: "ONE",
			says: []string{"ONE took it", "TWO didn't: [remote rejected] (pre-receive hook declined)"},
		},
		"the first has it and the second refuses": {
			has: "ONE", refuses: "TWO", outcome: workspace.OutcomeRejected, took: "ONE",
			says: []string{"ONE took it", "TWO didn't"},
		},
		"the first refuses": {
			refuses: "ONE", outcome: workspace.OutcomeRejected, took: "TWO",
			says: []string{"ONE didn't", "TWO took it"},
		},
		"the second is missing": {
			missing: "TWO", outcome: workspace.OutcomeFailed, took: "ONE",
			says: []string{"ONE took it", "git reported nothing for TWO", "does not appear to be a git repository"},
		},
		"the first is missing": {
			missing: "ONE", outcome: workspace.OutcomeFailed,
			says: []string{"git reported nothing for ONE", "git reported nothing for TWO"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			local, one, two := twoAddresses(t)
			at := map[string]*gittest.Repo{"ONE": one, "TWO": two}
			if c.has != "" {
				local.Git("push", "-q", at[c.has].Dir, "main")
			}
			if c.refuses != "" {
				hook(t, filepath.Join(at[c.refuses].Dir, "hooks", "pre-receive"), "exit 1\n")
			}
			if c.missing != "" {
				if err := os.RemoveAll(at[c.missing].Dir); err != nil {
					t.Fatal(err)
				}
			}
			named := strings.NewReplacer("ONE", one.Dir, "TWO", two.Dir)
			server := trusted(nytetest.New(t).Owner(), local)

			push := params{"folder": local.Dir, "id": newPush()}
			pushed := server.Call("git.push", push).Decode[workspace.Push]("")

			if pushed.Outcome != c.outcome {
				t.Errorf("the push answered %q (%s), want %q", pushed.Outcome, pushed.Detail, c.outcome)
			}
			for _, words := range c.says {
				if !strings.Contains(pushed.Detail, named.Replace(words)) {
					t.Errorf("the push says\n%s\nwant %q in it", pushed.Detail, named.Replace(words))
				}
			}
			if c.took == "" && strings.Contains(pushed.Detail, "took it") {
				t.Errorf("no address took the push, and it says\n%s", pushed.Detail)
			}
			if again := server.Call("git.push", push).Decode[workspace.Push](""); again.Outcome != pushed.Outcome || again.Detail != pushed.Detail {
				t.Errorf("the same ID answered %+v, want %+v", again, pushed)
			}
			for address, r := range at {
				if (c.took == address || c.outcome == workspace.OutcomePushed) && head(r, "main") != head(local, "main") {
					t.Errorf("%s doesn't have the commit", address)
				}
			}
		})
	}
}

func TestAPushSaysNoPasswordOfAnAddress(t *testing.T) {
	t.Parallel()

	local, one, two := twoAddresses(t)
	hook(t, filepath.Join(two.Dir, "hooks", "pre-receive"), "exit 1\n")
	local.Git("config", "--unset-all", "remote.origin.url")
	local.Git("config", "--add", "remote.origin.url", "file://ada:secret@"+one.Dir)
	local.Git("config", "--add", "remote.origin.url", "file://ada:secret@"+two.Dir)

	pushed := trusted(nytetest.New(t).Owner(), local).Call("git.push", params{"folder": local.Dir, "id": newPush()}).Decode[workspace.Push]("")

	if want := "file://" + one.Dir + " took it\nfile://" + two.Dir + " didn't: "; !strings.HasPrefix(pushed.Detail, want) || strings.Contains(pushed.Detail, "secret") {
		t.Errorf("the push says\n%s\nwant it to start with\n%s", pushed.Detail, want)
	}
}

func TestAPushToSeveralAddressesSettlesOnlyWhatEachOneHolds(t *testing.T) {
	t.Parallel()

	for name, c := range map[string]struct {
		first, second, missing bool
		outcome                workspace.Outcome
		says                   []string
	}{
		"both have it":   {first: true, second: true, outcome: workspace.OutcomePushed},
		"neither has it": {outcome: workspace.OutcomeFailed},
		"only the first has it": {
			first: true, outcome: workspace.OutcomeUnknown,
			says: []string{"ONE has the commit", "TWO has OLD"},
		},
		"the second is missing": {
			first: true, missing: true, outcome: workspace.OutcomeUnknown,
			says: []string{"ONE has the commit", "TWO couldn't be asked"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			local, one, two := twoAddresses(t)
			if c.first {
				local.Git("push", "-q", one.Dir, "main")
			}
			if c.second {
				local.Git("push", "-q", two.Dir, "main")
			}
			if c.missing {
				if err := os.RemoveAll(two.Dir); err != nil {
					t.Fatal(err)
				}
			}
			old := head(local, "main~")
			named := strings.NewReplacer("ONE", one.Dir, "TWO", two.Dir, "OLD", old)
			app := nytetest.New(t)
			trusted(app.Owner(), local)
			once := newPush()
			intent, err := json.Marshal(params{
				"id": once, "root": local.Dir, "branch": "main", "remote": "origin",
				"ref": "refs/heads/main", "old": old, "new": head(local, "main"),
			})
			if err != nil {
				t.Fatal(err)
			}
			dir := filepath.Join(app.Home(), "workspace")
			if err := errors.Join(os.MkdirAll(dir, 0o700), os.WriteFile(filepath.Join(dir, "pushes.jsonl"), append(intent, '\n'), 0o600)); err != nil {
				t.Fatal(err)
			}

			settled := app.Owner().Call("git.push", params{"folder": local.Dir, "id": once}).Decode[workspace.Push]("")

			if settled.Outcome != c.outcome {
				t.Errorf("the push settled as %q (%s), want %q", settled.Outcome, settled.Detail, c.outcome)
			}
			for _, words := range c.says {
				if !strings.Contains(settled.Detail, named.Replace(words)) {
					t.Errorf("it says\n%s\nwant %q in it", settled.Detail, named.Replace(words))
				}
			}
		})
	}
}

func TestAnOrdinaryPushFollowsTheUpstream(t *testing.T) {
	t.Parallel()

	local, _, upstream := twoRemotes(t)
	local.Git("branch", "-q", "--set-upstream-to=upstream/main")
	local.Write("a.txt", "work\n")
	local.Commit("work")

	pushed := trusted(nytetest.New(t).Owner(), local).Call("git.push", params{"folder": local.Dir, "id": newPush()}).Decode[workspace.Push]("")

	if pushed.Outcome != workspace.OutcomePushed || pushed.Remote != "upstream" || head(upstream, "main") != head(local, "main") {
		t.Errorf("the push of main, which tracks upstream/main, answered %+v", pushed)
	}
}

func TestAPushHappensOnce(t *testing.T) {
	t.Parallel()

	local, bare, count := remote(t)
	server := trusted(nytetest.New(t).Owner(), local)
	first := head(local, "HEAD")

	local.Write("a.txt", "second\n")
	local.Commit("second")

	second := head(local, "HEAD")
	once := newPush()
	pushed := server.Call("git.push", params{"folder": local.Dir, "id": once}).Decode[workspace.Push]("")

	if pushed.Outcome != workspace.OutcomePushed || pushed.Remote != "origin" || pushed.Ref != "refs/heads/main" || pushed.Old != first || pushed.New != second || head(bare, "main") != second {
		t.Fatalf("git.push answered %+v and the remote has %s, want %s pushed over %s", pushed, head(bare, "main"), second, first)
	}

	local.Write("a.txt", "third\n")
	local.Commit("third")

	if again := server.Call("git.push", params{"folder": local.Dir, "id": once}).Decode[workspace.Push](""); again.Outcome != pushed.Outcome || again.New != second || head(bare, "main") != second || lines(t, count) != 1 {
		t.Errorf("the same ID again answered %+v with the remote at %s after %d pushes, want %+v with the remote unmoved after one", again, head(bare, "main"), lines(t, count), pushed)
	}

	other := gittest.At(t, realTempDir(t))
	other.Git("clone", "-q", bare.Dir, other.Dir)
	other.Write("a.txt", "from elsewhere\n")
	other.Commit("elsewhere")
	other.Git("push", "-q")

	elsewhere := head(bare, "main")

	if rejected := server.Call("git.push", params{"folder": local.Dir, "id": newPush()}).Decode[workspace.Push](""); rejected.Outcome != workspace.OutcomeRejected || head(bare, "main") != elsewhere {
		t.Errorf("a push that isn't a fast-forward answered %+v with the remote at %s, want rejected with the remote at %s", rejected, head(bare, "main"), elsewhere)
	}

	server.Call("git.push", params{"folder": other.Dir, "id": once}).AssertCode(api.CodeConflict)
}

func TestAPushCutShortIsSettledAfterARestart(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string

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

			script := "mkdir '" + gate + ".held' 2> /dev/null || exit 0\ncat '" + gate + "' > /dev/null\nexit 1\n"

			if c.blocked == "pre-receive" {
				script = "echo push >> '" + count + "'\n" + script
			}

			hook(t, filepath.Join(bare.Dir, "hooks", c.blocked), script)

			app := nytetest.New(t)
			trusted(app.Owner(), local)
			before, dialErr := client.Dial(t.Context(), app.Owner().Socket())
			if dialErr != nil {
				t.Fatal(dialErr)
			}
			defer func() { _ = before.Close() }()
			once := newPush()
			answered := make(chan error, 1)

			go func() {
				answered <- before.Call(context.Background(), "git.push", params{"folder": local.Dir, "id": once}, nil)
			}()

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

			app.Close()

			if err := <-answered; err == nil {
				t.Errorf("git.push answered as its server closed under it")
			}

			data, err := os.ReadFile(filepath.Join(app.Home(), "workspace", "pushes.jsonl"))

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

			app.Restart()
			if settled := app.Owner().Call("git.push", params{"folder": local.Dir, "id": once}).Decode[workspace.Push](""); settled.Outcome != c.outcome || settled.New != second || settled.Old != first || head(bare, "main") != want || lines(t, count) != 1 {
				t.Errorf("after the restart the same ID answered %+v, with the remote at %s after %d pushes; want %s with the remote at %s after one", settled, head(bare, "main"), lines(t, count), c.outcome, want)
			}
		})
	}
}

func TestGitWatchBoundsTheDirtyWindowAndStatusListsEveryFile(t *testing.T) {
	t.Parallel()
	for _, prefix := range []string{"a", strings.Repeat("long", 40)} {
		r := gittest.New(t)
		for i := range 510 {
			r.Write(fmt.Sprintf("%s%03d", prefix, i), "dirty")
		}
		owner := nytetest.New(t).Owner()
		at := params{"folder": r.Dir}
		all := owner.Call("git.status", at).JSON().Missing("more").Decode[[]workspace.File]("files")
		if len(all) != 510 || len(all) != len(gitStatus(r)) {
			t.Fatalf("git.status listed %d files, want all 510 dirty paths", len(all))
		}
		watch := owner.Watch("git.watch", at)
		snapshot := watch.Next()
		seen := snapshot.Decode[workspace.Change]("")
		if len(seen.Files) == 0 || len(seen.Files) > 500 || seen.More != len(all)-len(seen.Files) || !slices.Equal(seen.Files, all[:len(seen.Files)]) {
			t.Fatalf("git.watch listed %d files and %d more, want a prefix of git.status and the remaining count", len(seen.Files), seen.More)
		}
		if n := len(snapshot.Raw("files")); n > 64<<10 || (prefix == "a" && len(seen.Files) != 500) {
			t.Fatalf("git.watch sent %d files in %d bytes, want up to 500 within 64 KiB", len(seen.Files), n)
		}
		if seen.MoreStaged != 0 {
			t.Errorf("git.watch counts %d staged files past the list, want none", seen.MoreStaged)
		}
		r.Git("add", seen.Files[0].Path, all[len(all)-1].Path, all[len(all)-2].Path)
		for seen.MoreStaged != 2 {
			seen = watch.Next().Decode[workspace.Change]("")
		}
	}
}
