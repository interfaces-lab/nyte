package workspace

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

// Absent is the version of a file that isn't there. [Workspace.Text] answers
// it for a missing file, and files.write takes it as expect for a file that
// must not be there yet.
const Absent = absent

// Change applies edits to path in folder, in order, as documents.change
// applies changes. When a document holds the file, the edits go to the text
// its editors share and stay unsaved. Otherwise they go to the file on disk,
// written as files.write writes it. version, when not "", is a Version that
// [Workspace.Text] answered for the text the edits were made against. If the
// text is at another version now, Change returns a conflict and changes
// nothing. A file that isn't there is not_found. origin names who made the
// edits, as documents.open reports it.
func (w *Workspace) Change(ctx context.Context, folder, path, version string, edits []Edit, origin string) error {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return err
	}
	defer done()
	changed, err := w.startChange()
	if err != nil {
		return err
	}
	defer changed()
	if doc := w.held(t.root, path); doc != nil {
		defer w.release(doc)
		doc.mu.Lock()
		defer doc.mu.Unlock()
		if version != "" && version != doc.versionName() && (doc.dirty || version != doc.disk) {
			return &api.Error{Code: api.CodeConflict, Message: path + " changed since the edits were made for it"}
		}
		return doc.apply(edits, origin)
	}
	text, ver, _, err := onDisk(root, path)
	switch {
	case err != nil:
		return err
	case ver == absent:
		return &api.Error{Code: api.CodeNotFound, Message: path + " is not there"}
	case version != "" && version != ver:
		return &api.Error{Code: api.CodeConflict, Message: path + " changed since the edits were made for it"}
	}
	if text, _, err = splice(path, text, edits); err != nil {
		return err
	}
	_, err = w.store(ctx, t, root, path, ver, strings.NewReader(text))
	return err
}

// held returns the document that holds path in folder, or nil when none
// does. A document it returns stays open until the caller passes it to
// release.
func (w *Workspace) held(folder, path string) *document {
	if !filepath.IsLocal(path) {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	doc := w.documents[filepath.Join(folder, path)]
	if doc != nil {
		doc.followers++
	}
	return doc
}

// versionName names the document's text as [Shared.Version] does. The
// document's id keeps it apart from a document that held the same file
// before.
func (d *document) versionName() string { return fmt.Sprintf("document %d.%d", d.id, d.version) }

// Create makes path in folder an empty file, as files.write does. expect is
// [Absent] when the file must not be there yet, or "" to empty whatever the
// file holds.
func (w *Workspace) Create(ctx context.Context, folder, path, expect string) error {
	_, err := w.put(ctx, folder, path, expect, strings.NewReader(""))
	return err
}

// Move moves or renames a file or a folder in folder, as files.move does.
// from and to are relative to folder.
func (w *Workspace) Move(ctx context.Context, folder, from, to string) error {
	_, err := w.move(ctx, api.Owner{}, moveParams{Folder: abs.Path(folder), From: from, To: to})
	return err
}

// Remove moves a file or a folder in folder to the Trash as files.remove
// does.
func (w *Workspace) Remove(ctx context.Context, folder, path string) error {
	_, err := w.remove(ctx, api.Owner{}, pathsParams{Folder: abs.Path(folder), Paths: []string{path}})
	return err
}

// DiskEvent is one change on disk under a folder that [WatchDisk] watches.
// Its Path is absolute.
type DiskEvent = fsevents.Event

// WatchDisk calls changed with each batch of changes on disk under folder,
// leaving out the changes inside folder's .git. It calls changed from one
// goroutine, and never again once stop returns. It watches with FSEvents, so
// it works only on macOS.
func WatchDisk(folder string, changed func([]DiskEvent)) (stop func(), err error) {
	stream, err := fsevents.Watch(fsevents.Options{Paths: []string{folder}, Exclude: []string{filepath.Join(folder, ".git")}}, changed)
	if err != nil {
		return nil, err
	}
	return stream.Close, nil
}
