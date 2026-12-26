package moves

import (
	"net/http"
	"os"

	"github.com/interfaces-lab/nyte/server/modules/attachments"
)

func (m *Moves) Get(rw http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("id")
	if err := checkID(name); err != nil {
		attachments.Refuse(rw, err)
		return
	}
	found, closeFile, err := m.read(name)
	if err != nil {
		attachments.Refuse(rw, err)
		return
	}
	defer closeFile()
	info, err := found.file.Stat()
	if err != nil {
		attachments.Refuse(rw, err)
		return
	}
	rw.Header().Set("Content-Type", "application/x-tar")
	http.ServeContent(rw, r, name+packageExt, info.ModTime(), found.file)
}

func (m *Moves) Put(rw http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("id")
	if err := checkID(name); err != nil {
		attachments.Refuse(rw, err)
		return
	}
	tmp, _, err := m.uploads.Receive(rw, r, m.opts.Dir, "the package")
	if err != nil {
		attachments.Refuse(rw, err)
		return
	}
	if err := os.Rename(tmp, m.path(name)); err != nil { //nolint:gosec // G703: Receive creates tmp, and checkID validated name as a UUID.
		_ = os.Remove(tmp) //nolint:gosec // G703: Receive created tmp under the moves directory.
		attachments.Refuse(rw, err)
		return
	}
	rw.WriteHeader(http.StatusNoContent)
}
