package workspace_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestChangingFilesInOneGoStopsAtTheFirstThatChanged(t *testing.T) {
	t.Parallel()
	files := workspace.New(realTempDir(t), unreviewed{})
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	r := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()
	dir := realTempDir(t)
	for _, name := range []string{"a.txt", "b.txt", "c.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(name+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	document := r.Watch("documents.open", params{"folder": dir, "path": "b.txt"})
	r.Call("documents.change", params{"folder": dir, "path": "b.txt", "version": document.Next().Decode[workspace.Revision]("").Version, "changes": []params{{"text": "b, unsaved\n"}}}).AssertOK()
	version := func(path string) string {
		t.Helper()
		shared, err := files.Text(dir, path, "")
		if err != nil {
			t.Fatal(err)
		}
		return shared.Version
	}

	changes := []workspace.FileChange{
		{Path: "a.txt", Version: version("a.txt"), Edits: []workspace.Edit{{Text: "A\n"}}},
		{Path: "b.txt", Version: version("b.txt"), Edits: []workspace.Edit{{Text: "B, unsaved\n"}}},
		{Path: "c.txt", Version: "an older one", Edits: []workspace.Edit{{Text: "C\n"}}},
	}
	versions, err := files.ChangeAll(t.Context(), dir, changes, "test")
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict || len(versions) != 2 || !slices.Equal(versions, []string{version("a.txt"), version("b.txt")}) {
		t.Errorf("changing three files, the last of which changed, answers %q and %v, want the versions of the first two and a conflict", versions, err)
	}
	for path, want := range map[string]string{"a.txt": "A\n", "b.txt": "b.txt\n", "c.txt": "c.txt\n"} {
		if got, err := os.ReadFile(filepath.Join(dir, path)); err != nil || string(got) != want {
			t.Errorf("%s holds %q on disk (%v), want %q", path, got, err, want)
		}
	}
	if shared, err := files.Text(dir, "b.txt", ""); err != nil || shared.Text != "B, unsaved\n" || !shared.Unsaved {
		t.Errorf("b.txt's document holds %+v (%v), want the change in it, unsaved", shared, err)
	}
}
