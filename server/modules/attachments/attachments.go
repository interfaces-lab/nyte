package attachments

import (
	"bytes"
	"cmp"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const UploadLimit = 100 << 20

var statuses = map[api.Code]int{
	api.CodeBadRequest: http.StatusBadRequest,
	api.CodeDenied:     http.StatusForbidden,
	api.CodeNotFound:   http.StatusNotFound,
	api.CodeConflict:   http.StatusConflict,
}

type Attachments struct {
	dir   string
	chats *chats.Chats

	committing sync.Mutex
	uploads    Uploads
}

// Uploads stages files in one directory. Each directory has its own Uploads.
type Uploads struct {
	clearing sync.Mutex
	cleared  bool
}

func New(dir string, conversations *chats.Chats) *Attachments {
	return &Attachments{dir: dir, chats: conversations}
}

func (a *Attachments) Put(rw http.ResponseWriter, r *http.Request) {
	chat, err := parseChat(r)
	if err != nil {
		Refuse(rw, err)
		return
	}
	query := r.URL.Query()
	upload, name := query.Get("id"), query.Get("name")
	if parsed, parseErr := uuid.Parse(upload); parseErr != nil || parsed.String() != upload {
		Refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the upload ID %q isn't a lowercase UUID; make a new one for each file", upload)})
		return
	}
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\x00") {
		Refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the name %q isn't a file name; give the file's name without a folder", name)})
		return
	}
	tmp, size, err := a.uploads.Receive(rw, r, a.dir, "the upload of "+name)
	if err != nil {
		Refuse(rw, err)
		return
	}
	defer os.Remove(tmp)

	if size <= chats.ImageBytes {
		var data []byte
		if data, err = os.ReadFile(tmp); err == nil { //nolint:gosec // G304: Receive created tmp under the attachments directory.
			if fitted := chats.FitImage(data); !bytes.Equal(fitted, data) {
				err = os.WriteFile(tmp, fitted, 0o600) //nolint:gosec // G703: the temporary file this upload was written to.
			}
		}
		if err != nil {
			Refuse(rw, err)
			return
		}
	}

	landed, err := a.land(tmp, filepath.Join(a.dir, chat.String(), upload), name)
	if err != nil {
		Refuse(rw, err)
		return
	}
	reply(rw, http.StatusOK, landed)
}

// Partial clears leftovers from an earlier server before the first use.
func (u *Uploads) Partial(dir string) (string, error) {
	partial := filepath.Join(dir, ".partial")
	u.clearing.Lock()
	defer u.clearing.Unlock()
	if !u.cleared {
		if err := os.RemoveAll(partial); err != nil {
			return "", err
		}
		u.cleared = true
	}
	return partial, os.MkdirAll(partial, 0o700)
}

// Receive saves the request body in a temporary file for the caller to move or remove.
func (u *Uploads) Receive(rw http.ResponseWriter, r *http.Request, dir, what string) (string, int64, error) {
	if r.ContentLength > UploadLimit {
		return "", 0, &http.MaxBytesError{Limit: UploadLimit}
	}
	partial, err := u.Partial(dir)
	if err != nil {
		return "", 0, err
	}
	tmp, err := os.CreateTemp(partial, "upload-*")
	if err != nil {
		return "", 0, err
	}
	size, err := io.Copy(tmp, http.MaxBytesReader(rw, r.Body, UploadLimit))
	if err == nil {
		err = tmp.Sync()
	}
	if err = errors.Join(err, tmp.Close()); err != nil {
		_ = os.Remove(tmp.Name())
		if _, tooLarge := errors.AsType[*http.MaxBytesError](err); tooLarge {
			return "", 0, err
		}
		return "", 0, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s didn't arrive whole, and nothing was saved: %v", what, err)}
	}
	return tmp.Name(), size, nil
}

func (a *Attachments) land(tmp, folder, name string) (store.File, error) {
	a.committing.Lock()
	defer a.committing.Unlock()

	landed, err := os.ReadDir(folder)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return store.File{}, err
	}
	for _, f := range landed {
		if f.Name() != name {
			return store.File{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the upload ID %s is already used for %s; make a new ID for each file", filepath.Base(folder), f.Name())}
		}
	}
	path := filepath.Join(folder, name)
	if len(landed) > 0 {
		return chats.Describe(path)
	}
	if err := os.MkdirAll(folder, 0o700); err != nil { //nolint:gosec // G703: folder is a parsed chat ID and a parsed UUID under the attachments folder.
		return store.File{}, err
	}
	if err := os.Rename(tmp, path); err != nil { //nolint:gosec // G703: name was checked to be a leaf, so path stays in folder.
		_ = os.Remove(folder) //nolint:gosec // G703: folder is a parsed chat ID and a parsed UUID under the attachments folder.
		return store.File{}, err
	}
	return chats.Describe(path)
}

func (a *Attachments) Get(rw http.ResponseWriter, r *http.Request) {
	chat, err := parseChat(r)
	if err != nil {
		Refuse(rw, err)
		return
	}
	sent, err := a.chats.Attached(r.Context(), chat, r.URL.Query().Get("path"))
	if err != nil {
		Refuse(rw, err)
		return
	}
	now, err := chats.Describe(sent.Path)
	if err != nil {
		Refuse(rw, err)
		return
	}
	file, err := os.Open(now.Path)
	if err != nil {
		Refuse(rw, err)
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		Refuse(rw, err)
		return
	}
	rw.Header().Set("Content-Type", now.Mime)
	http.ServeContent(rw, r, now.Name, info.ModTime(), file)
}

func parseChat(r *http.Request) (id.Chat, error) {
	var chat id.Chat
	if err := chat.UnmarshalText([]byte(r.URL.Query().Get("chat"))); err != nil {
		return id.Chat{}, &api.Error{Code: api.CodeBadRequest, Message: err.Error()}
	}
	return chat, nil
}

// Refuse answers a request with why it failed, as the API writes an error.
func Refuse(rw http.ResponseWriter, err error) {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		reply(rw, http.StatusRequestEntityTooLarge, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("an upload may be up to %d MB, and this one is larger; nothing was saved", UploadLimit>>20)})
		return
	}
	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		refused = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	}
	reply(rw, cmp.Or(statuses[refused.Code], http.StatusInternalServerError), refused)
}

func reply(rw http.ResponseWriter, status int, body any) {
	rw.Header().Set("Content-Type", "application/json")
	rw.WriteHeader(status)
	_ = json.MarshalWrite(rw, body)
}
