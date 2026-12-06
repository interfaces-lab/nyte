package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

// documentLog is how many changes a document keeps for the followers that
// haven't been sent them yet. One further behind is sent the whole text.
const documentLog = 256

type changeParams struct {
	api.Object

	Folder  string `json:"folder"`
	Path    string `json:"path"`
	Version int    `json:"version"`
	Changes []Edit `json:"changes"`
	Origin  string `json:"origin,omitzero"`
}

type saveParams struct {
	api.Object

	Folder    string `json:"folder"`
	Path      string `json:"path"`
	Overwrite bool   `json:"overwrite,omitzero"`
}

type reloadParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
	Merge  bool   `json:"merge,omitzero"`
}

// Position is a place in a document as an editor and a language server
// count it: lines from 0, and UTF-16 units into the line.
type Position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

// Span is the text between two positions.
type Span struct {
	Start Position `json:"start"`
	End   Position `json:"end"`
}

// Edit replaces a span of a document with text, or the whole document when
// it names no span. It is the change the Language Server Protocol sends, so
// one goes to a language server as it came.
type Edit struct {
	Range *Span  `json:"range,omitzero"`
	Text  string `json:"text"`
}

// Revision brings a follower of a document up to date. A snapshot has the
// whole text; any other has the changes that make its version from the one
// before, and who made them. Disk is the version of the file the document
// was read from or last saved as, absent when there is no file. Dirty says
// the text differs from that file, and Conflict that the file has changed
// under unsaved text.
type Revision struct {
	api.Object

	Version  int    `json:"version"`
	Snapshot bool   `json:"snapshot,omitzero"`
	Text     string `json:"text,omitzero"`
	Changes  []Edit `json:"changes,omitzero"`
	Origin   string `json:"origin,omitzero"`
	Disk     string `json:"disk"`
	Dirty    bool   `json:"dirty,omitzero"`
	Conflict bool   `json:"conflict,omitzero"`
}

type revised struct {
	api.Object

	Version int `json:"version"`
}

// document is the text of one file as its editors share it. The server is
// the only writer: a change is taken only at the latest version, so every
// follower applies the same changes in the same order.
type document struct {
	folder, path string

	// tree is the folder's, told of every change so that whoever waits on
	// the folder hears of unsaved text too.
	tree *tree

	mu      sync.Mutex
	text    string
	version int

	// changes are the latest, oldest first; the first made version
	// version-len(changes)+1.
	changes []change

	// base is the file's text as the document last read or saved it, disk
	// its version, and seen the file then, so a look at an unchanged file
	// costs a stat.
	base, disk string
	seen       fs.FileInfo
	conflict   bool

	// followers counts the open documents.open calls, guarded by the
	// workspace's lock. woken closes when the document changes.
	followers int
	woken     chan struct{}
}

type change struct {
	edits  []Edit
	origin string
}

// document finds the document of a file, reading the file the first time.
// The caller follows it until release.
func (w *Workspace) document(folder, path string) (*document, *tree, error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return nil, nil, err
	}

	defer root.Close()

	w.mu.Lock()
	defer w.mu.Unlock()

	file := filepath.Join(t.root, path)

	doc, ok := w.documents[file]
	if !ok {
		text, version, seen, err := onDisk(root, path)
		if err != nil {
			return nil, nil, err
		}

		doc = &document{folder: t.root, path: path, tree: t, text: text, version: 1, base: text, disk: version, seen: seen, woken: make(chan struct{})}
		w.documents[file] = doc
	}

	doc.followers++

	return doc, t, nil
}

// release ends a follower's hold. A document nobody follows is kept only
// while it holds unsaved text.
func (w *Workspace) release(doc *document) {
	w.mu.Lock()
	defer w.mu.Unlock()

	doc.followers--

	// Nobody can change a document they don't follow, so this is the last
	// word on whether it is unsaved.
	if doc.followers == 0 && !doc.unsaved() {
		delete(w.documents, filepath.Join(doc.folder, doc.path))
	}
}

func (d *document) unsaved() bool {
	d.mu.Lock()
	defer d.mu.Unlock()

	return d.text != d.base
}

func (w *Workspace) readDocument(_ context.Context, _ api.Owner, p pathParams) (Revision, error) {
	doc, _, err := w.document(p.Folder, p.Path)
	if err != nil {
		return Revision{}, err
	}

	defer w.release(doc)

	revisions, _ := doc.since(0)

	return revisions[0], nil
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p pathParams, emit func(Revision) error) (api.None, error) {
	doc, t, err := w.document(p.Folder, p.Path)
	if err != nil {
		return api.None{}, err
	}

	defer w.release(doc)

	root, err := rooted(doc.folder)
	if err != nil {
		return api.None{}, err
	}

	defer root.Close()

	// sent is the last revision the follower was sent.
	var sent Revision

	for {
		disk := t.wait()

		doc.mu.Lock()
		err := doc.look(root)
		doc.mu.Unlock()

		if err != nil {
			return api.None{}, err
		}

		revisions, changed := doc.since(sent.Version)

		for _, revision := range revisions {
			if revision.Version == sent.Version && revision.Disk == sent.Disk && revision.Dirty == sent.Dirty && revision.Conflict == sent.Conflict {
				continue
			}

			if err := emit(revision); err != nil {
				return api.None{}, err
			}

			sent = revision
		}

		select {
		case <-changed:
			continue
		case <-disk:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}

		select {
		case <-time.After(settleFor):
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (w *Workspace) changeDocument(_ context.Context, _ api.Owner, p changeParams) (revised, error) {
	doc, _, err := w.document(p.Folder, p.Path)
	if err != nil {
		return revised{}, err
	}

	defer w.release(doc)

	doc.mu.Lock()
	defer doc.mu.Unlock()

	if p.Version != doc.version {
		return revised{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; apply the changes you were sent and make the change again", p.Path, doc.version, p.Version)}
	}

	if err := doc.apply(p.Changes, p.Origin); err != nil {
		return revised{}, err
	}

	return revised{Version: doc.version}, nil
}

func (w *Workspace) saveDocument(ctx context.Context, _ api.Owner, p saveParams) (wrote, error) {
	doc, t, err := w.document(p.Folder, p.Path)
	if err != nil {
		return wrote{}, err
	}

	defer w.release(doc)

	root, err := rooted(doc.folder)
	if err != nil {
		return wrote{}, err
	}

	defer root.Close()

	doc.mu.Lock()
	defer doc.mu.Unlock()

	expect := doc.disk
	if p.Overwrite {
		expect = ""
	}

	saved, err := w.store(ctx, t, root, doc.path, expect, strings.NewReader(doc.text))
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeConflict {
		doc.conflict = true
		doc.wake()
	}

	if err != nil {
		return wrote{}, err
	}

	// seen is dropped, so the next look reads the file once and finds it
	// is the one just written.
	doc.base, doc.disk, doc.seen, doc.conflict = doc.text, saved.Version, nil, false
	doc.wake()

	return saved, nil
}

func (w *Workspace) reloadDocument(ctx context.Context, _ api.Owner, p reloadParams) (revised, error) {
	doc, _, err := w.document(p.Folder, p.Path)
	if err != nil {
		return revised{}, err
	}

	defer w.release(doc)

	root, err := rooted(doc.folder)
	if err != nil {
		return revised{}, err
	}

	defer root.Close()

	doc.mu.Lock()
	defer doc.mu.Unlock()

	theirs, version, info, err := onDisk(root, doc.path)
	if err != nil {
		return revised{}, err
	}

	text, origin := theirs, "disk"

	if p.Merge && doc.text != doc.base {
		if text, err = merge(ctx, doc.text, doc.base, theirs); err != nil {
			return revised{}, err
		}

		origin = "merge"
	}

	doc.base, doc.disk, doc.seen, doc.conflict = theirs, version, info, false

	if err := doc.apply([]Edit{{Text: text}}, origin); err != nil {
		return revised{}, err
	}

	return revised{Version: doc.version}, nil
}

// look reads the file again if it changed since the document last saw it.
// A document with no unsaved text takes the file's, as a change from disk.
// One with unsaved text keeps it and says there is a conflict. A document
// whose file is gone keeps its text.
func (d *document) look(root *os.Root) error {
	if info, err := root.Stat(d.path); err == nil && d.seen != nil && info.Size() == d.seen.Size() && info.ModTime().Equal(d.seen.ModTime()) {
		return nil
	}

	text, version, info, err := onDisk(root, d.path)
	if err != nil {
		return err
	}

	d.seen = info

	if version == d.disk {
		return nil
	}

	switch {
	case version == absent:
		// The file is gone and its text is still here, unsaved now.
		d.base, d.disk = "", absent
		d.wake()

		return nil
	case d.text != d.base:
		d.conflict = true
		d.wake()

		return nil
	}

	d.base, d.disk = text, version

	return d.apply([]Edit{{Text: text}}, "disk")
}

// onDisk reads a file as a document's text. No file is an empty text with
// the version absent. A file that isn't text, or is too large to edit, is
// refused.
func onDisk(root *os.Root, path string) (text, version string, info fs.FileInfo, err error) {
	info, err = root.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", absent, nil, nil
	}

	if err != nil {
		return "", "", nil, refusal(err, path)
	}

	read, err := readContent(root, path, readText)
	if err != nil {
		return "", "", nil, err
	}

	if read.Binary || read.Limit > 0 {
		return "", "", nil, &api.Error{Code: api.CodeBadRequest, Message: path + " is not text a document can hold: it is binary, or over the limit"}
	}

	return read.Text, read.Version, info, nil
}

// apply makes the next version with some edits and tells the followers.
func (d *document) apply(edits []Edit, origin string) error {
	text := d.text

	for _, edit := range edits {
		if edit.Range == nil {
			text = edit.Text

			continue
		}

		start, end := offset(text, edit.Range.Start), offset(text, edit.Range.End)
		if start < 0 || end < start {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has no span from line %d to line %d at version %d", d.path, edit.Range.Start.Line, edit.Range.End.Line, d.version)}
		}

		text = text[:start] + edit.Text + text[end:]
	}

	d.text = text
	d.version++
	d.changes = append(d.changes, change{edits: edits, origin: origin})
	if over := len(d.changes) - documentLog; over > 0 {
		copy(d.changes, d.changes[over:])
		clear(d.changes[documentLog:])
		d.changes = d.changes[:documentLog]
	}
	d.wake()

	return nil
}

func (d *document) wake() {
	close(d.woken)
	d.woken = make(chan struct{})

	d.tree.stir()
}

// Open lists the files in a folder that have a document open, by their
// paths in it. A language server is shown each of them, because any may
// hold text its file doesn't.
func (w *Workspace) Open(folder string) []string {
	w.mu.Lock()
	defer w.mu.Unlock()

	var open []string

	for file := range w.documents {
		if path, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(path) {
			open = append(open, path)
		}
	}

	return open
}

// Text is a file's text as its editors share it: the open document's, with
// its unsaved changes, or else the file's. version names that text, and is
// another whenever the text is. changed closes when the text may be
// another. It is what a language server is shown.
func (w *Workspace) Text(folder, path string) (text, version string, changed <-chan struct{}, err error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return "", "", nil, err
	}

	defer root.Close()

	// The channel is taken before the text is read, so a change between the
	// two still closes it.
	changed = t.wait()

	w.mu.Lock()
	doc := w.documents[filepath.Join(t.root, path)]
	w.mu.Unlock()

	if doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()

		return doc.text, "document " + strconv.Itoa(doc.version), changed, nil
	}

	text, version, _, err = onDisk(root, path)

	return text, version, changed, err
}

// since lists what a follower that was sent a version needs to be at the
// latest: the changes after it, or the whole text when the document no
// longer keeps them, or one revision with the state alone. The channel
// closes when there is more.
func (d *document) since(version int) ([]Revision, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()

	now := Revision{Version: d.version, Disk: d.disk, Dirty: d.text != d.base, Conflict: d.conflict}
	missed := d.version - version

	if version == 0 || missed > len(d.changes) {
		now.Snapshot, now.Text = true, d.text

		return []Revision{now}, d.woken
	}

	if missed == 0 {
		return []Revision{now}, d.woken
	}

	revisions := make([]Revision, 0, missed)

	for i, made := range d.changes[len(d.changes)-missed:] {
		revision := now
		revision.Version, revision.Changes, revision.Origin = version+i+1, made.edits, made.origin
		revisions = append(revisions, revision)
	}

	return revisions, d.woken
}

// offset finds a position in text, in bytes, or -1 when the text has no
// such line. A character past the end of its line is the end of the line,
// as the Language Server Protocol reads it.
func offset(text string, at Position) int {
	i := 0

	for range at.Line {
		end := strings.IndexByte(text[i:], '\n')
		if end < 0 {
			return -1
		}

		i += end + 1
	}

	for counted := 0; counted < at.Character && i < len(text) && text[i] != '\n'; {
		r, size := utf8.DecodeRuneInString(text[i:])
		if r > 0xFFFF {
			counted += 2
		} else {
			counted++
		}

		i += size
	}

	return i
}

// merge puts the changes two texts made to a third into one text, as git
// merge-file does: where both changed the same lines, both are kept between
// conflict markers.
func merge(ctx context.Context, ours, base, theirs string) (string, error) {
	dir, err := os.MkdirTemp("", "nyte-merge-")
	if err != nil {
		return "", err
	}

	defer os.RemoveAll(dir)

	for name, text := range map[string]string{"unsaved": ours, "base": base, "disk": theirs} {
		err = os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600)
		if err != nil {
			return "", err
		}
	}

	// git exits with the number of conflicts it left in the text.
	merged, err := ask(ctx, dir, nil, nil, "merge-file", "--stdout", "unsaved", "base", "disk")
	if failed, ok := errors.AsType[*gitFailed](err); ok && failed.code < 127 {
		err = nil
	}

	return string(merged), err
}
