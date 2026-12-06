// Package attachments serves the bytes of files sent with messages over plain
// HTTP: a client on another host uploads a file before sending it, and reads
// back what a chat was sent.
//
// An upload is reserved under an ID its caller makes and lands whole or not
// at all: its bytes are written under a temporary name and renamed into place
// once every byte has arrived.
package attachments

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// uploadLimit is the most one upload may hold.
const uploadLimit = 100 << 20

// Attachments keeps uploads in dir, one folder per chat and one inside it per
// upload: dir/<chat>/<id>/<name>. Uploads still arriving are in dir/.partial.
type Attachments struct {
	dir   string
	chats *chats.Chats

	// committing makes looking for an upload and renaming it into place one
	// step, so two uploads under one ID can't both land.
	committing sync.Mutex

	// cleared empties dir/.partial once, before the first upload: what a
	// server that stopped mid-upload left there will never be finished.
	cleared sync.Once
	partial error
}

func New(dir string, conversations *chats.Chats) *Attachments {
	return &Attachments{dir: dir, chats: conversations}
}

// Put saves an upload: PUT /api/attachments?chat=&id=&name= with the file's
// bytes as the body. It answers the file as a file part will describe it,
// with the path to send. An ID that was used already answers as its first
// upload did, without reading the body.
func (a *Attachments) Put(rw http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()

	var chat id.Chat

	if err := chat.UnmarshalText([]byte(query.Get("chat"))); err != nil {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: err.Error()})

		return
	}

	upload, name := query.Get("id"), query.Get("name")

	if parsed, err := uuid.Parse(upload); err != nil || parsed.String() != upload {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the upload ID %q isn't a lowercase UUID; make a new one for each file", upload)})

		return
	}

	if name == "" || name == "." || name == ".." || filepath.Base(name) != name {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the name %q isn't a file name; give the file's name without a folder", name)})

		return
	}

	if r.ContentLength > uploadLimit {
		tooLarge(rw)

		return
	}

	folder := filepath.Join(a.dir, chat.String(), upload)

	if landed, found, err := uploaded(folder, name); err != nil || found {
		answer(rw, landed, err)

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

	temporary, err := os.CreateTemp(filepath.Join(a.dir, ".partial"), "upload-*")
	if err != nil {
		refuse(rw, err)

		return
	}

	// Once the upload has landed, its temporary name is gone and this does
	// nothing.
	defer os.Remove(temporary.Name())

	_, err = io.Copy(temporary, http.MaxBytesReader(rw, r.Body, uploadLimit))
	if err == nil {
		err = temporary.Sync()
	}

	if closeErr := temporary.Close(); err == nil {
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

	landed, err := a.land(temporary.Name(), folder, name)
	answer(rw, landed, err)
}

// land renames a whole upload into its folder, unless another upload under
// the same ID landed first, and answers with whichever landed.
func (a *Attachments) land(temporary, folder, name string) (store.File, error) {
	a.committing.Lock()
	defer a.committing.Unlock()

	if landed, found, err := uploaded(folder, name); err != nil || found {
		return landed, err
	}

	if err := os.MkdirAll(folder, 0o700); err != nil { //nolint:gosec // G703: folder is a parsed chat ID and a parsed UUID under the attachments folder.
		return store.File{}, err
	}

	path := filepath.Join(folder, name)

	if err := os.Rename(temporary, path); err != nil { //nolint:gosec // G703: name was checked to be a leaf, so path stays in folder.
		return store.File{}, err
	}

	return chats.Describe(path)
}

// uploaded reads the upload that landed in folder, if one did. One under
// another name means the ID was used for another file, which is refused.
func uploaded(folder, name string) (store.File, bool, error) {
	landed, err := os.ReadDir(folder)
	if errors.Is(err, os.ErrNotExist) {
		return store.File{}, false, nil
	}

	if err != nil {
		return store.File{}, false, err
	}

	for _, file := range landed {
		if file.Name() != name {
			return store.File{}, false, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the upload ID %s is already used for %s; make a new ID for each file", filepath.Base(folder), file.Name())}
		}
	}

	if len(landed) == 0 {
		return store.File{}, false, nil
	}

	described, err := chats.Describe(filepath.Join(folder, name))

	return described, true, err
}

// Get serves the bytes of a file a chat was sent: GET
// /api/attachments?chat=&path= with path as a file part names it. Ranges are
// served as for any file. A path that isn't a file part of the chat is
// refused.
func (a *Attachments) Get(rw http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()

	var chat id.Chat

	if err := chat.UnmarshalText([]byte(query.Get("chat"))); err != nil {
		refuse(rw, &api.Error{Code: api.CodeBadRequest, Message: err.Error()})

		return
	}

	sent, err := a.chats.Attached(r.Context(), chat, query.Get("path"))
	if err != nil {
		refuse(rw, err)

		return
	}

	// The file is described again, as it is now: it may have changed since it
	// was sent, or stopped being a regular file.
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

func answer(rw http.ResponseWriter, landed store.File, err error) {
	if err != nil {
		refuse(rw, err)

		return
	}

	rw.Header().Set("Content-Type", "application/json")
	_ = json.MarshalWrite(rw, landed)
}

func tooLarge(rw http.ResponseWriter) {
	reply(rw, http.StatusRequestEntityTooLarge, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("an upload may be up to %d MB, and this one is larger; nothing was saved", uploadLimit>>20)})
}

// refuse answers with an error as the API would, under the HTTP status that
// fits its code.
func refuse(rw http.ResponseWriter, err error) {
	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		refused = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	}

	status := map[api.Code]int{api.CodeBadRequest: http.StatusBadRequest, api.CodeDenied: http.StatusForbidden, api.CodeNotFound: http.StatusNotFound, api.CodeConflict: http.StatusConflict}[refused.Code]
	if status == 0 {
		status = http.StatusInternalServerError
	}

	reply(rw, status, refused)
}

func reply(rw http.ResponseWriter, status int, refused *api.Error) {
	rw.Header().Set("Content-Type", "application/json")
	rw.WriteHeader(status)

	_ = json.MarshalWrite(rw, refused)
}
