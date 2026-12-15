// Package attachments handles HTTP upload, download, and pruning of chat file attachments.
package attachments

import (
	"bytes"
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
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	uploadLimit    = 100 << 20
	uploadCopySize = 256 << 10
)

var uploadBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, uploadCopySize)
		return &buf
	},
}

// Attachments stores and serves uploaded chat files under a root directory.
type Attachments struct {
	dir   string
	chats *chats.Chats

	committing sync.Mutex
	cleared    sync.Once
	partial    error
}

// New constructs an Attachments handler storing uploads under dir.
func New(dir string, conversations *chats.Chats) *Attachments {
	return &Attachments{dir: dir, chats: conversations}
}

// Put handles HTTP PUT uploads for a chat attachment.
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
		tooLarge(rw)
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

	buf := uploadBufPool.Get().(*[]byte)
	_, err = io.CopyBuffer(tmp, http.MaxBytesReader(rw, r.Body, uploadLimit), *buf)
	uploadBufPool.Put(buf)
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		tooLarge(rw)
		return
	}
	if err != nil {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the upload of %s didn't arrive whole, and nothing was saved: %v", name, err)})
		return
	}

	if err = fitImage(tmp.Name()); err != nil {
		refuse(rw, err)
		return
	}

	landed, err := a.land(tmp.Name(), filepath.Join(a.dir, chat.String(), upload), name)
	if err != nil {
		refuse(rw, err)
		return
	}
	reply(rw, http.StatusOK, landed)
}

// fitImage scales the image at path down to what a model takes, so a large
// one sent to a chat reaches the model. Any other file is left as it is.
func fitImage(path string) error {
	if info, err := os.Stat(path); err != nil || info.Size() > chats.ImageBytes {
		return err
	}
	data, err := os.ReadFile(path) //nolint:gosec // G304: path is the temporary file this upload was written to.
	if err != nil {
		return err
	}
	if fitted := chats.FitImage(data); !bytes.Equal(fitted, data) {
		return os.WriteFile(path, fitted, 0o600) //nolint:gosec // G703: path is the temporary file this upload was written to.
	}
	return nil
}

func (a *Attachments) land(tmp, folder, name string) (store.File, error) {
	a.committing.Lock()
	defer a.committing.Unlock()

	if landed, found, err := uploaded(folder, name); err != nil || found {
		return landed, err
	}
	if err := os.MkdirAll(folder, 0o700); err != nil { //nolint:gosec // G703: folder is a parsed chat ID and a parsed UUID under the attachments folder.
		return store.File{}, err
	}
	path := filepath.Join(folder, name)
	if err := os.Rename(tmp, path); err != nil { //nolint:gosec // G703: name was checked to be a leaf, so path stays in folder.
		_ = os.Remove(folder) //nolint:gosec // G703: folder is a parsed chat ID and a parsed UUID under the attachments folder.
		return store.File{}, err
	}
	return chats.Describe(path)
}

func uploaded(folder, name string) (store.File, bool, error) {
	landed, err := os.ReadDir(folder)
	if errors.Is(err, os.ErrNotExist) {
		return store.File{}, false, nil
	}
	if err != nil {
		return store.File{}, false, err
	}
	for _, f := range landed {
		if f.Name() != name {
			return store.File{}, false, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the upload ID %s is already used for %s; make a new ID for each file", filepath.Base(folder), f.Name())}
		}
	}
	if len(landed) == 0 {
		return store.File{}, false, nil
	}
	described, err := chats.Describe(filepath.Join(folder, name))
	return described, true, err
}

// Get serves a file that has been attached to the requested chat.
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

func tooLarge(rw http.ResponseWriter) {
	reply(rw, http.StatusRequestEntityTooLarge, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("an upload may be up to %d MB, and this one is larger; nothing was saved", uploadLimit>>20)})
}

func refuse(rw http.ResponseWriter, err error) {
	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		refused = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	}
	status := http.StatusInternalServerError
	switch refused.Code {
	case api.CodeBadRequest:
		status = http.StatusBadRequest
	case api.CodeDenied:
		status = http.StatusForbidden
	case api.CodeNotFound:
		status = http.StatusNotFound
	case api.CodeConflict:
		status = http.StatusConflict
	}
	reply(rw, status, refused)
}

func reply(rw http.ResponseWriter, status int, body any) {
	rw.Header().Set("Content-Type", "application/json")
	rw.WriteHeader(status)
	_ = json.MarshalWrite(rw, body)
}
