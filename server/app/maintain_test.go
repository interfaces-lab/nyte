package app_test

import (
	"bytes"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

func attachment(t *testing.T, h *nytetest.App, method, chat string, query url.Values, body []byte) (int, []byte) {
	t.Helper()

	query.Set("chat", chat)

	req, err := http.NewRequestWithContext(t.Context(), method, "http://nyte/api/attachments?"+query.Encode(), bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}

	client := connections.Client(h.Owner().Socket())
	defer client.CloseIdleConnections()
	answer, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	defer answer.Body.Close()

	var read bytes.Buffer

	if _, err := read.ReadFrom(answer.Body); err != nil {
		t.Fatal(err)
	}

	return answer.StatusCode, read.Bytes()
}

func upload(t *testing.T, h *nytetest.App, chat, name, content string) string {
	t.Helper()

	status, said := attachment(t, h, http.MethodPut, chat, url.Values{"id": {uuid.NewV7().String()}, "name": {name}}, []byte(content))
	if status != http.StatusOK {
		t.Fatalf("the upload of %s answered %d: %s", name, status, said)
	}

	var landed struct {
		Path string `json:"path"`
	}

	if err := json.Unmarshal(said, &landed); err != nil {
		t.Fatal(err)
	}

	return landed.Path
}

func age(t *testing.T, root string, by time.Duration) {
	t.Helper()

	then := time.Now().Add(-by)

	if err := filepath.WalkDir(root, func(path string, _ fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		return os.Chtimes(path, then, then)
	}); err != nil {
		t.Fatal(err)
	}
}

type maintainedRun struct {
	Runs []struct {
		ID      string `json:"id"`
		Status  string `json:"status"`
		Before  string `json:"before"`
		After   string `json:"after"`
		Changes *struct {
			Before string `json:"before"`
			After  string `json:"after"`
		} `json:"changes"`
	} `json:"runs"`
}

func TestMaintenanceKeepsWhatChatsNameAndRemovesWhatNothingDoes(t *testing.T) {
	t.Parallel()

	h := nytetest.New(t)

	repo := gittest.New(t)
	repo.Write("notes.txt", "one\n")
	repo.Commit("base")
	repo.Write("scratch.txt", "not committed\n")

	workspace := filepath.Join(h.Home(), "workspace")
	chat := nytetest.NewID("chat")

	h.Owner().Call("chats.create", params{"id": chat, "folder": repo.Dir}).AssertOK()
	sent := upload(t, h, chat, "sent.txt", "a file sent with a message")
	unsent := upload(t, h, chat, "unsent.txt", "a file a draft never sent")
	h.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "edit the notes", "files": []params{{"path": sent}}}).AssertOK()

	run := claim(h).Run.ID
	edit := nytetest.NewID("call")

	h.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": edit, "name": "edit", "input": params{"path": "notes.txt", "old": "one", "new": "two"}}}}).AssertOK()

	called := h.Engine().Call("tools.call", params{"run": run, "call": edit}).Decode[struct {
		Entry struct {
			Message struct {
				Edits []struct {
					Old string `json:"old"`
					New string `json:"new"`
				} `json:"edits"`
			} `json:"message"`
		} `json:"entry"`
	}]("")
	h.Engine().Call("runs.finish", params{"run": run}).AssertOK()

	read := h.Owner().Call("chats.read", params{"chat": chat}).Decode[maintainedRun]("")

	if len(read.Runs) != 1 || read.Runs[0].Before == "" || read.Runs[0].After == "" || read.Runs[0].Changes == nil || read.Runs[0].Changes.Before == "" || len(called.Entry.Message.Edits) != 1 {
		t.Fatalf("the run reads %+v with the edits %+v, want its before and after, a change card with trees and one edit", read.Runs, called.Entry.Message.Edits)
	}

	ran, edited := read.Runs[0], called.Entry.Message.Edits[0]
	named := []string{ran.Before, ran.After, ran.Changes.Before, ran.Changes.After, edited.Old, edited.New}

	collections, err := os.ReadDir(filepath.Join(workspace, "objects"))
	if err != nil || len(collections) != 1 {
		t.Fatalf("the workspace keeps the object folders %v (%v), want the one of the repository", collections, err)
	}

	objects := filepath.Join(workspace, "objects", collections[0].Name())
	snapshots := repo.With("GIT_OBJECT_DIRECTORY=" + objects)
	loose := func(content string) string {
		path := filepath.Join(t.TempDir(), "loose.txt")

		if writeErr := os.WriteFile(path, []byte(content), 0o600); writeErr != nil {
			t.Fatal(writeErr)
		}

		return strings.TrimSpace(string(snapshots.Git("hash-object", "-w", path)))
	}

	stray := loose("an object a snapshot wrote and nothing names\n")

	if writeErr := os.WriteFile(filepath.Join(workspace, "indexes", "0123456789abcdef"), []byte("an index of a removed worktree"), 0o600); writeErr != nil {
		t.Fatal(writeErr)
	}

	age(t, workspace, 2*time.Hour)
	age(t, filepath.Join(h.Home(), "attachments"), 8*24*time.Hour)

	fresh := loose("an object a snapshot in progress just wrote\n")

	done, err := h.Server().Maintain(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(objects, stray[:2], stray[2:])); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the stray object %s that nothing names is still there after maintenance (%v)", stray, err)
	}

	if _, err := os.Stat(filepath.Join(objects, fresh[:2], fresh[2:])); err != nil {
		t.Errorf("the object %s written a moment ago is gone (%v), want it kept: a snapshot in progress may be about to name it", fresh, err)
	}

	if done.Objects == 0 || done.Indexes != 1 || done.Uploads != 1 || done.Bytes == 0 {
		t.Errorf("maintenance answered %+v, want objects, the stray index and the unsent upload removed, and the bytes they held", done)
	}

	if out, err := repo.With("GIT_ALTERNATE_OBJECT_DIRECTORIES=" + objects).Try(append([]string{"rev-list", "--objects", "--no-walk"}, named...)...); err != nil {
		t.Errorf("git can't read every object the run, its change card and its edit name after maintenance: %v\n%s", err, out)
	}

	patches := h.Owner().Call("git.patches", params{"folder": repo.Dir, "old": ran.Changes.Before, "new": ran.Changes.After, "paths": []string{"notes.txt"}}).Decode[struct {
		Patches []struct {
			Patch string `json:"patch"`
		} `json:"patches"`
	}]("")

	if len(patches.Patches) != 1 || !strings.Contains(patches.Patches[0].Patch, "-one\n+two\n") {
		t.Errorf("the change card's patch reads %+v after maintenance, want notes.txt going from one to two", patches.Patches)
	}

	if _, err := os.Stat(filepath.Join(workspace, "indexes", "0123456789abcdef")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the index of a repository nobody follows is still there (%v)", err)
	}

	if _, err := os.Stat(filepath.Dir(unsent)); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the upload no message carries is still there (%v)", err)
	}

	if status, said := attachment(t, h, http.MethodGet, chat, url.Values{"path": {sent}}, nil); status != http.StatusOK || string(said) != "a file sent with a message" {
		t.Errorf("the file sent with the message answers %d %q after maintenance, want it whole", status, said)
	}

	if info, err := os.Stat(filepath.Join(h.Home(), "nyte.db-wal")); err == nil && info.Size() != 0 {
		t.Errorf("the write-ahead log holds %d bytes after maintenance, want it given back", info.Size())
	}
}
