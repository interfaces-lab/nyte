package attachments_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json/v2"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	imagepng "image/png"
	"io"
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
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type params = nytetest.Params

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

type uploads struct {
	*nytetest.App
	engine      *enginetest.Engine
	http        *http.Client
	attachments string
}

func start(t *testing.T) uploads {
	t.Helper()
	a := nytetest.New(t)
	local := connections.Client(a.Owner().Socket())
	t.Cleanup(local.CloseIdleConnections)
	return uploads{App: a, engine: enginetest.New(a), http: local, attachments: filepath.Join(a.Home(), "attachments")}
}

func refused(t *testing.T, caller *nytetest.Client, method string, input params) *api.Error {
	t.Helper()
	err := caller.Call(method, input).Err()
	if err == nil {
		t.Fatalf("%s %v succeeded, want a refusal", method, input)
	}
	return err
}

func (r uploads) chat(t *testing.T, folder string) string {
	t.Helper()
	made := nytetest.NewID("chat")
	create := params{"id": made}
	if folder != "" {
		create["folder"] = folder
	}
	r.Owner().Call("chats.create", create).AssertOK()
	return made
}

func (r uploads) read(t *testing.T, chat string) chatRead {
	t.Helper()
	return r.Owner().Call("chats.read", params{"chat": chat}).Decode[chatRead]("")
}

func (r uploads) claim(t *testing.T, work func(claimed)) {
	t.Helper()
	run := r.engine.Claim()
	work(run.Decode[claimed](""))
	run.Finish()
}

func (r uploads) request(t *testing.T, method string, query url.Values, body io.Reader, header http.Header) (int, []byte) {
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

func (r uploads) upload(t *testing.T, chat, upload, name string, content []byte) store.File {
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
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "look", "files": []params{{"path": "notes.json"}, {"path": filepath.Join(elsewhere, "shot.png")}}}).AssertOK()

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
	r.Owner().Call("chats.send", params{"chat": alone, "id": nytetest.NewID("entry"), "files": []params{{"path": filepath.Join(elsewhere, "shot.png")}}}).AssertOK()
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
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "first"}).AssertOK()

	waiting := nytetest.NewID("entry")
	sent := store.File{Path: shot, Name: "shot.png", Mime: "image/png", Size: int64(len(png))}
	r.claim(t, func(claimed) {
		r.Owner().Call("chats.send", params{"chat": chat, "id": waiting, "text": "and this", "files": []params{{"path": "shot.png"}}, "delivery": "queue"}).AssertOK()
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

	chat, first := r.chat(t, folder), nytetest.NewID("entry")
	r.Owner().Call("chats.send", params{"chat": chat, "id": first, "text": "first"}).AssertOK()
	r.claim(t, func(claimed) {})

	if refusal := refused(t, r.Owner(), "chats.edit", params{"chat": chat, "id": nytetest.NewID("entry"), "entry": first, "files": []params{{"path": "gone.png"}}}); !strings.Contains(refusal.Message, filepath.Join(folder, "gone.png")) {
		t.Errorf("an edit naming a missing file was refused with %q, which doesn't name it", refusal.Message)
	}

	r.Owner().Call("chats.edit", params{"chat": chat, "id": nytetest.NewID("entry"), "entry": first, "files": []params{{"path": "shot.png"}}}).AssertOK()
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
		refusal := refused(t, r.Owner(), "chats.send", params{"chat": tc.chat, "id": nytetest.NewID("entry"), "text": "see", "files": []params{{"path": tc.path}}})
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
	message := params{"chat": chat, "id": nytetest.NewID("entry"), "text": "see", "files": []params{{"path": "notes.json"}}}
	r.Owner().Call("chats.send", message).AssertOK()
	if err := os.Remove(notes); err != nil {
		t.Fatal(err)
	}
	r.Owner().Call("chats.send", message).AssertOK()
	if turns := r.read(t, chat).Turns; len(turns) != 1 {
		t.Fatalf("after the resend the chat has %d messages, want 1", len(turns))
	}

	message["files"] = []params{{"path": other}}
	if refusal := refused(t, r.Owner(), "chats.send", message); refusal.Code != api.CodeConflict {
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
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "files": []params{{"path": landed.Path}}}).AssertOK()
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

	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "see", "files": []params{{"path": landed.Path}}}).AssertOK()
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
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "files": []params{{"path": "shot.png"}, {"path": "big.bin"}}}).AssertOK()
	r.claim(t, func(held claimed) {
		r.engine.Call("runs.attachment", params{"run": held.Run.ID, "path": shot}).JSON().Equals("mime", "image/png").Equals("base64", base64.StdEncoding.EncodeToString(png))
		r.Engine().Call("runs.attachment", params{"run": held.Run.ID, "path": shot}).AssertCode(api.CodeDenied)
		r.engine.Call("runs.attachment", params{"run": held.Run.ID, "path": unsent}).AssertCode(api.CodeNotFound)
		if refusal := refused(t, r.engine.Client, "runs.attachment", params{"run": held.Run.ID, "path": big}); !strings.Contains(refusal.Message, "20 MB") {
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
	done, err := r.Server().Maintain(t.Context())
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

	done, err := r.Server().Maintain(t.Context())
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

func TestAMovedHomeKeepsAndServesItsAttachments(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat := r.chat(t, "")
	sent := r.upload(t, chat, uuid.NewV7().String(), "shot.png", png)
	unsent := r.upload(t, chat, uuid.NewV7().String(), "unsent.png", png)
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "see", "files": []params{{"path": sent.Path}}}).AssertOK()
	run := r.engine.Claim()
	run.Append(enginetest.ToolCall("c1", "read", params{"path": "log.txt"})).AssertOK()
	run.Respond("c1", strings.Repeat("x", 70<<10))
	run.Finish()
	outputs, globErr := filepath.Glob(filepath.Join(r.attachments, chat, "*", "output.txt"))
	if globErr != nil || len(outputs) != 1 {
		t.Fatalf("the clipped result left %v %v, want one output.txt", outputs, globErr)
	}
	output := outputs[0]

	r.Move()
	moved := filepath.Join(r.Home(), "attachments")
	if _, err := os.Stat(sent.Path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the upload is still at %s after the home moved: %v", sent.Path, err)
	}

	if status, answer := r.request(t, http.MethodGet, url.Values{"chat": {chat}, "path": {sent.Path}}, nil, nil); status != http.StatusOK || !bytes.Equal(answer, png) {
		t.Errorf("GET of an upload saved under the old home answered %d %q, want 200 and its bytes", status, answer)
	}
	engine := enginetest.New(r.App)
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "again"}).AssertOK()
	again := engine.Claim()
	engine.Call("runs.attachment", params{"run": again.ID, "path": sent.Path}).JSON().Equals("mime", "image/png").Equals("base64", base64.StdEncoding.EncodeToString(png))
	engine.Call("runs.attachment", params{"run": again.ID, "path": output}).JSON().Equals("mime", "text/plain")
	again.Finish()

	then := time.Now().Add(-8 * 24 * time.Hour)
	if aged := filepath.WalkDir(moved, func(path string, _ os.DirEntry, err error) error {
		return errors.Join(err, os.Chtimes(path, then, then))
	}); aged != nil {
		t.Fatal(aged)
	}
	done, err := r.Server().Maintain(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if done.Uploads != 1 {
		t.Errorf("Maintain pruned %d uploads, want only the one never sent", done.Uploads)
	}
	for _, old := range []string{sent.Path, output} {
		inside, err := filepath.Rel(r.attachments, old)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(moved, inside)); err != nil {
			t.Errorf("Maintain removed %s, which a message carries: %v", inside, err)
		}
	}
	if _, err := os.Stat(filepath.Join(moved, chat, filepath.Base(filepath.Dir(unsent.Path)))); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the upload never sent survived Maintain: %v", err)
	}
}

func TestAnUploadedImageIsScaledToWhatAModelTakes(t *testing.T) {
	t.Parallel()
	r := start(t)
	chat := r.chat(t, "")

	// A photo held sideways: its pixels are 2400x1200 with the top of the
	// scene, red, in the left half, and EXIF orientation 6 says to turn it.
	sideways := image.NewRGBA(image.Rect(0, 0, 2400, 1200))
	for y := range 1200 {
		for x := range 2400 {
			shade := color.RGBA{B: 255, A: 255}
			if x < 1200 {
				shade = color.RGBA{R: 255, A: 255}
			}
			sideways.SetRGBA(x, y, shade)
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, sideways, nil); err != nil {
		t.Fatal(err)
	}
	exif := "\xff\xe1\x00\x22Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00"
	photo := slices.Concat(encoded.Bytes()[:2], []byte(exif), encoded.Bytes()[2:])

	small := image.NewRGBA(image.Rect(0, 0, 4, 4))
	var icon bytes.Buffer
	if err := imagepng.Encode(&icon, small); err != nil {
		t.Fatal(err)
	}

	for _, sent := range []struct {
		name          string
		content       []byte
		width, height int
	}{
		{"photo.jpg", photo, 1000, 2000},
		{"icon.png", icon.Bytes(), 4, 4},
	} {
		landed := r.upload(t, chat, uuid.NewV7().String(), sent.name, sent.content)
		kept, err := os.ReadFile(landed.Path)
		if err != nil {
			t.Fatal(err)
		}
		if landed.Size != int64(len(kept)) {
			t.Errorf("%s landed as %d bytes, want the %d kept", sent.name, landed.Size, len(kept))
		}
		if unscaled := sent.width == 4; unscaled != bytes.Equal(kept, sent.content) {
			t.Errorf("%s was kept as sent: %t, want %t", sent.name, !unscaled, unscaled)
		}
		shown, _, err := image.Decode(bytes.NewReader(kept))
		if err != nil {
			t.Fatalf("%s is kept as a file that isn't an image: %v", sent.name, err)
		}
		if size := shown.Bounds().Size(); size != image.Pt(sent.width, sent.height) {
			t.Errorf("%s is kept at %v, want %dx%d", sent.name, size, sent.width, sent.height)
		}
		if sent.name == "photo.jpg" {
			if red, _, blue, _ := shown.At(500, 200).RGBA(); red < 0xC000 || blue > 0x4000 {
				t.Errorf("the top of the photo is %v, want the red its orientation puts there", shown.At(500, 200))
			}
		}
	}
}
