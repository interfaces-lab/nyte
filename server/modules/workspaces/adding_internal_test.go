package workspaces

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func newWorkspace(t *testing.T) id.Workspace {
	t.Helper()

	var made id.Workspace
	if err := made.UnmarshalText([]byte("workspace_" + uuid.NewV7().String())); err != nil {
		t.Fatal(err)
	}
	return made
}

func makeFolder(t *testing.T, path string) {
	t.Helper()

	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
}

func TestAddingAWorkspaceLooksAtItsFolderBeforeItHoldsTheWriter(t *testing.T) {
	t.Parallel()

	w := New(storetest.Open(t), t.TempDir())
	folder := filepath.Join(t.TempDir(), "project")
	makeFolder(t, folder)

	if err := storetest.Overtake(t, w.store, func() error {
		_, err := w.addWorkspace(t.Context(), api.Owner{}, addParams{ID: newWorkspace(t), Path: abs.Path(folder)})
		return err
	}, func(*store.Tx) error { return os.Remove(folder) }); err != nil {
		t.Errorf("a folder removed once its write was in line answered %v; it was looked at while the writer was held", err)
	}
}

func TestAMissingFolderIsRefusedOnlyWhenNothingElseIsWrong(t *testing.T) {
	t.Parallel()

	w := New(storetest.Open(t), t.TempDir())
	dir := t.TempDir()
	project, gone, file := filepath.Join(dir, "project"), filepath.Join(dir, "gone"), filepath.Join(dir, "file")
	makeFolder(t, project)
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	added := newWorkspace(t)
	add := func(name, want string, id id.Workspace, path string) {
		t.Helper()

		_, err := w.addWorkspace(t.Context(), api.Owner{}, addParams{ID: id, Path: abs.Path(path)})
		got := ""
		if refused, ok := errors.AsType[*api.Error](err); ok {
			got = string(refused.Code) + ": " + refused.Message
		} else if err != nil {
			got = err.Error()
		}
		if got != want {
			t.Errorf("%s answered %q, want %q", name, got, want)
		}
	}

	add("a missing folder", "bad_request: workspaces.add: "+gone+" is no folder", newWorkspace(t), gone)
	add("a file", "bad_request: workspaces.add: "+file+" is no folder", newWorkspace(t), file)
	add("a folder", "", added, project)
	if err := os.Remove(project); err != nil {
		t.Fatal(err)
	}
	add("a resend, its folder gone", "", added, project)
	add("a used ID, for a missing folder", fmt.Sprintf("conflict: the ID %s is already used for a workspace with another path; make a new ID for each workspace", added), added, gone)
	add("a used path, its folder gone", fmt.Sprintf("conflict: %s is already workspace %s", project, added), newWorkspace(t), project)

	full := make([]workspaceRecord, workspaceLimit)
	for i := range full {
		full[i] = workspaceRecord{ID: newWorkspace(t), Path: filepath.Join(dir, strconv.Itoa(i))}
	}
	if err := w.store.Write(t.Context(), func(tx *store.Tx) error {
		return store.PutSetting(t.Context(), tx, workspacesSetting, full)
	}); err != nil {
		t.Fatal(err)
	}
	add("one too many, its folder gone", "bad_request: there are 200 workspaces already, the most the server keeps; remove one first", newWorkspace(t), gone)
}
