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

type document struct {
	folder, path string

	tree *tree

	mu      sync.Mutex
	text    string
	version int

	changes []change

	base, disk string
	seen       fs.FileInfo
	conflict   bool

	followers int
	woken     chan struct{}
}

type change struct {
	edits  []Edit
	origin string
}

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

func (w *Workspace) release(doc *document) {
	w.mu.Lock()
	defer w.mu.Unlock()

	doc.followers--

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

func (w *Workspace) Text(folder, path string) (text, version string, changed <-chan struct{}, err error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return "", "", nil, err
	}

	defer root.Close()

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

func (w *Workspace) ReadText(folder, path string) (string, error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return "", err
	}

	defer root.Close()

	w.mu.Lock()
	doc := w.documents[filepath.Join(t.root, path)]
	w.mu.Unlock()

	if doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()

		return doc.text, nil
	}

	read, err := readContent(root, path, readText)
	if err != nil {
		return "", err
	}

	if read.Binary || read.Limit > 0 {
		return "", &api.Error{Code: api.CodeBadRequest, Message: path + " is not text a document can hold: it is binary, or over the limit"}
	}

	return read.Text, nil
}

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

	merged, err := ask(ctx, dir, nil, nil, "merge-file", "--stdout", "unsaved", "base", "disk")
	if failed, ok := errors.AsType[*gitError](err); ok && failed.code < 127 {
		err = nil
	}

	return string(merged), err
}
