package workspace_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestAMarkSeesWritesInTheFolderAndItsDocumentsButNotInGitOrWhatGitIgnores(t *testing.T) {
	t.Parallel()
	files := workspace.New(realTempDir(t), unreviewed{})
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	r := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()
	repo := gittest.New(t)
	repo.Write(".gitignore", "build/\n")
	repo.Write("a.txt", "a\n")
	repo.Write("build/out.txt", "out\n")
	repo.Commit("base")
	if _, _, err := files.Listed(t.Context(), repo.Dir); err != nil {
		t.Fatal(err)
	}
	document := r.Watch("documents.open", params{"folder": repo.Dir, "path": "a.txt"})
	version := document.Next().Decode[workspace.Revision]("").Version

	for _, tc := range []struct {
		name    string
		write   func()
		written bool
	}{
		{"a commit, which writes in .git alone", func() { repo.Git("commit", "-q", "--allow-empty", "-m", "empty") }, false},
		{"a write to a folder git ignores", func() { repo.Write("build/out.txt", "out again\n") }, false},
		{"a change to a document's text", func() {
			r.Call("documents.change", params{"folder": repo.Dir, "path": "a.txt", "version": version, "changes": []params{{"text": "a, unsaved\n"}}}).AssertOK()
		}, true},
		{"a write to a file git doesn't ignore", func() { repo.Write("b.txt", "b\n") }, true},
	} {
		mark, err := files.Marked(repo.Dir)
		if err != nil {
			t.Fatal(err)
		}
		tc.write()
		if got := files.WrittenSince(mark); got != tc.written {
			t.Errorf("after %s, written since the mark is %v, want %v", tc.name, got, tc.written)
		}
	}
}
