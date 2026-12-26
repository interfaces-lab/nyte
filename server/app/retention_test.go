package app_test

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func editRun(t *testing.T, h *nytetest.App, chat, from, to string) string {
	t.Helper()

	h.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "change the notes to " + to}).AssertOK()

	run := claim(h).Run.ID
	call := nytetest.NewID("call")
	h.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": call, "name": "edit", "input": params{"path": "notes.txt", "old": from, "new": to}}}}).AssertOK()
	h.Engine().Call("tools.call", params{"run": run, "call": call}).AssertOK()
	h.Engine().Call("runs.finish", params{"run": run}).AssertOK()

	return run
}

func TestMaintenancePrunesSnapshotsOlderThanTheRetentionAndKeepsTheChangeCard(t *testing.T) {
	t.Parallel()

	h := nytetest.New(t)

	repo := gittest.New(t)
	repo.Write("notes.txt", "base\n")
	repo.Commit("base")
	repo.Write("notes.txt", "one\n")

	chat := nytetest.NewID("chat")
	h.Owner().Call("chats.create", params{"id": chat, "folder": repo.Dir}).AssertOK()

	old := editRun(t, h, chat, "one", "two")
	editRun(t, h, chat, "two", "three")

	db, err := sql.Open("sqlite", "file:"+filepath.Join(h.Home(), "nyte.db")+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	then := time.Now().AddDate(0, 0, -40).UTC().Format(time.RFC3339Nano)
	if _, err = db.ExecContext(t.Context(), "UPDATE runs SET ended_at = ?1 WHERE id = ?2", then, old); err != nil {
		t.Fatal(err)
	}
	if _, err = db.ExecContext(t.Context(), "UPDATE entries SET at = ?1 WHERE run = ?2", then, old); err != nil {
		t.Fatal(err)
	}

	workspace := filepath.Join(h.Home(), "workspace")
	collections, err := os.ReadDir(filepath.Join(workspace, "objects"))
	if err != nil || len(collections) != 1 {
		t.Fatalf("the workspace keeps the object folders %v (%v), want the one of the repository", collections, err)
	}

	snapshots := repo.With("GIT_OBJECT_DIRECTORY=" + filepath.Join(workspace, "objects", collections[0].Name()))
	blob := func(content string) string {
		path := filepath.Join(t.TempDir(), "blob.txt")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(string(repo.Git("hash-object", path)))
	}
	kept := func(content string) bool {
		_, err := snapshots.Try("cat-file", "-e", blob(content))
		return err == nil
	}

	if !kept("one\n") || !kept("three\n") {
		t.Fatal("the runs' snapshots don't hold the notes before the first run and after the second")
	}

	maintain := func() {
		t.Helper()
		age(t, workspace, 2*time.Hour)
		if _, err := h.Server().Maintain(t.Context()); err != nil {
			t.Fatal(err)
		}
	}

	h.Owner().Call("settings.set", params{"id": "storage.snapshot_days", "value": 60}).AssertOK()
	maintain()

	if !kept("one\n") {
		t.Error("maintenance removed the snapshot of a run 40 days old while the owner keeps them for 60")
	}

	h.Owner().Call("settings.set", params{"id": "storage.snapshot_days", "value": 30}).AssertOK()
	maintain()

	if kept("one\n") {
		t.Error("the snapshot of the notes before a run 40 days old is still there with snapshots kept for 30 days")
	}
	if !kept("two\n") || !kept("three\n") {
		t.Error("maintenance removed the snapshots of the run that ended today")
	}

	card := h.Owner().Call("chats.read", params{"chat": chat}).Decode[struct {
		Runs []struct {
			ID      string `json:"id"`
			Changes *struct {
				Files []struct {
					Path    string `json:"path"`
					Added   int    `json:"added"`
					Removed int    `json:"removed"`
				} `json:"files"`
			} `json:"changes"`
		} `json:"runs"`
	}]("")

	for _, run := range card.Runs {
		if run.ID != old {
			continue
		}
		if run.Changes == nil || len(run.Changes.Files) != 1 || run.Changes.Files[0].Added != 1 || run.Changes.Files[0].Removed != 1 {
			t.Errorf("the run 40 days old reads the change card %+v after its snapshots were pruned, want notes.txt with a line added and removed", run.Changes)
		}
		return
	}
	t.Errorf("maintenance removed run %s, 40 days old: the chat's runs are %+v", old, card.Runs)
}
