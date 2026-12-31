package workspace

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const Absent = absent

// A FileChange is edits to one file's text, to be made if the text is still
// at Version, as Text names one.
type FileChange struct {
	Path, Version string
	Edits         []Edit
}

// Change makes edits to a file's text as its editors share it, or on disk when
// none has it, if the text is still the version given, as Text names one. It
// answers with the version the text has then.
func (w *Workspace) Change(ctx context.Context, folder, path, version string, edits []Edit, origin string) (string, error) {
	versions, err := w.ChangeAll(ctx, folder, []FileChange{{Path: path, Version: version, Edits: edits}}, origin)
	if err != nil {
		return "", err
	}
	return versions[0], nil
}

// ChangeAll makes changes to files in a folder as Change makes each, in
// order, with the folder opened once and its writes held meanwhile, so that a
// text found at its version is written without being read again. It answers
// with the version each text has then, up to the first change that fails, and
// with why that one failed.
func (w *Workspace) ChangeAll(ctx context.Context, folder string, changes []FileChange, origin string) ([]string, error) {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return nil, err
	}
	defer done()
	changed, err := w.startChange()
	if err != nil {
		return nil, err
	}
	defer changed()
	w.writing.Lock()
	defer w.writing.Unlock()
	versions := make([]string, 0, len(changes))
	for _, c := range changes {
		version, err := w.changeHeld(ctx, t, root, c, origin)
		if err != nil {
			return versions, err
		}
		versions = append(versions, version)
	}
	return versions, nil
}

// changeHeld makes one change of ChangeAll. The caller holds w.writing.
func (w *Workspace) changeHeld(ctx context.Context, t *tree, root *os.Root, c FileChange, origin string) (string, error) {
	if doc := w.held(t.root, c.Path); doc != nil {
		defer w.release(doc)
		doc.mu.Lock()
		defer doc.mu.Unlock()
		if c.Version != "" && c.Version != doc.versionName() && (doc.Dirty || c.Version != doc.Disk) {
			return "", &api.Error{Code: api.CodeConflict, Message: c.Path + " changed since the edits were made for it"}
		}
		err := doc.apply(c.Edits, origin)
		return doc.versionName(), err
	}
	text, ver, _, err := onDisk(root, c.Path)
	switch {
	case err != nil:
		return "", err
	case ver == absent:
		return "", &api.Error{Code: api.CodeNotFound, Message: c.Path + " is not there"}
	case c.Version != "" && c.Version != ver:
		return "", &api.Error{Code: api.CodeConflict, Message: c.Path + " changed since the edits were made for it"}
	}
	if text, _, err = splice(c.Path, text, c.Edits); err != nil {
		return "", err
	}
	spool, sum, err := writeBeside(root, c.Path, strings.NewReader(text))
	if err != nil {
		return "", err
	}
	saved, err := w.replace(ctx, t, root, c.Path, "", spool, sum)
	if err != nil {
		_ = root.Remove(spool)
	}
	return saved.Version, err
}

// Hold keeps the document that holds a file, if one does, until release, though
// its text comes to be the file's and nobody follows it.
func (w *Workspace) Hold(folder, path string) (release func()) {
	if doc := w.held(folder, path); doc != nil {
		return func() { w.release(doc) }
	}
	return func() {}
}

func (w *Workspace) held(folder, path string) *document {
	if !filepath.IsLocal(path) {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	doc := w.documents[filepath.Join(folder, path)]
	if doc == nil || doc.left() {
		return nil
	}
	doc.followers++
	return doc
}

func (d *document) versionName() string { return fmt.Sprintf("document %d.%d", d.id, d.version) }

func (w *Workspace) Create(ctx context.Context, folder, path, expect string) error {
	_, err := w.put(ctx, folder, path, expect, strings.NewReader(""))
	return err
}

func (w *Workspace) Move(ctx context.Context, folder, from, to string) error {
	_, err := w.move(ctx, api.Owner{}, moveParams{Folder: abs.Path(folder), From: from, To: to})
	return err
}

func (w *Workspace) Remove(ctx context.Context, folder, path string) error {
	_, err := w.remove(ctx, api.Owner{}, pathsParams{Folder: abs.Path(folder), Paths: []string{path}})
	return err
}

// Spliced is a text with edits applied to it in order, as documents.change
// applies them. name names the text in an error.
func Spliced(name, text string, edits []Edit) (string, error) {
	text, _, err := splice(name, text, edits)
	return text, err
}

type DiskEvent = fsevents.Event

// DiskWatch tells of changes to a folder's files until it is closed. Flush
// returns once it has told of every change made before the call.
type DiskWatch = fsevents.Stream

func WatchDisk(folder string, changed func([]DiskEvent)) (*DiskWatch, error) {
	return fsevents.Watch(fsevents.Options{Paths: []string{folder}, Exclude: []string{filepath.Join(folder, ".git")}}, changed)
}
