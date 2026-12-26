package workspace_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestChangedListsWhatDiffersBetweenTwoSnapshots(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t)
	repo.Write("app/kept.ts", "kept\n")
	repo.Write("app/edited.ts", "one\n")
	repo.Write("app/removed.ts", "gone soon\n")
	repo.Write("lib/edited.ts", "one\n")
	repo.Commit("start")
	w := workspace.New(t.TempDir(), nil)
	t.Cleanup(func() { _ = w.Close() })

	before := w.Snapshot(t.Context(), repo.Dir)
	repo.Write("app/edited.ts", "two\n")
	repo.Write("app/untracked.ts", "new\n")
	repo.Write("lib/edited.ts", "two\n")
	if err := os.Remove(filepath.Join(repo.Dir, "app", "removed.ts")); err != nil {
		t.Fatal(err)
	}
	after := w.Snapshot(t.Context(), repo.Dir)
	if before == "" || after == "" || before == after {
		t.Fatalf("the snapshots are %q and %q, want two of a folder that changed", before, after)
	}

	in := func(folder string, names ...string) []string {
		for i, name := range names {
			names[i] = filepath.Join(repo.Dir, folder, name)
		}
		return names
	}
	whole, err := w.Changed(t.Context(), repo.Dir, before, after)
	if want := slices.Concat(in("app", "edited.ts", "removed.ts", "untracked.ts"), in("lib", "edited.ts")); err != nil || !slices.Equal(whole, want) {
		t.Errorf("Changed of the repository = %q, %v, want %q", whole, err, want)
	}
	// A folder inside the repository has only its own.
	app := filepath.Join(repo.Dir, "app")
	inside, err := w.Changed(t.Context(), app, before, after)
	if want := in("app", "edited.ts", "removed.ts", "untracked.ts"); err != nil || !slices.Equal(inside, want) {
		t.Errorf("Changed of app = %q, %v, want %q", inside, err, want)
	}
	if same, err := w.Changed(t.Context(), repo.Dir, after, after); err != nil || len(same) != 0 {
		t.Errorf("Changed between a snapshot and itself = %q, %v, want nothing", same, err)
	}
}

func TestSnapshotHasAnEditGitCanTellOnlyByContent(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t)
	repo.Git("config", "core.trustctime", "false")
	// The file, the index and the edit share one time, and the edit keeps the size.
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	file, index := filepath.Join(repo.Dir, "a.ts"), filepath.Join(repo.Dir, ".git", "index")
	touch := func(path string) {
		if err := os.Chtimes(path, at, at); err != nil {
			t.Fatal(err)
		}
	}
	repo.Write("a.ts", "one\n")
	touch(file)
	repo.Commit("start")
	touch(index)
	repo.Write("a.ts", "two\n")
	touch(file)

	w := workspace.New(t.TempDir(), nil)
	t.Cleanup(func() { _ = w.Close() })
	changed, err := w.Changed(t.Context(), repo.Dir, "HEAD^{tree}", w.Snapshot(t.Context(), repo.Dir))
	if err != nil || !slices.Equal(changed, []string{file}) {
		t.Errorf("Changed since the commit = %q, %v, want %q", changed, err, file)
	}
}
