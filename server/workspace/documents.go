package workspace

import (
	"context"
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

// Position is a place in a document's text: a line and a character on it,
// both from 0, with characters counted in UTF-16 units as LSP counts them.
type Position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

// Span is the text from Start up to End, not including End.
type Span struct {
	Start Position `json:"start"`
	End   Position `json:"end"`
}

// Edit replaces Range with Text, or the whole text when Range is nil.
type Edit struct {
	Range *Span  `json:"range,omitzero"`
	Text  string `json:"text"`
}

// Revision is a document's whole text at a version, as documents.read answers.
type Revision struct {
	api.Object
	Version int    `json:"version"`
	Text    string `json:"text"`
	docState
}

// Opened is an event of documents.open. It holds either the whole text, or,
// when From is set, the edits that turn the text at version From into the
// text at Version.
type Opened struct {
	api.Object
	Version int    `json:"version"`
	Text    string `json:"text,omitzero" jsonschema:"the whole text, when from is absent"`
	From    int    `json:"from,omitzero" jsonschema:"the version of the event before, which edits start from; absent when text is the whole text"`
	Edits   []Edit `json:"edits,omitzero" jsonschema:"the edits that turn the text at version from into the text at version, applied in order as documents.change applies changes"`
	docState
}

// docState is what a document's events say besides its text.
type docState struct {
	Origin   string `json:"origin,omitzero"`
	Disk     string `json:"disk"`
	Dirty    bool   `json:"dirty,omitzero"`
	Conflict bool   `json:"conflict,omitzero"`
}

// step is one version's edits, kept so a follower one or more versions
// behind gets the edits instead of the whole text.
type step struct {
	version int
	origin  string
	edits   []Edit
	size    int
}

const (
	// keptSteps and keptBytes bound the edits a document keeps for followers
	// that are behind. A follower further behind gets the whole text.
	keptSteps = 256
	keptBytes = 1 << 20
)

type revised struct {
	api.Object
	Version int `json:"version"`
}

// documentIDs numbers the documents a server opens, so a version of one is
// never taken for the same version of another that held the same file.
var documentIDs atomic.Uint64

type document struct {
	id                 uint64
	key, path          string
	tree               *tree
	mu                 sync.Mutex
	text, base, disk   string
	dirty, conflict    bool
	version, followers int
	origin             string
	steps              []step
	kept               int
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
			id: documentIDs.Add(1), key: file, path: path, tree: t, text: text, base: text, disk: ver,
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
		doc.mu.Lock()
		defer doc.mu.Unlock()
		return Revision{Version: doc.version, Text: doc.text, Origin: doc.origin, Disk: doc.disk, Dirty: doc.dirty, Conflict: doc.conflict}, nil
	}
	text, ver, _, err := onDisk(root, p.Path)
	return Revision{Version: 1, Text: text, Disk: ver}, err
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p pathParams, emit func(Opened) error) (api.None, error) {
	doc, root, done, err := w.document(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	defer done()
	var sent Opened
	var disk <-chan struct{}
	for checkDisk := true; ; {
		if checkDisk {
			disk = doc.tree.wait()
			doc.mu.Lock()
			var err error
			if info, statErr := root.Stat(doc.path); statErr != nil || !sameStat(info, doc.seen) {
				var text, ver string
				if text, ver, info, err = onDisk(root, doc.path); err == nil {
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
						if err = doc.apply([]Edit{{Text: text}}, "disk"); err == nil {
							doc.base, doc.disk, doc.dirty = text, ver, false
						}
					}
				}
			}
			doc.mu.Unlock()
			if err != nil {
				return api.None{}, err
			}
			checkDisk = false
		}
		events, changed := doc.since(sent)
		for _, event := range events {
			if err := emit(event); err != nil {
				return api.None{}, err
			}
			sent = event
		}
		select {
		case <-changed:
		case <-disk:
			if err := sleepCtx(ctx, settleFor); err != nil {
				return api.None{}, err
			}
			checkDisk = true
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (w *Workspace) changeDocument(_ context.Context, _ api.Owner, p changeParams) (revised, error) {
	changed, err := w.startChange()
	if err != nil {
		return revised{}, err
	}
	defer changed()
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
		if err := doc.apply([]Edit{{Text: text}}, origin); err != nil {
			return revised{}, err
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
	text, applied, err := splice(fmt.Sprintf("%s at version %d", d.path, d.version), d.text, edits)
	if err != nil {
		return err
	}
	d.text, d.dirty = text, text != d.base
	d.version++
	d.origin = origin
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

// splice applies edits to text in order, as documents.change applies changes,
// and returns the text they make and the edits with their positions as they
// fall in the text. name names the text in an error.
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
			return "", nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be over %d bytes, the most a document holds; nothing was changed", name, contentLimit)}
		}
		text = text[:start] + edit.Text + text[end:]
		applied[i] = edit
	}
	return text, applied, nil
}

// since returns the events that bring a follower that was sent last up to
// date, and a channel closed on the next change. The first event is the whole
// text. After it come the edits of each version since last, one event for
// each run of versions with the same origin, or the whole text again when
// those edits are no longer kept. A change of disk, dirty or conflict alone
// is an event with no edits.
func (d *document) since(last Opened) ([]Opened, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	state := docState{Origin: d.origin, Disk: d.disk, Dirty: d.dirty, Conflict: d.conflict}
	if d.version == last.Version {
		if last.Disk == d.disk && last.Dirty == d.dirty && last.Conflict == d.conflict {
			return nil, d.woken
		}
		return []Opened{{Version: d.version, From: d.version, docState: state}}, d.woken
	}
	steps, ok := d.stepsAfter(last.Version)
	if last.Version == 0 || !ok {
		return []Opened{{Version: d.version, Text: d.text, docState: state}}, d.woken
	}
	var events []Opened
	for _, s := range steps {
		if n := len(events); n > 0 && events[n-1].Origin == s.origin {
			events[n-1].Version = s.version
			events[n-1].Edits = append(events[n-1].Edits, s.edits...)
			continue
		}
		from := last.Version
		if n := len(events); n > 0 {
			from = events[n-1].Version
		}
		state.Origin = s.origin
		events = append(events, Opened{Version: s.version, From: from, Edits: slices.Clone(s.edits), docState: state})
	}
	return events, d.woken
}

// stepsAfter returns the kept steps after version, and false when the step
// right after it is no longer kept.
func (d *document) stepsAfter(version int) ([]step, bool) {
	first := slices.IndexFunc(d.steps, func(s step) bool { return s.version > version })
	if first < 0 || d.steps[first].version != version+1 {
		return nil, false
	}
	return d.steps[first:], true
}

// offset is where a position falls in text, and the position it is: a line
// counted from 0 and a character counted in UTF-16 units, held to the end of
// its line, before a line break of \r\n. A position on no line of text, or at
// a negative character, is at -1.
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

func (d *document) setBase(base, disk string, seen fs.FileInfo) {
	d.base, d.disk, d.seen, d.dirty = base, disk, seen, d.text != base
}

func (d *document) wake() {
	close(d.woken)
	d.woken = make(chan struct{})
}

// Open returns the paths, relative to folder, of the documents open under it.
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

// Unsaved returns the absolute paths of the open documents whose text differs
// from their file, sorted. That text is only in memory, and goes with the
// server when it stops.
func (w *Workspace) Unsaved() []string {
	w.mu.Lock()
	open := slices.Collect(maps.Values(w.documents))
	w.mu.Unlock()
	unsaved := []string{}
	for _, doc := range open {
		doc.mu.Lock()
		if doc.dirty {
			unsaved = append(unsaved, doc.key)
		}
		doc.mu.Unlock()
	}
	slices.Sort(unsaved)
	return unsaved
}

// Stopping calls stop with what Unsaved returns, while every change to a
// document waits. When stop returns nil the server is stopping, and the
// changes that waited and any after them are refused as canceled, so no
// client is told that text was taken which then goes with the server. When
// stop returns an error, Stopping returns it and the changes go on.
func (w *Workspace) Stopping(stop func(unsaved []string) error) error {
	w.changing.Lock()
	defer w.changing.Unlock()
	err := stop(w.Unsaved())
	w.stopping = w.stopping || err == nil
	return err
}

// startChange waits out a call to Stopping, and holds the next one off until
// the caller calls changed. It fails once the server is stopping.
func (w *Workspace) startChange() (changed func(), err error) {
	w.changing.RLock()
	if w.stopping {
		w.changing.RUnlock()
		return nil, &api.Error{Code: api.CodeCanceled, Message: "the server is stopping, so the document wasn't changed"}
	}
	return w.changing.RUnlock, nil
}

// Shared is a file's text as its editors share it, as [Workspace.Text]
// answers it.
type Shared struct {
	Text string
	// Version names the text. It is a version of the file's open document,
	// or the file's version on disk, which is [Absent] for a missing file.
	Version string
	// Edits turn the text at the version Text was asked about into Text,
	// applied in order as documents.change applies changes. It is set only
	// when that version is an earlier one of the same open document whose
	// edits are still kept, and is nil otherwise.
	Edits []Edit
	// Changed is closed when the text may have changed.
	Changed <-chan struct{}
}

// Text returns the text of path in folder as its editors share it, unsaved
// changes included. since is a Version that Text answered before, or "".
// When the text has moved on from since within the same open document,
// [Shared.Edits] holds the edits made since then.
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
		shared := Shared{Text: doc.text, Version: doc.versionName(), Changed: doc.woken}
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

// ReadText returns the text of path in folder as it is on disk, without the
// unsaved changes of an open document. A binary file, or one over
// [ContentLimit], is a bad_request error.
func (w *Workspace) ReadText(folder, path string) (string, error) {
	root, err := rooted(folder)
	if err != nil {
		return "", err
	}
	defer root.Close()
	read, _, err := readTextFile(root, path)
	return read.Text, err
}
