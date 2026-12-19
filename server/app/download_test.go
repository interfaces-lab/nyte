package app_test

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestUserFilesDownloadOutsideTheAppOrigin(t *testing.T) {
	t.Parallel()
	a := nytetest.New(t)
	folder := t.TempDir()
	const name = "note.html"
	path := filepath.Join(folder, name)
	if err := os.WriteFile(path, []byte("<p>Notes</p>"), 0o600); err != nil {
		t.Fatal(err)
	}
	chat := nytetest.NewID("chat")
	a.Owner().Call("chats.create", nytetest.Params{"id": chat, "folder": folder}).AssertOK()
	a.Owner().Call("chats.send", nytetest.Params{"chat": chat, "id": nytetest.NewID("entry"), "text": "notes", "files": []nytetest.Params{{"path": path}}}).AssertOK()
	client := connections.Client(a.Owner().Socket())
	defer client.CloseIdleConnections()
	for route, query := range map[string]url.Values{
		"files":       {"folder": {folder}, "path": {name}},
		"attachments": {"chat": {chat}, "path": {path}},
	} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/"+route+"?"+query.Encode(), http.NoBody)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Range", "bytes=3-7")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil || resp.StatusCode != http.StatusPartialContent || string(body) != "Notes" {
			t.Fatalf("%s range answered %d %q (%v)", route, resp.StatusCode, body, err)
		}
		if resp.Header.Get("Content-Disposition") != "attachment" || resp.Header.Get("Content-Security-Policy") != "sandbox" || resp.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s served a document without download protection: %v", route, resp.Header)
		}
	}
}
