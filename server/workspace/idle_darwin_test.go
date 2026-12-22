package workspace_test

import (
	"runtime"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func eventually(t *testing.T, what string, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(within)
	for !done() {
		if time.Now().After(deadline) {
			t.Fatalf("not within %v: %s", within, what)
		}
		runtime.Gosched()
	}
}

func TestAFolderNobodyFollowsIsLetGoOnceItHasBeenIdle(t *testing.T) {
	t.Parallel()
	files := workspace.NewIdle(realTempDir(t), unreviewed{}, 50*time.Millisecond)
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	r := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()

	kept, idle, listedOnly := gittest.New(t), gittest.New(t), realTempDir(t)
	for _, repo := range []*gittest.Repo{kept, idle} {
		repo.Write("a.txt", "a\n")
		repo.Commit("base")
	}

	watched := r.Watch("git.watch", params{"folder": kept.Dir})
	watched.Next()
	treeEvents := r.Watch("files.watch", params{"folder": listedOnly})
	treeEvents.Next()
	document := r.Watch("documents.open", params{"folder": kept.Dir, "path": "a.txt"})
	opened := document.Next().Decode[workspace.Revision]("")
	r.Call("documents.change", params{"folder": kept.Dir, "path": "a.txt", "version": opened.Version, "changes": []params{{"text": "unsaved\n"}}}).AssertOK()

	r.Call("git.status", params{"folder": idle.Dir}).AssertOK()
	r.First("files.watch", params{"folder": idle.Dir}).AssertOK()

	followed := func(repos, trees []string) func() bool {
		wantRepos, wantTrees := slices.Clone(repos), slices.Clone(trees)
		slices.Sort(wantRepos)
		slices.Sort(wantTrees)
		return func() bool {
			nowRepos, nowTrees := files.RetainedRoots()
			return slices.Equal(nowRepos, wantRepos) && slices.Equal(nowTrees, wantTrees)
		}
	}

	eventually(t, "the repository and folder only a finished call used are let go, and the watched ones kept", followed([]string{kept.Dir}, []string{kept.Dir, listedOnly}))

	treeEvents.Cancel()
	eventually(t, "the files.watch folder is let go once its watch ended", followed([]string{kept.Dir}, []string{kept.Dir}))

	kept.Write("b.txt", "b\n")
	await(watched, func(event workspace.Change) bool {
		_, ok := listed(event, "b.txt")
		return ok
	})

	watched.Cancel()
	document.Cancel()
	eventually(t, "the repository is let go once its watch ended, while the unsaved document keeps its folder", followed(nil, []string{kept.Dir}))

	r.Call("documents.save", params{"folder": kept.Dir, "path": "a.txt"}).AssertOK()
	eventually(t, "the folder is let go once its document is saved", followed(nil, nil))
}

func TestAWatchThatEndsLetsGoOfItsUseAtOnceWhileTheFolderStaysKeptIdle(t *testing.T) {
	t.Parallel()
	files := workspace.NewIdle(realTempDir(t), unreviewed{}, time.Hour)
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	r := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()
	folder := realTempDir(t)

	watched := r.Watch("files.watch", params{"folder": folder})
	watched.Next()
	if used := files.Subscribers()["folders"]; used != 1 {
		t.Fatalf("with a files.watch open the workspace counts %d uses of folders; want 1", used)
	}

	watched.Cancel()
	eventually(t, "the watch's use of its folder ends with the watch: Subscribers counts it until the lease is let go", func() bool { return files.Subscribers()["folders"] == 0 })
	if _, trees := files.RetainedRoots(); !slices.Contains(trees, folder) {
		t.Errorf("the folder was let go as its watch ended; want it kept idle for an hour, as idle says: %v", trees)
	}
}

func TestAWatchShowsWhatTheOwnerStagedWithoutWaitingOutItsRest(t *testing.T) {
	t.Parallel()
	files := workspace.NewIdle(realTempDir(t), unreviewed{}, time.Hour)
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	r := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()
	repo := gittest.New(t)
	repo.Write("a.txt", "a\n")
	repo.Commit("base")

	watched := r.Watch("git.watch", params{"folder": repo.Dir})
	watched.Next()
	files.RestFor(time.Hour)
	repo.Write("a.txt", "a changed\n")
	r.Call("git.stage", params{"folder": repo.Dir, "paths": []string{"a.txt"}}).AssertOK()
	await(watched, func(event workspace.Change) bool {
		file, ok := listed(event, "a.txt")
		return ok && file.Index != ""
	})
}

type unreviewed struct{ workspace.Reviewer }

func (unreviewed) Reviewing(string) bool { return false }
