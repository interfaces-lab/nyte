package workspace

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type changeParams struct {
	api.Object
	Folder  abs.Path `json:"folder"`
	Path    string   `json:"path"`
	ID      string   `json:"id,omitzero" jsonschema:"the document's id, as documents.open or documents.read sent it. A call works on the text that it names, wherever files.move took the file, and one that changes something is refused as a conflict when that is gone"`
	Version int      `json:"version"`
	Changes []Edit   `json:"changes"`
	Origin  string   `json:"origin,omitzero"`
	Base    *string  `json:"base,omitzero" jsonschema:"the text of the file that the unsaved text was made from, to send with text another server held. The document is in conflict when its file holds another text now"`
	// Restores is up to the clients, which compare it among themselves alone.
	Restores string `json:"restores,omitzero" jsonschema:"a name for the text that a server which lost it had taken, when these changes give it again. The document lists it under restored, so that another client that had the same text knows it is there"`
}

type documentParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Path   string   `json:"path"`
	ID     string   `json:"id,omitzero" jsonschema:"the document's id, as documents.open or documents.read sent it. A call works on the text that it names, wherever files.move took the file, and one that changes something is refused as a conflict when that is gone"`
}

type saveParams struct {
	api.Object
	Folder    abs.Path `json:"folder"`
	Path      string   `json:"path"`
	ID        string   `json:"id,omitzero" jsonschema:"the document's id, as documents.open or documents.read sent it. A call works on the text that it names, wherever files.move took the file, and one that changes something is refused as a conflict when that is gone"`
	Overwrite bool     `json:"overwrite,omitzero"`
	Format    bool     `json:"format,omitzero" jsonschema:"format the document first, as an editor formats on save"`
}

type reloadParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Path   string   `json:"path"`
	ID     string   `json:"id,omitzero" jsonschema:"the document's id, as documents.open or documents.read sent it. A call works on the text that it names, wherever files.move took the file, and one that changes something is refused as a conflict when that is gone"`
	Merge  bool     `json:"merge,omitzero"`
	// Version is the one the caller saw, or 0 for whichever it is by now.
	Version int `json:"version,omitzero"`
}

type Position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

type Span struct {
	Start Position `json:"start"`
	End   Position `json:"end"`
}

type Edit struct {
	Range *Span  `json:"range,omitzero"`
	Text  string `json:"text"`
}

type Revision struct {
	api.Object
	ID       string   `json:"id,omitzero" jsonschema:"names the document, wherever files.move takes its file. Send it along with every call about the document"`
	Version  int      `json:"version"`
	Text     string   `json:"text"`
	Path     string   `json:"path,omitzero" jsonschema:"where the file is now, relative to folder, once files.move took it from the path that was asked for"`
	Restored []string `json:"restored,omitzero" jsonschema:"the texts it was given again, as restores of documents.change named them"`
	Kept     string   `json:"kept,omitzero" jsonschema:"names the text that the server before this one left as it stopped, when the document began as that. After a crash the document begins as it again: at version 1, a client whose text went on from the one of that name has all of it and more"`
	docState
}

type Opened struct {
	api.Object
	ID       string   `json:"id,omitzero" jsonschema:"names the document, wherever files.move takes its file. Send it along with every call about the document"`
	Version  int      `json:"version"`
	Text     string   `json:"text,omitzero" jsonschema:"the whole text, when from is absent"`
	From     int      `json:"from,omitzero" jsonschema:"the version of the event before, which edits start from; absent when text is the whole text"`
	Edits    []Edit   `json:"edits,omitzero" jsonschema:"the edits that turn the text at version from into the text at version, applied in order as documents.change applies changes"`
	Path     string   `json:"path,omitzero" jsonschema:"where the file is now, relative to folder, once files.move took it from the path it was opened at"`
	Base     *string  `json:"base,omitzero" jsonschema:"the text of the file that unsaved text was made from, when the events so far don't tell it"`
	Restored []string `json:"restored,omitzero" jsonschema:"with the whole text, the texts it was given again, as restores of documents.change named them"`
	Kept     string   `json:"kept,omitzero" jsonschema:"with the whole text, what documents.read says"`
	docState
}

type docState struct {
	Origin     string `json:"origin,omitzero"`
	Disk       string `json:"disk"`
	Dirty      bool   `json:"dirty,omitzero"`
	Conflict   bool   `json:"conflict,omitzero"`
	Unreadable string `json:"unreadable,omitzero" jsonschema:"why the file can't be read as text now, while the text stays as it was"`
}

type step struct {
	version int
	origin  string
	edits   []Edit
	size    int
}

const (
	keptSteps = 256
	keptBytes = 1 << 20
	// mostConflicts is the code git merge-file exits with for this many
	// conflicts or more. It exits with a code above it when it fails.
	mostConflicts = 127
)

type revised struct {
	api.Object
	Version int `json:"version"`
}

var documentIDs atomic.Uint64

// A document's base is the text of the file its unsaved text was made from,
// and made names that text. The file itself may hold another by now.
//
// name is the id that clients know it by. An id names one text: a call that
// changes something works on that text and its file, or is refused. So when a
// file moves, the id and the text go along together, or both stay.
//
// where is the path files.move took the file to. A document with nothing
// unsaved is left at key, only to tell its followers, and whoever goes along
// reads it again at where. Nothing else finds one that was left.
//
// Whoever takes several locks takes w.writing first, then w.mu, then mu. Two
// documents' locks are taken together only with w.mu held.
type document struct {
	id    uint64
	key   string
	name  string
	where string
	tree  *tree
	mu    sync.Mutex
	docState
	text, base, made   string
	version, followers int
	steps              []step
	kept               int
	seen               fs.FileInfo
	woken              chan struct{}
	restored           []string
	// store is the file that still has the text as the last stop left it, and
	// began names that text, which this one began as.
	store, began string
	// typed is when a client last changed the text.
	typed time.Time
}

// place is a document's file as the folder of a call reaches it.
type place struct {
	tree *tree
	root *os.Root
	path string
}

func (w *Workspace) document(folder, path, id string) (*document, place, func(), error) {
	if id != "" {
		now, err := w.whereabouts(folder, path, id)
		if err != nil {
			return nil, place{}, nil, err
		}
		path = now
	}
	t, root, closeOpened, err := w.opened(folder)
	if err != nil {
		return nil, place{}, nil, err
	}
	file := filepath.Join(t.root, path)
	w.mu.Lock()
	if to, ok := w.went[file]; ok {
		w.mu.Unlock()
		closeOpened()
		return nil, place{}, nil, movedAway(path, to)
	}
	doc := w.documents[w.spelled(file)]
	if doc == nil || doc.left() || !filepath.IsLocal(path) {
		w.mu.Unlock()
		text, ver, seen, err := onDisk(root, path)
		if err != nil {
			closeOpened()
			return nil, place{}, nil, err
		}
		read := &document{
			id: documentIDs.Add(1), key: file, where: file, tree: t, text: text, base: text, made: ver,
			Disk: ver, version: 1, seen: seen, woken: make(chan struct{}),
		}
		w.mu.Lock()
		if doc = w.documents[file]; doc == nil || doc.left() {
			doc, w.documents[file], read.name = read, read, w.name(file)
			w.wakeDocuments()
			t.hold()
			for root, other := range w.trees {
				if rel, err := filepath.Rel(root, file); err == nil && filepath.IsLocal(rel) {
					other.stir()
				}
			}
		}
	}
	doc.followers++
	w.mu.Unlock()
	return doc, place{t, root, path}, func() {
		defer closeOpened()
		w.release(doc)
	}, nil
}

func (w *Workspace) release(doc *document) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if doc.followers--; doc.followers != 0 {
		return
	}
	doc.mu.Lock()
	if !doc.Dirty {
		w.forget(doc)
	}
	doc.mu.Unlock()
}

// forget lets go of a document that nobody follows and that has nothing
// unsaved. The caller holds w.mu and doc.mu.
func (w *Workspace) forget(doc *document) {
	doc.letGo()
	if w.documents[doc.key] == doc {
		delete(w.documents, doc.key)
		w.wakeDocuments()
	}
	close(doc.woken)
	w.left(&doc.tree.lease, func() { w.unwatch(doc.tree) })
}

func movedAway(path, to string) error {
	return &api.Error{Code: api.CodeNotFound, Message: path + " was moved to " + to}
}

// left says whether the file moved on without the document. The caller holds
// w.mu or d.mu.
func (d *document) left() bool { return d.where != d.key }

// refuses says why a call that asks for path and id can't change the document.
// The caller holds d.mu.
func (d *document) refuses(path, id string) error {
	if d.left() {
		return movedAway(path, d.where)
	}
	if id != "" && id != d.name {
		return &api.Error{Code: api.CodeConflict, Message: path + " is another document than the one with that id, which is gone; read it again"}
	}
	return nil
}

// name is the id of the document of a file. The caller holds w.mu.
func (w *Workspace) name(file string) string {
	if w.names[file] == "" {
		w.names[file] = rand.Text()
	}
	return w.names[file]
}

// whereabouts is the path in folder of the file that path named, which files.move
// may have taken elsewhere since. id tells which file that was. With one that
// names nothing any more it is the file there now, if any, whose own id then
// tells. It is refused when that is outside folder.
func (w *Workspace) whereabouts(folder, path, id string) (string, error) {
	folder, err := absFolder(folder)
	if err != nil {
		return "", err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	file := filepath.Join(folder, path)
	to, ok := "", false
	for named, name := range w.names {
		if id != "" && name == id {
			to, ok = named, true
		}
	}
	if !ok {
		if to, ok = w.went[file]; !ok {
			return path, nil
		}
		if isBack(file, to) {
			delete(w.went, file)
			return path, nil
		}
	}
	if now, ok := within(folder, to); ok {
		return now, nil
	}
	return "", movedAway(path, to)
}

// isBack says whether another file is at a path that files.move took one from.
// Where names that differ by case alone are one name, the moved file itself can
// still be found there.
func isBack(was, now string) bool {
	there, err := os.Lstat(was)
	if err != nil {
		return false
	}
	moved, err := os.Lstat(now)
	return err != nil || !os.SameFile(there, moved) || hardLinks(there, was, now)
}

// spelled is the path at which a file is open as a document, which can differ
// from file by case alone where that names the same file. The caller holds w.mu.
func (w *Workspace) spelled(file string) string {
	if w.documents[file] != nil {
		return file
	}
	for key, doc := range w.documents {
		if strings.EqualFold(key, file) && !doc.left() && !isBack(file, key) {
			return key
		}
	}
	return file
}

func (w *Workspace) withDoc(folder, path, id string, change func(*document, place) (revised, error)) (revised, error) {
	changed, err := w.startChange()
	if err != nil {
		return revised{}, err
	}
	defer changed()
	doc, at, done, err := w.document(folder, path, id)
	if err != nil {
		return revised{}, err
	}
	defer done()
	doc.mu.Lock()
	defer doc.mu.Unlock()
	if err := doc.refuses(path, id); err != nil {
		return revised{}, err
	}
	return change(doc, at)
}

func (w *Workspace) loaded(folder, path string) *document {
	if !filepath.IsLocal(path) {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if doc := w.documents[w.spelled(filepath.Join(folder, path))]; doc != nil && !doc.left() {
		return doc
	}
	return nil
}

func (w *Workspace) readDocument(_ context.Context, _ api.Owner, p documentParams) (Revision, error) {
	root, err := rooted(string(p.Folder))
	if err != nil {
		return Revision{}, err
	}
	defer root.Close()
	path, err := w.whereabouts(string(p.Folder), p.Path, p.ID)
	if err != nil {
		return Revision{}, err
	}
	moved := ""
	if path != p.Path {
		moved = path
	}
	if doc := w.loaded(string(p.Folder), path); doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()
		if file := filepath.Join(string(p.Folder), path); file != doc.key {
			moved = filepath.Join(filepath.Dir(path), filepath.Base(doc.key))
		}
		return Revision{ID: doc.name, Version: doc.version, Text: doc.text, Path: moved, Restored: slices.Clone(doc.restored), Kept: doc.began, docState: doc.docState}, nil
	}
	text, ver, _, err := onDisk(root, path)
	if err != nil {
		return Revision{}, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return Revision{ID: w.name(filepath.Join(filepath.Clean(string(p.Folder)), path)), Version: 1, Text: text, Path: moved, Disk: ver}, nil
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p documentParams, emit func(Opened) error) (api.None, error) {
	path, err := w.whereabouts(string(p.Folder), p.Path, p.ID)
	if err != nil {
		return api.None{}, err
	}
	doc, at, done, err := w.document(string(p.Folder), path, "")
	if err != nil {
		return api.None{}, err
	}
	defer done()
	folder, held, letGo := at.tree.root, Opened{Path: filepath.Clean(p.Path)}, func() {}
	defer func() { letGo() }()
	for {
		// The folder is opened anew for each look, since it can go and come back.
		var disk <-chan struct{}
		var back <-chan time.Time
		t, root, release, err := w.opened(folder)
		letGo()
		if err == nil {
			letGo, disk = release, t.wait()
		} else {
			letGo, back = func() {}, time.After(lookEvery)
		}
		if err := doc.look(folder, root); err != nil {
			return api.None{}, err
		}
		for looked := true; looked; {
			events, now, changed := doc.since(held, folder)
			for _, event := range events {
				if err := emit(event); err != nil {
					return api.None{}, err
				}
			}
			held = now
			select {
			case <-changed:
			case <-disk:
				if err := sleepCtx(ctx, settleFor); err != nil {
					return api.None{}, err
				}
				looked = false
			case <-back:
				looked = false
			case <-ctx.Done():
				return api.None{}, ctx.Err()
			}
		}
	}
}

// look takes in what the document's file holds now. root is folder, or nil when
// that is gone.
func (d *document) look(folder string, root *os.Root) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	path, err := filepath.Rel(folder, d.key)
	if err != nil || !filepath.IsLocal(path) || d.left() {
		return nil
	}
	text, ver, info := "", absent, fs.FileInfo(nil)
	if root != nil {
		if now, statErr := root.Stat(path); statErr == nil && sameStat(now, d.seen) {
			return nil
		}
		text, ver, info, err = onDisk(root, path)
	}
	was := d.docState
	d.seen, d.Unreadable = info, ""
	switch {
	case err != nil:
		d.Unreadable = err.Error()
	case ver == absent, ver == d.made:
		d.Disk, d.Conflict = ver, false
	case text == d.text:
		d.setBase(text, ver, info)
	case d.Dirty:
		d.Disk, d.Conflict = ver, true
	default:
		if err := d.apply(replacing(d.text, text), "disk"); err != nil {
			return err
		}
		d.setBase(text, ver, info)
	}
	if d.docState != was {
		d.wake()
	}
	return nil
}

func (w *Workspace) changeDocument(_ context.Context, _ api.Owner, p changeParams) (revised, error) {
	return w.withDoc(string(p.Folder), p.Path, p.ID, func(doc *document, _ place) (revised, error) {
		if p.Version != doc.version {
			return revised{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; apply the changes you were sent and make the change again", p.Path, doc.version, p.Version)}
		}
		clean, was := !doc.Dirty, doc.text
		if err := doc.apply(p.Changes, p.Origin); err != nil {
			return revised{}, err
		}
		doc.typed = time.Now()
		if p.Restores != "" && !slices.Contains(doc.restored, p.Restores) {
			doc.restored = append(doc.restored, p.Restores)
		}
		followed := w.settled.follow(doc, was, p.Changes)
		switch {
		case doc.Conflict && textVersion(doc.text) == doc.Disk:
			doc.setBase(doc.text, doc.Disk, nil)
		case !followed && clean && p.Base != nil && *p.Base != doc.base && *p.Base != doc.text:
			doc.base, doc.made = *p.Base, textVersion(*p.Base)
			doc.Dirty, doc.Conflict = true, doc.Disk != absent
		}
		return revised{Version: doc.version}, nil
	})
}

func (w *Workspace) saveDocument(ctx context.Context, _ api.Owner, p saveParams) (wrote, error) {
	if w.Formats != nil && p.Format {
		path := p.Path
		if p.ID != "" {
			path, _ = w.whereabouts(string(p.Folder), p.Path, p.ID)
		}
		if path != "" {
			w.Formats(ctx, string(p.Folder), path)
		}
	}
	return w.holding(ctx, string(p.Folder), p.Path, p.ID, func(doc *document, at place) (wrote, error) {
		expect, text := doc.made, doc.text
		switch {
		case p.Overwrite:
			expect = ""
		case doc.Disk == absent:
			expect = absent
		}
		saved, err := w.writeText(ctx, doc, at, expect, text)
		if err == nil {
			w.settled.chosen(doc.name, text)
		}
		return saved, err
	})
}

// Rewrite has change work out a document's text and its file's anew from what
// they are at version, and writes both. The file goes to the Trash when both
// are nil. Nothing is written when something else changed either, or when id
// names the document of another file than the one at path.
func (w *Workspace) Rewrite(ctx context.Context, folder, path, id string, version int, change func(text, file string) (newText, newFile *string, err error)) error {
	_, err := w.holding(ctx, folder, path, id, func(doc *document, at place) (wrote, error) {
		if at.path != filepath.Clean(path) {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the document with that id is at %s, not %s; look at it again", at.path, path)}
		}
		if _, ver, _, err := onDisk(at.root, at.path); err != nil || version != doc.version || ver != doc.made {
			return wrote{}, cmp.Or(err, error(&api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s changed since version %d; look at it again", path, version)}))
		}
		text, file, err := change(doc.text, doc.base)
		switch {
		case err != nil:
			return wrote{}, err
		case file == nil:
			if err := moveToTrash(ctx, []string{doc.key}); err != nil {
				return wrote{}, err
			}
			w.review.Removed(ctx, doc.key)
			return wrote{}, doc.drop(absent, nil)
		case *file != doc.base:
			if _, err := w.writeText(ctx, doc, at, doc.made, *file); err != nil {
				return wrote{}, err
			}
		}
		return wrote{}, doc.apply(replacing(doc.text, *text), "review")
	})
	return err
}

// holding has write change a document and its file with nothing else changing either.
func (w *Workspace) holding(ctx context.Context, folder, path, id string, write func(doc *document, at place) (wrote, error)) (wrote, error) {
	changed, err := w.startChange()
	if err != nil {
		return wrote{}, err
	}
	defer changed()
	doc, at, done, err := w.document(folder, path, id)
	if err != nil {
		return wrote{}, err
	}
	defer done()
	w.writing.Lock()
	defer w.writing.Unlock()
	if err := ctx.Err(); err != nil {
		return wrote{}, err
	}
	doc.mu.Lock()
	defer doc.mu.Unlock()
	if err := doc.refuses(path, id); err != nil {
		return wrote{}, err
	}
	if at.path, err = filepath.Rel(at.tree.root, doc.key); err != nil || !filepath.IsLocal(at.path) {
		return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " moved out of the folder before it was saved"}
	}
	return write(doc, at)
}

func (w *Workspace) writeText(ctx context.Context, doc *document, at place, expect, text string) (wrote, error) {
	spool, sum, err := spooled(at.root, at.path, strings.NewReader(text))
	if err != nil {
		return wrote{}, err
	}
	defer func() { _ = at.root.Remove(spool) }()
	saved, err := w.replace(ctx, at.tree, at.root, at.path, expect, spool, sum)
	if err != nil {
		if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeConflict {
			doc.Conflict = true
			doc.wake()
		}
		return wrote{}, err
	}
	w.settled.saved(doc.name, doc.made, text, saved.Version)
	doc.setBase(text, saved.Version, nil)
	doc.wake()
	return saved, nil
}

func (w *Workspace) reloadDocument(ctx context.Context, _ api.Owner, p reloadParams) (revised, error) {
	return w.withDoc(string(p.Folder), p.Path, p.ID, func(doc *document, at place) (revised, error) {
		if p.Version != 0 && p.Version != doc.version {
			return revised{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d, so its text was left as it is", p.Path, doc.version, p.Version)}
		}
		theirs, ver, info, err := onDisk(at.root, at.path)
		if err != nil && doc.Dirty && !p.Merge {
			dropped := doc.drop("", info)
			doc.Unreadable = err.Error()
			return revised{Version: doc.version}, dropped
		}
		if err != nil {
			return revised{}, err
		}
		text, origin := theirs, "disk"
		if p.Merge && doc.Dirty {
			dir, err := os.MkdirTemp("", "nyte-merge-")
			if err != nil {
				return revised{}, err
			}
			defer os.RemoveAll(dir)
			for name, body := range map[string]string{"unsaved": doc.text, "base": doc.base, "disk": theirs} {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
					return revised{}, err
				}
			}
			merged, mergeErr := look(ctx, dir, nil, nil, "merge-file", "--stdout", "unsaved", "base", "disk")
			if failed, ok := errors.AsType[*gitError](mergeErr); ok && failed.code <= mostConflicts {
				mergeErr = nil
			}
			if mergeErr != nil {
				return revised{}, mergeErr
			}
			text, origin = string(merged), "merge"
		}
		settled := answer{ID: doc.name, Before: textName(doc.text), Base: doc.base, Made: doc.made, After: textName(text), Theirs: theirs, Disk: ver}
		if settled.Before == settled.After {
			settled.Before, settled.After = textVersion(doc.text), textVersion(text)
		}
		conflict := doc.Dirty && ver != doc.made && ver != absent
		if err := doc.apply(replacing(doc.text, text), origin); err != nil {
			return revised{}, err
		}
		doc.setBase(theirs, ver, info)
		if conflict {
			w.settled.add(settled)
		}
		return revised{Version: doc.version}, nil
	})
}

func readTextFile(root *os.Root, path string) (Content, fs.FileInfo, error) {
	var p readParams
	p.Path = path
	read, info, err := p.read(root)
	switch {
	case err != nil:
	case read.Limit > 0:
		err = &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s is over %d MB, the most a document holds", path, contentLimit>>20)}
	case read.encoded:
		err = &api.Error{Code: api.CodeBadRequest, Message: path + " is not in UTF-8, the only encoding a document can have"}
	case read.Binary:
		err = &api.Error{Code: api.CodeBadRequest, Message: path + " is a binary file, not text"}
	}
	return read, info, err
}

func onDisk(root *os.Root, path string) (string, string, fs.FileInfo, error) {
	read, info, err := readTextFile(root, path)
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeNotFound {
		return "", absent, nil, nil
	}
	if err != nil {
		return "", "", info, err
	}
	return read.Text, read.Version, info, nil
}

func (d *document) apply(edits []Edit, origin string) error {
	path, _ := filepath.Rel(d.tree.root, d.key)
	text, applied, err := splice(fmt.Sprintf("%s at version %d", path, d.version), d.text, edits)
	if err != nil {
		return err
	}
	d.text, d.Dirty = text, text != d.base
	d.version++
	d.tree.writes.Add(1)
	d.Origin = origin
	s := step{version: d.version, origin: origin, edits: applied}
	for _, edit := range applied {
		s.size += len(edit.Text)
	}
	d.steps = append(d.steps, s)
	d.kept += s.size
	for len(d.steps) > 0 && (len(d.steps) > keptSteps || d.kept > keptBytes) {
		d.kept -= d.steps[0].size
		d.steps = d.steps[1:]
	}
	d.wake()
	return nil
}

// replacing returns the edit that turns text into next, of only the lines from
// the first that differs to the last, or none when they are the same.
func replacing(text, next string) []Edit {
	if text == next {
		return nil
	}
	short := min(len(text), len(next))
	same := 0
	for same < short && text[same] == next[same] {
		same++
	}
	start := strings.LastIndexByte(text[:same], '\n') + 1
	tail := 0
	for tail < short-start && text[len(text)-1-tail] == next[len(next)-1-tail] {
		tail++
	}
	end := len(text)
	if line := strings.IndexByte(text[len(text)-tail:], '\n'); line >= 0 {
		end += line + 1 - tail
	}
	from := Position{Line: strings.Count(text[:start], "\n")}
	to := Position{Line: from.Line + strings.Count(text[start:end], "\n")}
	if end == len(text) {
		to.Character = end - strings.LastIndexByte(text, '\n') - 1
	}
	return []Edit{{Range: &Span{Start: from, End: to}, Text: next[start : len(next)-len(text)+end]}}
}

func splice(name, text string, edits []Edit) (string, []Edit, error) {
	applied := make([]Edit, len(edits))
	for i, edit := range edits {
		start, end := 0, len(text)
		if edit.Range != nil {
			var from, to Position
			start, from = offset(text, edit.Range.Start)
			end, to = offset(text, edit.Range.End)
			if start < 0 || end < start {
				return "", nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has no span from line %d to line %d", name, edit.Range.Start.Line, edit.Range.End.Line)}
			}
			edit.Range = &Span{Start: from, End: to}
		}
		if len(text)-(end-start)+len(edit.Text) > contentLimit {
			return "", nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be over %d MB, the most a document holds; nothing was changed", name, contentLimit>>20)}
		}
		text = text[:start] + edit.Text + text[end:]
		applied[i] = edit
	}
	return text, applied, nil
}

// since is what a follower that holds held has to be told, and what it holds
// after that. It names the file by its path in folder.
func (d *document) since(held Opened, folder string) ([]Opened, Opened, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	now := Opened{ID: d.name, Version: d.version, Path: held.Path, Base: new(d.base), docState: d.docState}
	if path, err := filepath.Rel(folder, d.where); err == nil {
		now.Path = path
	}
	var events []Opened
	steps, ok := d.stepsAfter(held.Version)
	switch {
	case d.version == held.Version:
		if held.docState == d.docState && held.Path == now.Path && held.ID == now.ID {
			return nil, held, d.woken
		}
		events = []Opened{{Version: d.version, From: d.version, docState: d.docState}}
	case !ok:
		events = []Opened{{Version: d.version, Text: d.text, Restored: slices.Clone(d.restored), Kept: d.began, docState: d.docState}}
	}
	for _, s := range steps {
		if n := len(events); n > 0 && events[n-1].Origin == s.origin {
			events[n-1].Version = s.version
			events[n-1].Edits = append(events[n-1].Edits, s.edits...)
			continue
		}
		from := held.Version
		if n := len(events); n > 0 {
			from = events[n-1].Version
		}
		state := d.docState
		state.Origin = s.origin
		events = append(events, Opened{Version: s.version, From: from, Edits: slices.Clone(s.edits), docState: state})
	}
	last := &events[len(events)-1]
	if now.Path != held.Path {
		last.Path = now.Path
	}
	if now.ID != held.ID {
		last.ID = now.ID
	}
	if d.Dirty && (held.Base == nil || *held.Base != d.base) {
		last.Base = now.Base
	}
	return events, now, d.woken
}

func (d *document) stepsAfter(version int) ([]step, bool) {
	first := slices.IndexFunc(d.steps, func(s step) bool { return s.version > version })
	if first < 0 || d.steps[first].version != version+1 {
		return nil, false
	}
	return d.steps[first:], true
}

func offset(text string, at Position) (int, Position) {
	if at.Line < 0 || at.Character < 0 {
		return -1, at
	}
	start := 0
	for range at.Line {
		next := strings.IndexByte(text[start:], '\n')
		if next < 0 {
			return -1, at
		}
		start += next + 1
	}
	line := text[start:]
	if end := strings.IndexByte(line, '\n'); end >= 0 {
		line = strings.TrimSuffix(line[:end], "\r")
	}
	i, counted := 0, 0
	for ; counted < at.Character && i < len(line); counted++ {
		r, size := utf8.DecodeRuneInString(line[i:])
		i += size
		if r > 0xFFFF {
			counted++
		}
	}
	return start + i, Position{Line: at.Line, Character: counted}
}

func (d *document) setBase(base, made string, seen fs.FileInfo) {
	d.base, d.made, d.seen = base, made, seen
	d.docState = docState{Origin: d.Origin, Disk: made, Dirty: d.text != base}
	d.letGo()
}

func (d *document) wake() {
	close(d.woken)
	d.woken = make(chan struct{})
}

// Documents has every document under a folder, by its path in it, with when a
// client last changed its text: never, when it holds what the disk last gave
// it. The channel is closed when one opens or closes.
func (w *Workspace) Documents(folder string) (map[string]time.Time, <-chan struct{}) {
	w.mu.Lock()
	defer w.mu.Unlock()
	typed := map[string]time.Time{}
	for file, doc := range w.documents {
		rel, err := filepath.Rel(folder, file)
		if err != nil || !filepath.IsLocal(rel) {
			continue
		}
		doc.mu.Lock()
		typed[rel] = doc.typed
		if doc.Origin == "disk" {
			typed[rel] = time.Time{}
		}
		doc.mu.Unlock()
	}
	return typed, w.documented
}

func (w *Workspace) wakeDocuments() {
	close(w.documented)
	w.documented = make(chan struct{})
}

func (w *Workspace) Open(folder string) []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	var open []string
	for file := range w.documents {
		if rel, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(rel) {
			open = append(open, rel)
		}
	}
	return open
}

// moved has the document of a file that moved, or of each file in a folder that
// did, go along with it: its id, its unsaved text, and whoever follows it. At a
// path that has unsaved text of its own, as of a file that was deleted, that
// text and its id stay, and so does the document of the file that came there.
func (w *Workspace) moved(from, to string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	unsaved := map[string]bool{}
	for file, doc := range w.documents {
		doc.mu.Lock()
		unsaved[file] = doc.Dirty
		doc.mu.Unlock()
	}
	goes := func(file string) (string, bool) {
		inside, ok := within(from, file)
		there := filepath.Join(to, inside)
		return there, ok && !unsaved[there]
	}
	maps.DeleteFunc(w.went, func(was, _ string) bool {
		_, back := within(to, was)
		return back
	})
	for was, now := range w.went {
		if there, ok := goes(now); ok {
			w.went[was] = there
		}
	}
	names := maps.Clone(w.names)
	maps.DeleteFunc(w.names, func(file, _ string) bool {
		if _, ok := goes(file); ok {
			return true
		}
		if _, there := within(to, file); !there || unsaved[file] {
			return false
		}
		_, err := os.Lstat(file)
		return err == nil
	})
	for file, name := range names {
		if there, ok := goes(file); ok {
			w.names[there] = name
		}
	}
	docs := slices.Collect(maps.Values(w.documents))
	for _, doc := range docs {
		if there, ok := goes(doc.where); ok && there == doc.key {
			doc.mu.Lock()
			doc.where = there
			doc.wake()
			doc.mu.Unlock()
		}
	}
	for _, doc := range docs {
		if there, ok := goes(doc.where); ok {
			doc.mu.Lock()
			w.take(doc, there)
			doc.mu.Unlock()
		}
	}
	for file, doc := range w.documents {
		_, was := within(from, file)
		_, there := within(to, file)
		if !was && !there || doc.left() {
			continue
		}
		doc.mu.Lock()
		doc.name = w.name(file)
		doc.wake()
		doc.mu.Unlock()
		// The text goes with the id, so it isn't left for the next look.
		root, err := os.OpenRoot(doc.tree.root)
		if err != nil {
			continue
		}
		_ = doc.look(doc.tree.root, root)
		_ = root.Close()
	}
}

func textVersion(text string) string {
	sum := sha256.Sum256([]byte(text))
	return version(sum[:])
}

func within(folder, file string) (string, bool) {
	inside, err := filepath.Rel(folder, file)
	return inside, err == nil && filepath.IsLocal(inside)
}

// take has a document go along with its file to where, which has no other
// unsaved text. The caller holds w.mu and doc.mu.
func (w *Workspace) take(doc *document, where string) {
	w.went[doc.key] = where
	doc.where = where
	if there := w.documents[where]; doc.Dirty && (there == nil || there.left()) {
		delete(w.documents, doc.key)
		doc.key, w.documents[where] = where, doc
		w.wakeDocuments()
	} else if doc.Dirty {
		there.receive(doc)
		doc.base, doc.made, doc.Dirty, doc.Conflict = doc.text, "", false, false
		if doc.followers == 0 {
			w.forget(doc)
			return
		}
	}
	doc.wake()
}

// receive takes over the unsaved text of a document whose file came to this
// one's path. It fits here, since it did there.
func (d *document) receive(from *document) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.letGo()
	d.store, d.began, from.store = from.store, from.began, ""
	_ = d.apply(replacing(d.text, from.text), from.Origin)
	d.base, d.made, d.seen, d.typed = from.base, from.made, nil, from.typed
	d.restored, d.name = append(d.restored, from.restored...), from.name
	d.Disk, d.Dirty, d.Conflict = from.Disk, true, from.Conflict
}

func (w *Workspace) Unsaved() []string {
	w.mu.Lock()
	open := slices.Collect(maps.Values(w.documents))
	w.mu.Unlock()
	unsaved := []string{}
	for _, doc := range open {
		doc.mu.Lock()
		if doc.Dirty {
			unsaved = append(unsaved, doc.key)
		}
		doc.mu.Unlock()
	}
	slices.Sort(unsaved)
	return unsaved
}

type Shared struct {
	Text    string
	Version string
	// Unsaved says a document holds a text its file doesn't.
	Unsaved bool
	Edits   []Edit
	Changed <-chan struct{}
}

func (w *Workspace) Text(folder, path, since string) (Shared, error) {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return Shared{}, err
	}
	defer done()
	changed := t.wait()
	if doc := w.loaded(t.root, path); doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()
		shared := Shared{Text: doc.text, Version: doc.versionName(), Unsaved: doc.Dirty, Changed: doc.woken}
		if was, ok := strings.CutPrefix(since, fmt.Sprintf("document %d.", doc.id)); ok {
			if version, err := strconv.Atoi(was); err == nil {
				steps, _ := doc.stepsAfter(version)
				for _, s := range steps {
					shared.Edits = append(shared.Edits, s.edits...)
				}
			}
		}
		return shared, nil
	}
	text, ver, _, err := onDisk(root, path)
	return Shared{Text: text, Version: ver, Changed: changed}, err
}

// Disk names the text a file holds on disk, as documents.open does in disk.
func (w *Workspace) Disk(folder, path string) (string, error) {
	root, err := rooted(folder)
	if err != nil {
		return "", err
	}
	defer root.Close()
	_, name, _, err := onDisk(root, path)
	return name, err
}

func (w *Workspace) ReadText(folder, path string) (string, error) {
	root, err := rooted(folder)
	if err != nil {
		return "", err
	}
	defer root.Close()
	read, _, err := readTextFile(root, path)
	return read.Text, err
}
