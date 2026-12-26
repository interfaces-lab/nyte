package workspace

import (
	"context"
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
	Version int      `json:"version"`
	Changes []Edit   `json:"changes"`
	Origin  string   `json:"origin,omitzero"`
	Base    *string  `json:"base,omitzero" jsonschema:"the text of the file that the unsaved text was made from, to send with text another server held. The document is in conflict when its file holds another text now"`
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
	Version int    `json:"version"`
	Text    string `json:"text"`
	docState
}

type Opened struct {
	api.Object
	Version int     `json:"version"`
	Text    string  `json:"text,omitzero" jsonschema:"the whole text, when from is absent"`
	From    int     `json:"from,omitzero" jsonschema:"the version of the event before, which edits start from; absent when text is the whole text"`
	Edits   []Edit  `json:"edits,omitzero" jsonschema:"the edits that turn the text at version from into the text at version, applied in order as documents.change applies changes"`
	Path    string  `json:"path,omitzero" jsonschema:"where the file is now, relative to folder, once files.move took it from the path it was opened at"`
	Base    *string `json:"base,omitzero" jsonschema:"the text of the file that unsaved text was made from, when the events so far don't tell it"`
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
)

type revised struct {
	api.Object
	Version int `json:"version"`
}

var documentIDs atomic.Uint64

// A document's base is the text of the file its unsaved text was made from,
// and made names that text. The file itself may hold another by now.
type document struct {
	id        uint64
	key, path string
	tree      *tree
	mu        sync.Mutex
	docState
	text, base, made   string
	version, followers int
	steps              []step
	kept               int
	seen               fs.FileInfo
	woken              chan struct{}
	// typed is when a client last changed the text.
	typed time.Time
}

// place is a document's file as the folder of a call reaches it.
type place struct {
	tree *tree
	root *os.Root
	path string
}

func (w *Workspace) document(folder, path string) (*document, place, func(), error) {
	t, root, closeOpened, err := w.opened(folder)
	if err != nil {
		return nil, place{}, nil, err
	}
	file := filepath.Join(t.root, path)
	w.mu.Lock()
	doc := w.documents[file]
	if doc == nil || !filepath.IsLocal(path) {
		w.mu.Unlock()
		text, ver, seen, err := onDisk(root, path)
		if err != nil {
			closeOpened()
			return nil, place{}, nil, err
		}
		read := &document{
			id: documentIDs.Add(1), key: file, path: path, tree: t, text: text, base: text, made: ver,
			docState: docState{Disk: ver}, version: 1, seen: seen, woken: make(chan struct{}),
		}
		w.mu.Lock()
		if doc = w.documents[file]; doc == nil {
			doc, w.documents[file] = read, read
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
		delete(w.documents, doc.key)
		w.wakeDocuments()
		close(doc.woken)
		w.left(&doc.tree.lease, func() { w.unwatch(doc.tree) })
	}
	doc.mu.Unlock()
}

func withDoc[T any](w *Workspace, folder, path string, fn func(*document, place) (T, error)) (T, error) {
	doc, at, done, err := w.document(folder, path)
	if err != nil {
		var zero T
		return zero, err
	}
	defer done()
	doc.mu.Lock()
	defer doc.mu.Unlock()
	return fn(doc, at)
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
		doc.mu.Lock()
		defer doc.mu.Unlock()
		return Revision{Version: doc.version, Text: doc.text, docState: doc.docState}, nil
	}
	text, ver, _, err := onDisk(root, p.Path)
	return Revision{Version: 1, Text: text, docState: docState{Disk: ver}}, err
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p pathParams, emit func(Opened) error) (api.None, error) {
	doc, at, done, err := w.document(string(p.Folder), p.Path)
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
	if err != nil || !filepath.IsLocal(path) {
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
	changed, err := w.startChange()
	if err != nil {
		return revised{}, err
	}
	defer changed()
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, _ place) (revised, error) {
		if p.Version != doc.version {
			return revised{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; apply the changes you were sent and make the change again", p.Path, doc.version, p.Version)}
		}
		clean := !doc.Dirty
		if err := doc.apply(p.Changes, p.Origin); err != nil {
			return revised{}, err
		}
		doc.typed = time.Now()
		if clean && p.Base != nil && *p.Base != doc.base && *p.Base != doc.text {
			sum := sha256.Sum256([]byte(*p.Base))
			doc.base, doc.made = *p.Base, version(sum[:])
			doc.Dirty, doc.Conflict = true, doc.Disk != absent
		}
		return revised{Version: doc.version}, nil
	})
}

func (w *Workspace) saveDocument(ctx context.Context, _ api.Owner, p saveParams) (wrote, error) {
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, at place) (wrote, error) {
		expect := doc.made
		switch {
		case p.Overwrite:
			expect = ""
		case doc.Disk == absent:
			expect = absent
		}
		text := doc.text
		saved, err := w.store(ctx, at.tree, at.root, at.path, expect, strings.NewReader(text))
		if err != nil {
			if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeConflict {
				doc.Conflict = true
				doc.wake()
			}
			return wrote{}, err
		}
		doc.setBase(text, saved.Version, nil)
		doc.wake()
		return saved, nil
	})
}

func (w *Workspace) reloadDocument(ctx context.Context, _ api.Owner, p reloadParams) (revised, error) {
	return withDoc(w, string(p.Folder), p.Path, func(doc *document, at place) (revised, error) {
		theirs, ver, info, err := onDisk(at.root, at.path)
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
			merged, mergeErr := ask(ctx, dir, nil, nil, "merge-file", "--stdout", "unsaved", "base", "disk")
			if failed, ok := errors.AsType[*gitError](mergeErr); ok && failed.code < 127 {
				mergeErr = nil
			}
			if mergeErr != nil {
				return revised{}, mergeErr
			}
			text, origin = string(merged), "merge"
		}
		if err := doc.apply(replacing(doc.text, text), origin); err != nil {
			return revised{}, err
		}
		doc.setBase(theirs, ver, info)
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
	text, applied, err := splice(fmt.Sprintf("%s at version %d", d.path, d.version), d.text, edits)
	if err != nil {
		return err
	}
	d.text, d.Dirty = text, text != d.base
	d.version++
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
	now := Opened{Version: d.version, Path: held.Path, Base: new(d.base), docState: d.docState}
	if path, err := filepath.Rel(folder, d.key); err == nil {
		now.Path = path
	}
	var events []Opened
	steps, ok := d.stepsAfter(held.Version)
	switch {
	case d.version == held.Version:
		if held.docState == d.docState && held.Path == now.Path {
			return nil, held, d.woken
		}
		events = []Opened{{Version: d.version, From: d.version, docState: d.docState}}
	case !ok:
		events = []Opened{{Version: d.version, Text: d.text, docState: d.docState}}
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

// moved takes documents along with a file that moved, or with a folder they are
// in, and tells whoever follows them.
func (w *Workspace) moved(from, to string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, doc := range slices.Collect(maps.Values(w.documents)) {
		inside, err := filepath.Rel(from, doc.key)
		if err != nil || !filepath.IsLocal(inside) {
			continue
		}
		key := filepath.Join(to, inside)
		if w.documents[key] != nil {
			continue
		}
		doc.mu.Lock()
		delete(w.documents, doc.key)
		doc.key, w.documents[key] = key, doc
		if path, err := filepath.Rel(doc.tree.root, key); err == nil {
			doc.path = path
		}
		doc.wake()
		doc.mu.Unlock()
	}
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

func (w *Workspace) Stopping(stop func(unsaved []string) error) error {
	w.changing.Lock()
	defer w.changing.Unlock()
	err := stop(w.Unsaved())
	w.stopping = w.stopping || err == nil
	return err
}

func (w *Workspace) startChange() (changed func(), err error) {
	w.changing.RLock()
	if w.stopping {
		w.changing.RUnlock()
		return nil, &api.Error{Code: api.CodeCanceled, Message: "the server is stopping, so the document wasn't changed"}
	}
	return w.changing.RUnlock, nil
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
