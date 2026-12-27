package review_test

import (
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

// On main an agent changes line 2 of ten and it is committed. On side somebody
// else had put a line at the end, and changed line 8, and on other line 2.
func TestWhatGitBringsInIsNoAgentsEdit(t *testing.T) {
	t.Parallel()

	const theirs = "theirs\n"
	was := lines(nil)
	side := lines(map[int]string{8: "side"}) + theirs
	both := lines(map[int]string{2: "agent", 8: "side"}) + theirs

	for name, c := range map[string]struct {
		do   func(t *testing.T, repo *gittest.Repo, app *nytetest.App, run *enginetest.Run)
		base string
	}{
		"a switch to a branch that has the line another way": {
			do: func(_ *testing.T, repo *gittest.Repo, _ *nytetest.App, _ *enginetest.Run) {
				repo.Commit("agent")
				repo.Git("switch", "-q", "other")
			},
		},
		"a formatter's work that is committed, and a new branch": {
			do: func(_ *testing.T, repo *gittest.Repo, _ *nytetest.App, _ *enginetest.Run) {
				repo.Write("a.txt", lines(map[int]string{2: "agent;", 5: "formatted"}))
				repo.Commit("agent")
				repo.Git("switch", "-q", "-c", "new")
			},
			base: was,
		},
		"a stash that is taken back": {
			do: func(t *testing.T, repo *gittest.Repo, app *nytetest.App, _ *enginetest.Run) {
				t.Helper()
				repo.Git("stash", "-q")
				pending(t, app, repo.Dir)
				repo.Git("stash", "pop", "-q")
			},
			base: was,
		},
		"a commit that is taken back, with the owner's own line in it": {
			do: func(t *testing.T, repo *gittest.Repo, app *nytetest.App, _ *enginetest.Run) {
				t.Helper()
				app.Owner().Call("files.write", params{"folder": repo.Dir, "path": "a.txt", "text": lines(map[int]string{2: "agent", 8: "owner"})}).AssertOK()
				repo.Commit("agent")
				pending(t, app, repo.Dir)
				repo.Git("reset", "-q", "--soft", "HEAD~1")
			},
			base: lines(map[int]string{8: "owner"}),
		},
		"a rebase that stops before the edit is back": {
			do: func(t *testing.T, repo *gittest.Repo, app *nytetest.App, _ *enginetest.Run) {
				t.Helper()
				repo.Git("stash", "-q")
				repo.Write("b.txt", "main\n")
				repo.Commit("main")
				repo.Git("stash", "pop", "-q")
				repo.Commit("agent")
				if out, err := repo.Try("rebase", "side"); err == nil {
					t.Fatalf("the rebase didn't stop: %s", out)
				}
				pending(t, app, repo.Dir)
				repo.Write("b.txt", "both\n")
				repo.Git("add", "b.txt")
				repo.Git("-c", "core.editor=true", "rebase", "--continue")
			},
			base: side,
		},
		"an agent's write right after a merge": {
			do: func(t *testing.T, repo *gittest.Repo, _ *nytetest.App, run *enginetest.Run) {
				t.Helper()
				repo.Commit("agent")
				repo.Git("merge", "-q", "--no-edit", "side")
				report(t, run, filepath.Join(repo.Dir, "a.txt"), both, "first\n"+both)
			},
			base: side,
		},
		"a merge that nobody followed, and a restart": {
			do: func(_ *testing.T, repo *gittest.Repo, app *nytetest.App, _ *enginetest.Run) {
				repo.Commit("agent")
				repo.Git("merge", "-q", "--no-edit", "side")
				app.Restart()
			},
			base: side,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			repo := gittest.New(t)
			repo.Write("a.txt", was)
			repo.Commit("first")
			repo.Git("switch", "-q", "-c", "side")
			repo.Write("a.txt", side)
			repo.Write("b.txt", "side\n")
			repo.Commit("side")
			repo.Git("switch", "-q", "-")
			repo.Git("switch", "-q", "-c", "other")
			repo.Write("a.txt", lines(map[int]string{2: "other"}))
			repo.Commit("other")
			repo.Git("switch", "-q", "-")
			app := nytetest.New(t)
			run := agent(t, app, repo.Dir)
			edit(t, run, "a.txt", "line 1\n", "agent\n")

			c.do(t, repo, app, run)

			files := pending(t, app, repo.Dir)
			if c.base == "" {
				if len(files) != 0 {
					t.Errorf("review.watch lists %+v, want nothing", files)
				}
				return
			}
			if got := only(t, files, "a.txt"); got.Base == nil || *got.Base != c.base {
				t.Errorf("base = %q, want %q", *got.Base, c.base)
			}
		})
	}
}

func TestAnUndoTakesNoLineThatGitBroughtIn(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("a.txt", lines(nil))
	repo.Commit("first")
	for branch, line := range map[string]int{"one": 5, "two": 9} {
		repo.Git("branch", branch)
		repo.Git("switch", "-q", branch)
		repo.Write("a.txt", lines(map[int]string{line: branch}))
		repo.Commit(branch)
		repo.Git("switch", "-q", "-")
	}
	app := nytetest.New(t)
	edit(t, agent(t, app, repo.Dir), "a.txt", "line 1\n", "agent\n")
	repo.Commit("agent")
	entry := only(t, pending(t, app, repo.Dir), "a.txt")
	undo := func(version int64) *nytetest.Result {
		return app.Owner().Call("review.undo", params{"folder": repo.Dir, "path": "a.txt", "version": version, "document": 1})
	}

	repo.Git("merge", "-q", "--no-edit", "one")
	undo(entry.Version).AssertCode(api.CodeConflict)

	following := app.Owner().Watch("review.watch", params{"folder": repo.Dir})
	following.Next()
	repo.Git("merge", "-q", "--no-edit", "two")
	entry = only(t, following.Next().Decode[view]("").Files, "a.txt")
	undo(entry.Version).AssertOK()
	if got, want := read(t, filepath.Join(repo.Dir, "a.txt")), lines(map[int]string{5: "one", 9: "two"}); got != want {
		t.Errorf("Undo File left %q, want %q", got, want)
	}
}
