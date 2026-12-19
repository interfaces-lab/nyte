// Package attachments keeps the files the owner attaches to chat messages. A
// client uploads a file with PUT /api/attachments before it sends the message
// that names it, and downloads a chat's file with GET. Maintenance removes the
// uploads no sent message holds.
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

const uploadLimit = 100 << 20

var statuses = map[api.Code]int{
	api.CodeBadRequest: http.StatusBadRequest,
	api.CodeDenied:     http.StatusForbidden,
	api.CodeNotFound:   http.StatusNotFound,
	api.CodeConflict:   http.StatusConflict,
}

// Attachments is the service that keeps uploaded files in a folder and
// serves them.
type Attachments struct {
	dir   string
	chats *chats.Chats

	committing sync.Mutex
	cleared    sync.Once
	partial    error
}

// New returns the service. It keeps uploads in dir and asks conversations
// which files a chat holds.
func New(dir string, conversations *chats.Chats) *Attachments {
	return &Attachments{dir: dir, chats: conversations}
}

// Put serves PUT /api/attachments. It saves the request body, up to 100 MB,
// as the file that the name query parameter names, in the upload that the
// chat and id query parameters name. id is a lowercase UUID the client makes
// for each file. An image is scaled down to what a model takes. Put answers
// with the saved [store.File] as JSON. Sending an upload again answers with
// the file it saved the first time.
func (a *Attachments) Put(rw http.ResponseWriter, r *http.Request) {
	chat, err := parseChat(r)
	if err != nil {
		refuse(rw, err)
		return
	}
	query := r.URL.Query()
	upload, name := query.Get("id"), query.Get("name")
	if parsed, parseErr := uuid.Parse(upload); parseErr != nil || parsed.String() != upload {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the upload ID %q isn't a lowercase UUID; make a new one for each file", upload)})
		return
	}
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\x00") {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the name %q isn't a file name; give the file's name without a folder", name)})
		return
	}
	if r.ContentLength > uploadLimit {
		refuse(rw, &http.MaxBytesError{Limit: uploadLimit})
		return
	}

	a.cleared.Do(func() {
		partial := filepath.Join(a.dir, ".partial")
		a.partial = errors.Join(os.RemoveAll(partial), os.MkdirAll(partial, 0o700))
	})
	if a.partial != nil {
		refuse(rw, a.partial)
		return
	}

	tmp, err := os.CreateTemp(filepath.Join(a.dir, ".partial"), "upload-*")
	if err != nil {
		refuse(rw, err)
		return
	}
	defer os.Remove(tmp.Name())

	size, err := io.Copy(tmp, http.MaxBytesReader(rw, r.Body, uploadLimit))
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	switch _, tooLarge := errors.AsType[*http.MaxBytesError](err); {
	case tooLarge:
		refuse(rw, err)
		return
	case err != nil:
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the upload of %s didn't arrive whole, and nothing was saved: %v", name, err)})
		return
	}

	// An image is scaled down to what a model takes. A file larger than any
	// image a model takes is kept as it is.
	if size <= chats.ImageBytes {
		var data []byte
		if data, err = os.ReadFile(tmp.Name()); err == nil {
			if fitted := chats.FitImage(data); !bytes.Equal(fitted, data) {
				err = os.WriteFile(tmp.Name(), fitted, 0o600) //nolint:gosec // G703: the temporary file this upload was written to.
			}
		}
		if err != nil {
			refuse(rw, err)
			return
		}
	}

	landed, err := a.land(tmp.Name(), filepath.Join(a.dir, chat.String(), upload), name)
	if err != nil {
		refuse(rw, err)
		return
	}
	reply(rw, http.StatusOK, landed)
}

// land moves the upload at tmp to name in folder. An upload sent again under
// its ID answers with the file it left the first time.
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

// Get serves GET /api/attachments. It sends the file at the path query
// parameter when the chat query parameter names a chat that holds it.
func (a *Attachments) Get(rw http.ResponseWriter, r *http.Request) {
	chat, err := parseChat(r)
	if err != nil {
		refuse(rw, err)
		return
	}
	sent, err := a.chats.Attached(r.Context(), chat, r.URL.Query().Get("path"))
	if err != nil {
		refuse(rw, err)
		return
	}
	now, err := chats.Describe(sent.Path)
	if err != nil {
		refuse(rw, err)
		return
	}
	file, err := os.Open(now.Path)
	if err != nil {
		refuse(rw, err)
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		refuse(rw, err)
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

// refuse answers with err as an API error, with the HTTP status that says
// the same.
func refuse(rw http.ResponseWriter, err error) {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		reply(rw, http.StatusRequestEntityTooLarge, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("an upload may be up to %d MB, and this one is larger; nothing was saved", uploadLimit>>20)})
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
