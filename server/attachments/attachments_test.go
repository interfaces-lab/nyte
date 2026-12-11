package attachments_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/store"
)

type params = map[string]any

type part struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

type claimed struct {
	Run struct {
		ID string `json:"id"`
	} `json:"run"`
	History []struct {
		ID      string `json:"id"`
		Message struct {
			Role  string `json:"role"`
			Parts []part `json:"parts"`
		} `json:"message"`
	} `json:"history"`
}

type chatRead struct {
	Chat struct {
		Title string `json:"title"`
	} `json:"chat"`
	Turns []struct {
		ID string `json:"id"`
	} `json:"turns"`
	Inbox []struct {
		ID    string       `json:"id"`
		Text  string       `json:"text"`
		Files []store.File `json:"files"`
	} `json:"inbox"`
}

var png = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01")

type rig struct {
	owner, engine, otherEngine *client.Client
	http                       *http.Client
	server                     *app.App
	attachments                string
}

func start(t *testing.T) rig {
	t.Helper()
	sockets, err := os.MkdirTemp("/tmp", "na-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	attachments := filepath.Join(t.TempDir(), "attachments")
	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Attachments: attachments, Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner, Routes: server.Routes},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()
	t.Cleanup(func() {
		stopServing()
		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	dial := func(socket string) *client.Client {
		for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
			if c, err := client.Dial(t.Context(), socket); err == nil {
				t.Cleanup(func() { _ = c.Close() })
				return c
			} else if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}
		}
	}

	local := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", ownerSocket)
	}}}
	return rig{owner: dial(ownerSocket), engine: dial(engineSocket), otherEngine: dial(engineSocket), http: local, server: server, attachments: attachments}
}

func (r rig) call(t *testing.T, method string, input params) {
	t.Helper()
	if err := r.owner.Call(t.Context(), method, input, nil); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

func refused(t *testing.T, caller *client.Client, method string, input params) *api.Error {
	t.Helper()
	err := caller.Call(t.Context(), method, input, nil)
	refusal, ok := errors.AsType[*api.Error](err)
	if !ok {
		t.Fatalf("%s %v answered %v, want a refusal", method, input, err)
	}
	return refusal
}

func (r rig) chat(t *testing.T, folder string) string {
	t.Helper()
	made := "chat_" + uuid.NewV7().String()
	create := params{"id": made}
	if folder != "" {
		create["folder"] = folder
	}
	r.call(t, "chats.create", create)
	return made
}

func (r rig) read(t *testing.T, chat string) chatRead {
	t.Helper()
	var read chatRead
	if err := r.owner.Call(t.Context(), "chats.read", params{"chat": chat}, &read); err != nil {
		t.Fatal(err)
	}
	return read
}

func (r rig) claim(t *testing.T, work func(claimed)) {
	t.Helper()
	worked := false
	err := r.engine.Stream(t.Context(), "runs.claim", params{}, func(event jsontext.Value) error {
		var held claimed
		if err := json.Unmarshal(event, &held); err != nil {
			return err
		}
		worked = true
		work(held)
		return r.engine.Call(t.Context(), "runs.finish", params{"run": held.Run.ID}, nil)
	}, nil)
	if err != nil {
		t.Fatalf("claiming the run: %v", err)
	}
	if !worked {
		t.Fatal("no run was queued to claim")
	}
}

func (r rig) request(t *testing.T, method string, query url.Values, body io.Reader, header http.Header) (int, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, "http://nyte/api/attachments?"+query.Encode(), body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header = header
	res, err := r.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()

	got, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, got
}

func (r rig) upload(t *testing.T, chat, upload, name string, content []byte) store.File {
	t.Helper()
	status, answer := r.request(t, http.MethodPut, url.Values{"chat": {chat}, "id": {upload}, "name": {name}}, bytes.NewReader(content), nil)
	if status != http.StatusOK {
		t.Fatalf("uploading %s answered %d %s", name, status, answer)
	}
	var landed store.File
	if err := json.Unmarshal(answer, &landed); err != nil {
		t.Fatalf("the upload answered %s: %v", answer, err)
	}
	return landed
}

func newEntry() string { return "entry_" + uuid.NewV7().String() }

func write(t *testing.T, path string, content []byte) {
	t.Helper()
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestAMessageLandsAsItsTextThenItsFiles(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder, elsewhere := t.TempDir(), t.TempDir()
	write(t, filepath.Join(folder, "notes.json"), []byte(`{"a": 1}`))
	write(t, filepath.Join(elsewhere, "shot.png"), png)

	chat := r.chat(t, folder)
	r.call(t, "chats.send", params{"chat": chat, "id": newEntry(), "text": "look", "files": []params{{"path": "notes.json"}, {"path": filepath.Join(elsewhere, "shot.png")}}})

	want := []part{
		{Type: "text", Text: "look"},
		{Type: "file", Path: filepath.Join(folder, "notes.json"), Name: "notes.json", Mime: "application/json", Size: 8},
		{Type: "file", Path: filepath.Join(elsewhere, "shot.png"), Name: "shot.png", Mime: "image/png", Size: int64(len(png))},
	}
	r.claim(t, func(held claimed) {
		if got := held.History[len(held.History)-1].Message.Parts; !slices.Equal(got, want) {
			t.Errorf("the message landed as\n%+v\nwant\n%+v", got, want)
		}
	})

	alone := r.chat(t, "")
	r.call(t, "chats.send", params{"chat": alone, "id": newEntry(), "files": []params{{"path": filepath.Join(elsewhere, "shot.png")}}})
	r.claim(t, func(held claimed) {
		if got := held.History[len(held.History)-1].Message.Parts; !slices.Equal(got, want[2:]) {
			t.Errorf("a message of files alone landed as %+v, want %+v", got, want[2:])
		}
	})
	if title := r.read(t, alone).Chat.Title; title != "shot.png" {
		t.Errorf("the chat is titled %q, want shot.png", title)
	}
}

func TestAMessageWaitingInTheInboxLandsWithItsFiles(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder := t.TempDir()
	shot := filepath.Join(folder, "shot.png")
	write(t, shot, png)

	chat := r.chat(t, folder)
	r.call(t, "chats.send", params{"chat": chat, "id": newEntry(), "text": "first"})

	waiting := newEntry()
	sent := store.File{Path: shot, Name: "shot.png", Mime: "image/png", Size: int64(len(png))}
	r.claim(t, func(claimed) {
		r.call(t, "chats.send", params{"chat": chat, "id": waiting, "text": "and this", "files": []params{{"path": "shot.png"}}, "delivery": "queue"})
		inbox := r.read(t, chat).Inbox
		if len(inbox) != 1 || inbox[0].ID != waiting || !slices.Equal(inbox[0].Files, []store.File{sent}) {
			t.Errorf("the inbox holds %+v, want the message with %+v", inbox, sent)
		}
	})
	r.claim(t, func(held claimed) {
		landed := held.History[len(held.History)-1]
		want := []part{{Type: "text", Text: "and this"}, {Type: "file", Path: sent.Path, Name: sent.Name, Mime: sent.Mime, Size: sent.Size}}
		if landed.ID != waiting || !slices.Equal(landed.Message.Parts, want) {
			t.Errorf("the waiting message landed as %s %+v, want %s %+v", landed.ID, landed.Message.Parts, waiting, want)
		}
	})
}

func TestAnEditLandsWithItsFiles(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder := t.TempDir()
	write(t, filepath.Join(folder, "shot.png"), png)

	chat, first := r.chat(t, folder), newEntry()
	r.call(t, "chats.send", params{"chat": chat, "id": first, "text": "first"})
	r.claim(t, func(claimed) {})

	if refusal := refused(t, r.owner, "chats.edit", params{"chat": chat, "id": newEntry(), "entry": first, "files": []params{{"path": "gone.png"}}}); !strings.Contains(refusal.Message, filepath.Join(folder, "gone.png")) {
		t.Errorf("an edit naming a missing file was refused with %q, which doesn't name it", refusal.Message)
	}

	r.call(t, "chats.edit", params{"chat": chat, "id": newEntry(), "entry": first, "files": []params{{"path": "shot.png"}}})
	want := []part{{Type: "file", Path: filepath.Join(folder, "shot.png"), Name: "shot.png", Mime: "image/png", Size: int64(len(png))}}
	r.claim(t, func(held claimed) {
		if got := held.History[len(held.History)-1].Message.Parts; !slices.Equal(got, want) {
			t.Errorf("the edit landed as %+v, want %+v", got, want)
		}
	})
}

func TestASendNamingAFileThatCantBeReadIsRefusedNamingIt(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder := t.TempDir()
	chat, unfiled := r.chat(t, folder), r.chat(t, "")

	for _, tc := range []struct{ chat, path, names string }{
		{chat, "gone.txt", filepath.Join(folder, "gone.txt")},
		{chat, folder, folder},
		{unfiled, "notes.txt", "notes.txt"},
	} {
		refusal := refused(t, r.owner, "chats.send", params{"chat": tc.chat, "id": newEntry(), "text": "see", "files": []params{{"path": tc.path}}})
		if !strings.Contains(refusal.Message, tc.names) {
			t.Errorf("sending %q was refused with %q, which doesn't name %s", tc.path, refusal.Message, tc.names)
		}
		if read := r.read(t, tc.chat); len(read.Turns) != 0 || len(read.Inbox) != 0 {
			t.Errorf("after the refusal the chat holds %+v", read)
		}
	}
}

func TestResendingAMessageWithFilesAnswersAsTheFirstDid(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder := t.TempDir()
	notes, other := filepath.Join(folder, "notes.json"), filepath.Join(folder, "other.json")
	write(t, notes, []byte("{}"))
	write(t, other, []byte("{}"))

	chat := r.chat(t, folder)
	message := params{"chat": chat, "id": newEntry(), "text": "see", "files": []params{{"path": "notes.json"}}}
	r.call(t, "chats.send", message)
	if err := os.Remove(notes); err != nil {
		t.Fatal(err)
	}
	r.call(t, "chats.send", message)
	if turns := r.read(t, chat).Turns; len(turns) != 1 {
		t.Fatalf("after the resend the chat has %d messages, want 1", len(turns))
	}

	message["files"] = []params{{"path": other}}
	if refusal := refused(t, r.owner, "chats.send", message); refusal.Code != api.CodeConflict {
		t.Errorf("the ID resent with another file was refused as %s, want conflict", refusal.Code)
	}
}

func TestAnUploadLandsWholeUnderItsID(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat, upload := r.chat(t, ""), uuid.NewV7().String()

	landed := r.upload(t, chat, upload, "shot.png", png)
	want := store.File{Path: filepath.Join(r.attachments, chat, upload, "shot.png"), Name: "shot.png", Mime: "image/png", Size: int64(len(png))}
	if landed != want {
		t.Fatalf("the upload answered %+v, want %+v", landed, want)
	}
	if info, err := os.Stat(want.Path); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the upload is on disk as %v (%v), want mode 0600", info, err)
	}
	if again := r.upload(t, chat, upload, "shot.png", []byte("something else")); again != want {
		t.Errorf("the same upload again answered %+v, want %+v as the first did", again, want)
	}
	if onDisk, err := os.ReadFile(want.Path); err != nil || !bytes.Equal(onDisk, png) {
		t.Errorf("after the upload was sent again the file holds %q (%v), want the first upload", onDisk, err)
	}
	if status, answer := r.request(t, http.MethodPut, url.Values{"chat": {chat}, "id": {upload}, "name": {"other.png"}}, bytes.NewReader(png), nil); status != http.StatusConflict {
		t.Errorf("the ID used again for another name answered %d %s, want 409", status, answer)
	}
	r.call(t, "chats.send", params{"chat": chat, "id": newEntry(), "files": []params{{"path": landed.Path}}})
}

func TestAnUploadOverTheCapIsRefusedAndLeavesNothing(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat, upload := r.chat(t, ""), uuid.NewV7().String()

	over := struct{ io.Reader }{io.LimitReader(zeros{}, 100<<20+1)}
	if status, answer := r.request(t, http.MethodPut, url.Values{"chat": {chat}, "id": {upload}, "name": {"big.bin"}}, over, nil); status != http.StatusRequestEntityTooLarge || !strings.Contains(string(answer), "100 MB") {
		t.Errorf("an upload over the cap answered %d %s, want 413 naming the cap", status, answer)
	}
	if _, err := os.Stat(filepath.Join(r.attachments, chat)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the refused upload left its chat's folder: %v", err)
	}
	if partial, err := os.ReadDir(filepath.Join(r.attachments, ".partial")); err != nil || len(partial) != 0 {
		t.Errorf("the refused upload left %v in .partial (%v)", partial, err)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

func TestGetServesOnlyFilesSentToTheChat(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat, another := r.chat(t, ""), r.chat(t, "")
	landed := r.upload(t, chat, uuid.NewV7().String(), "shot.png", png)

	get := func(chat, path string, header http.Header) (int, []byte) {
		t.Helper()
		return r.request(t, http.MethodGet, url.Values{"chat": {chat}, "path": {path}}, nil, header)
	}
	if status, answer := get(chat, landed.Path, nil); status != http.StatusNotFound {
		t.Errorf("a file uploaded but not sent answered %d %s, want 404", status, answer)
	}

	r.call(t, "chats.send", params{"chat": chat, "id": newEntry(), "text": "see", "files": []params{{"path": landed.Path}}})
	if status, answer := get(chat, landed.Path, http.Header{"Range": {"bytes=1-3"}}); status != http.StatusPartialContent || string(answer) != "PNG" {
		t.Errorf("a range of a sent file answered %d %q, want 206 PNG", status, answer)
	}
	for _, tc := range []struct{ chat, path string }{{another, landed.Path}, {chat, "/etc/hosts"}} {
		if status, answer := get(tc.chat, tc.path, nil); status != http.StatusNotFound {
			t.Errorf("GET %s in chat %s answered %d %s, want 404", tc.path, tc.chat, status, answer)
		}
	}
}

func TestTheEngineReadsAnAttachmentOnlyWithTheClaim(t *testing.T) {
	t.Parallel()
	r := start(t)
	folder := t.TempDir()
	shot, big, unsent := filepath.Join(folder, "shot.png"), filepath.Join(folder, "big.bin"), filepath.Join(folder, "unsent.png")
	write(t, shot, png)
	write(t, unsent, png)
	write(t, big, nil)
	if err := os.Truncate(big, 20<<20+1); err != nil {
		t.Fatal(err)
	}

	chat := r.chat(t, folder)
	r.call(t, "chats.send", params{"chat": chat, "id": newEntry(), "files": []params{{"path": "shot.png"}, {"path": "big.bin"}}})
	r.claim(t, func(held claimed) {
		var read struct {
			Base64 string `json:"base64"`
			Mime   string `json:"mime"`
		}
		if err := r.engine.Call(t.Context(), "runs.attachment", params{"run": held.Run.ID, "path": shot}, &read); err != nil {
			t.Fatalf("the claim's connection couldn't read the attachment: %v", err)
		}
		if read.Mime != "image/png" || read.Base64 != base64.StdEncoding.EncodeToString(png) {
			t.Errorf("runs.attachment answered %+v, want the image as base64 and image/png", read)
		}
		if refusal := refused(t, r.otherEngine, "runs.attachment", params{"run": held.Run.ID, "path": shot}); refusal.Code != api.CodeDenied {
			t.Errorf("another connection was refused as %s, want denied", refusal.Code)
		}
		if refusal := refused(t, r.engine, "runs.attachment", params{"run": held.Run.ID, "path": unsent}); refusal.Code != api.CodeNotFound {
			t.Errorf("a file not sent to the chat was refused as %s, want not_found", refusal.Code)
		}
		if refusal := refused(t, r.engine, "runs.attachment", params{"run": held.Run.ID, "path": big}); !strings.Contains(refusal.Message, "20 MB") {
			t.Errorf("a file over the limit was refused with %q, which doesn't say the limit", refusal.Message)
		}
	})
}

func TestAnUploadRefusesInvalidNamesWithoutLeavingFiles(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat := r.chat(t, "")

	for _, name := range []string{"", ".", "..", "a/b", "/", "bad\x00name"} {
		if status, answer := r.request(t, http.MethodPut, url.Values{"chat": {chat}, "id": {uuid.NewV7().String()}, "name": {name}}, strings.NewReader("x"), nil); status != http.StatusBadRequest {
			t.Errorf("PUT name=%q answered %d %s, want 400", name, status, answer)
		}
	}
	if _, err := os.Stat(filepath.Join(r.attachments, chat)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("refused uploads left chat folder behind: %v", err)
	}
}

func TestPruneIgnoresStrayFilesInChatFolder(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat := r.chat(t, "")
	unsent := r.upload(t, chat, uuid.NewV7().String(), "unsent.txt", []byte("old"))
	stray := filepath.Join(r.attachments, chat, ".DS_Store")
	write(t, stray, []byte("finder"))

	then := time.Now().Add(-8 * 24 * time.Hour)
	for _, p := range []string{unsent.Path, filepath.Dir(unsent.Path), stray} {
		if err := os.Chtimes(p, then, then); err != nil {
			t.Fatal(err)
		}
	}
	done, err := r.server.Maintain(t.Context())
	if err != nil {
		t.Fatalf("Maintain failed with stray file in chat folder: %v", err)
	}
	if done.Uploads != 1 {
		t.Errorf("Maintain pruned %d uploads, want 1", done.Uploads)
	}
	if _, err := os.Stat(filepath.Dir(unsent.Path)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("unsent upload still exists after Maintain: %v", err)
	}
}

func TestPruneDoesNotCountEmptyUploadDirs(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat := r.chat(t, "")
	oldEmpty := filepath.Join(r.attachments, chat, uuid.NewV7().String())
	freshEmpty := filepath.Join(r.attachments, chat, uuid.NewV7().String())
	for _, dir := range []string{oldEmpty, freshEmpty} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	then := time.Now().Add(-8 * 24 * time.Hour)
	if err := os.Chtimes(oldEmpty, then, then); err != nil {
		t.Fatal(err)
	}

	done, err := r.server.Maintain(t.Context())
	if err != nil {
		t.Fatalf("Maintain failed: %v", err)
	}
	if done.Uploads != 0 {
		t.Errorf("Maintain counted %d pruned uploads for empty dirs, want 0", done.Uploads)
	}
	if _, err := os.Stat(oldEmpty); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("old empty dir still exists after Maintain: %v", err)
	}
	if _, err := os.Stat(freshEmpty); err != nil {
		t.Errorf("fresh empty dir was removed before cutoff: %v", err)
	}
}
