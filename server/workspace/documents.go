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
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/abs"
	"github.com/interfaces-lab/nyte/server/api"
)

type changeParams struct {
	api.Object
	Folder  abs.Path `json:"folder"`
	Path    string   `json:"path"`
	Version int      `json:"version"`
	Changes []Edit   `json:"changes"`
	Origin  string   `json:"origin,omitzero"`
}

type saveParams struct {
	api.Object
	Folder    abs.Path `json:"folder"`
	Path      string   `json:"path"`
	Overwrite bool     `json:"overwrite,omitzero"`
}

type reloadParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Path   string   `json:"path"`
	Merge  bool     `json:"merge,omitzero"`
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
	Text     string `json:"text"`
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
	key, path          string
	tree               *tree
	mu                 sync.Mutex
	text, base, disk   string
	dirty, conflict    bool
	version, followers int
	origin             string
	seen               fs.FileInfo
	woken              chan struct{}
}

func (w *Workspace) document(folder, path string) (*document, *os.Root, func(), error) {
	t, root, closeOpened, err := w.opened(folder)
	if err != nil {
		return nil, nil, nil, err
	}
	file := filepath.Join(t.root, path)
	w.mu.Lock()
	doc := w.documents[file]
	if doc == nil || !filepath.IsLocal(path) {
		// Read the file outside the lock, which every folder shares. onDisk
		// refuses a path that leads out of the folder.
		w.mu.Unlock()
		text, ver, seen, err := onDisk(root, path)
		if err != nil {
			closeOpened()
			return nil, nil, nil, err
		}
		read := &document{
			key: file, path: path, tree: t, text: text, base: text, disk: ver,
			version: 1, seen: seen, woken: make(chan struct{}),
		}
		w.mu.Lock()
		if doc = w.documents[file]; doc == nil {
			doc, w.documents[file] = read, read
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
	return doc, root, func() {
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
	if !doc.dirty {
		delete(w.documents, doc.key)
		close(doc.woken)
		w.left(&doc.tree.lease, func() { w.unwatch(doc.tree) })
	}
	doc.mu.Unlock()
}

func withDoc[T any](w *Workspace, folder, path string, fn func(*document, *os.Root) (T, error)) (T, error) {
	doc, root, done, err := w.document(folder, path)
	if err != nil {
		var zero T
		return zero, err
	}
	defer done()
	doc.mu.Lock()
	defer doc.mu.Unlock()
	return fn(doc, root)
}

func (w *Workspace) loaded(folder, path string) *document {
	if !filepath.IsLocal(path) {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.documents[filepath.Join(folder, path)]
}

func (w *Workspace) readDocument(_ context.Context, _ api.Owner, p pathParams) (Revision, error) {
	root, err := rooted(string(p.Folder))
	if err != nil {
		return Revision{}, err
	}
	defer root.Close()
	if doc := w.loaded(string(p.Folder), p.Path); doc != nil {
		revision, _ := doc.snapshot()
		return revision, nil
	}
	text, ver, _, err := onDisk(root, p.Path)
	return Revision{Version: 1, Text: text, Disk: ver}, err
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p pathParams, emit func(Revision) error) (api.None, error) {
	doc, root, done, err := w.document(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	defer done()
	var sent Revision
	var disk <-chan struct{}
	for checkDisk := true; ; {
		if checkDisk {
			disk = doc.tree.wait()
			doc.mu.Lock()
			var lookErr error
			if info, statErr := root.Stat(doc.path); statErr != nil || !sameStat(info, doc.seen) {
				var text, ver string
				if text, ver, info, lookErr = onDisk(root, doc.path); lookErr == nil {
					doc.seen = info
					switch {
					case ver == doc.disk:
					case ver == absent:
						doc.setBase("", absent, nil)
						doc.wake()
					case doc.dirty:
						doc.conflict = true
						doc.wake()
					default:
						if lookErr = doc.apply([]Edit{{Text: text}}, "disk"); lookErr == nil {
							doc.base, doc.disk, doc.dirty = text, ver, false
						}
					}
				}
			}
			doc.mu.Unlock()
			if lookErr != nil {
				return api.None{}, lookErr
			}
			checkDisk = false
		}
		revision, changed := doc.snapshot()
		if revision.Version != sent.Version || revision.Disk != sent.Disk || revision.Dirty != sent.Dirty || revision.Conflict != sent.Conflict {
			if emitErr := emit(revision); emitErr != nil {
				return api.None{}, emitErr
			}
			sent = revision
		}
		select {
		case <-changed:
		case <-disk:
			if waitErr := sleepCtx(ctx, settleFor); waitErr != nil {
				return api.None{}, waitErr
			}
			checkDisk = true
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (w *Workspace) changeDocument(_ context.Context, _ api.Owner, p changeParams) (revised, error) {
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, _ *os.Root) (revised, error) {
		if p.Version != doc.version {
			return revised{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; apply the changes you were sent and make the change again", p.Path, doc.version, p.Version)}
		}
		if err := doc.apply(p.Changes, p.Origin); err != nil {
			return revised{}, err
		}
		return revised{Version: doc.version}, nil
	})
}

func (w *Workspace) saveDocument(ctx context.Context, _ api.Owner, p saveParams) (wrote, error) {
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, root *os.Root) (wrote, error) {
		expect := doc.disk
		if p.Overwrite {
			expect = ""
		}
		text := doc.text
		saved, err := w.store(ctx, doc.tree, root, doc.path, expect, strings.NewReader(text))
		if err != nil {
			if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeConflict {
				doc.conflict = true
				doc.wake()
			}
			return wrote{}, err
		}
		doc.base, doc.disk, doc.seen, doc.conflict, doc.dirty = text, saved.Version, nil, false, false
		doc.wake()
		return saved, nil
	})
}

func (w *Workspace) reloadDocument(ctx context.Context, _ api.Owner, p reloadParams) (revised, error) {
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, root *os.Root) (revised, error) {
		theirs, ver, info, err := onDisk(root, doc.path)
		if err != nil {
			return revised{}, err
		}
		text, origin := theirs, "disk"
		if p.Merge && doc.dirty {
			dir, tmpErr := os.MkdirTemp("", "nyte-merge-")
			if tmpErr != nil {
				return revised{}, tmpErr
			}
			defer os.RemoveAll(dir)
			for name, body := range map[string]string{"unsaved": doc.text, "base": doc.base, "disk": theirs} {
				if writeErr := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); writeErr != nil {
					return revised{}, writeErr
				}
			}
			merged, mergeErr := ask(ctx, dir, nil, nil, "merge-file", "--stdout", "unsaved", "base", "disk")
			if failed, ok := errors.AsType[*gitError](mergeErr); ok && failed.code < 127 {
				mergeErr = nil
			}
			if mergeErr != nil {
				return revised{}, mergeErr
			}
			text, origin = string(merged), "merge"
		}
		if applyErr := doc.apply([]Edit{{Text: text}}, origin); applyErr != nil {
			return revised{}, applyErr
		}
		doc.conflict = false
		if origin == "disk" {
			doc.base, doc.disk, doc.seen, doc.dirty = theirs, ver, info, false
		} else {
			doc.setBase(theirs, ver, info)
		}
		return revised{Version: doc.version}, nil
	})
}

func readTextFile(root *os.Root, path string) (Content, fs.FileInfo, error) {
	var p readParams
	p.Path = path
	read, info, err := p.read(root)
	if err == nil && (read.Binary || read.Limit > 0) {
		return Content{}, nil, &api.Error{Code: api.CodeBadRequest, Message: path + " is not text a document can hold: it is binary, or over the limit"}
	}
	return read, info, err
}

func onDisk(root *os.Root, path string) (string, string, fs.FileInfo, error) {
	read, info, err := readTextFile(root, path)
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeNotFound {
		return "", absent, nil, nil
	}
	return read.Text, read.Version, info, err
}

func (d *document) apply(edits []Edit, origin string) error {
	text := d.text
	for _, edit := range edits {
		start, end := 0, len(text)
		if edit.Range != nil {
			start, end = offset(text, edit.Range.Start), offset(text, edit.Range.End)
			if start < 0 || end < start {
				return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has no span from line %d to line %d at version %d", d.path, edit.Range.Start.Line, edit.Range.End.Line, d.version)}
			}
		}
		if len(text)-(end-start)+len(edit.Text) > contentLimit {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be over %d bytes, the most a document holds; nothing was changed", d.path, contentLimit)}
		}
		text = text[:start] + edit.Text + text[end:]
	}
	d.text, d.dirty = text, text != d.base
	d.version++
	d.origin = origin
	d.wake()
	return nil
}

// offset is where a position falls in text: a line counted from 0 and a
// character counted in UTF-16 units, held to the end of its line.
func offset(text string, at Position) int {
	if at.Line < 0 {
		return -1
	}
	start := 0
	for range at.Line {
		next := strings.IndexByte(text[start:], '\n')
		if next < 0 {
			return -1
		}
		start += next + 1
	}
	line := text[start:]
	if end := strings.IndexByte(line, '\n'); end >= 0 {
		line = line[:end]
	}
	i := 0
	for counted := 0; counted < at.Character && i < len(line); counted++ {
		r, size := utf8.DecodeRuneInString(line[i:])
		i += size
		if r > 0xFFFF {
			counted++
		}
	}
	return start + i
}

func (d *document) setBase(base, disk string, seen fs.FileInfo) {
	d.base, d.disk, d.seen, d.dirty = base, disk, seen, d.text != base
}

func (d *document) wake() {
	close(d.woken)
	d.woken = make(chan struct{})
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

func (w *Workspace) Text(folder, path string) (string, string, <-chan struct{}, error) {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return "", "", nil, err
	}
	defer done()
	changed := t.wait()
	if doc := w.loaded(t.root, path); doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()
		return doc.text, "document " + strconv.Itoa(doc.version), doc.woken, nil
	}
	text, ver, _, err := onDisk(root, path)
	return text, ver, changed, err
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

func (d *document) snapshot() (Revision, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return Revision{Version: d.version, Text: d.text, Origin: d.origin, Disk: d.disk, Dirty: d.dirty, Conflict: d.conflict}, d.woken
}
