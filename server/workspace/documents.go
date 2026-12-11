package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	documentLog      = 256
	documentLogBytes = contentLimit
	gapMinGrow       = 4096
)

type changeParams struct {
	pathParams
	Version int    `json:"version"`
	Changes []Edit `json:"changes"`
	Origin  string `json:"origin,omitzero"`
}

type saveParams struct {
	pathParams
	Overwrite bool `json:"overwrite,omitzero"`
}

type reloadParams struct {
	pathParams
	Merge bool `json:"merge,omitzero"`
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
	key, path                  string
	tree                       *tree
	mu                         sync.Mutex
	buf                        textBuf
	cached, base, disk         string
	sameHead, sameTail         int
	dirty, conflict            bool
	version, logged, followers int
	changes                    []change
	head, count                int
	seen                       fs.FileInfo
	woken                      chan struct{}
}

type change struct {
	edits  []Edit
	origin string
	size   int
}

func (w *Workspace) document(folder, path string) (*document, *os.Root, func(), error) {
	t, root, closeOpened, err := w.opened(folder)
	if err != nil {
		return nil, nil, nil, err
	}
	w.mu.Lock()
	var doc *document
	file := filepath.Join(t.root, path)
	if filepath.IsLocal(path) {
		doc = w.documents[file]
	}
	if doc == nil {
		text, ver, seen, diskErr := onDisk(root, path)
		if diskErr != nil {
			w.mu.Unlock()
			closeOpened()
			return nil, nil, nil, diskErr
		}
		doc = &document{
			key: file, path: path, tree: t, cached: text, base: text, disk: ver,
			sameHead: len(text), sameTail: len(text), version: 1, seen: seen, woken: make(chan struct{}),
		}
		doc.buf.reset(text)
		w.documents[file] = doc
		t.hold()
		t.stir()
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

func (w *Workspace) lookupLocked(folder, path string) *document {
	if !filepath.IsLocal(path) {
		return nil
	}
	if filepath.Separator == '/' && len(folder)+1+len(path) <= 256 && len(folder) > 1 && folder[0] == '/' &&
		folder[len(folder)-1] != '/' && path[0] != '.' && path[len(path)-1] != '/' &&
		!strings.Contains(folder, "//") && !strings.Contains(folder, "/.") &&
		!strings.Contains(path, "//") && !strings.Contains(path, "/.") {
		var buf [256]byte
		n := copy(buf[:], folder)
		buf[n] = '/'
		n += 1 + copy(buf[n+1:], path)
		return w.documents[string(buf[:n])]
	}
	return w.documents[filepath.Join(filepath.Clean(folder), path)]
}

func (w *Workspace) loaded(folder, path string) *document {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.lookupLocked(folder, path)
}

func (w *Workspace) readDocument(_ context.Context, _ api.Owner, p pathParams) (Revision, error) {
	root, err := rooted(p.Folder)
	if err != nil {
		return Revision{}, err
	}
	defer root.Close()
	if doc := w.loaded(p.Folder, p.Path); doc != nil {
		revisions, _ := doc.since(0)
		return revisions[0], nil
	}
	text, ver, _, err := onDisk(root, p.Path)
	return Revision{Version: 1, Snapshot: true, Text: text, Disk: ver}, err
}

func (w *Workspace) openDocument(ctx context.Context, _ api.Owner, p pathParams, emit func(Revision) error) (api.None, error) {
	doc, root, done, err := w.document(p.Folder, p.Path)
	if err != nil {
		return api.None{}, err
	}
	defer done()
	var sent Revision
	var buf []Revision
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
							doc.base, doc.disk, doc.sameHead, doc.sameTail, doc.dirty = text, ver, len(text), len(text), false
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
		revisions, changed := doc.sinceInto(sent.Version, buf[:0])
		buf = revisions
		for _, revision := range revisions {
			if revision.Version == sent.Version && revision.Disk == sent.Disk && revision.Dirty == sent.Dirty && revision.Conflict == sent.Conflict {
				continue
			}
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
	var doc *document
	if filepath.IsAbs(p.Folder) && filepath.IsLocal(p.Path) {
		w.mu.Lock()
		if doc = w.lookupLocked(p.Folder, p.Path); doc != nil {
			doc.followers++
		}
		w.mu.Unlock()
	}
	if doc != nil {
		defer w.release(doc)
	} else {
		var done func()
		var err error
		if doc, _, done, err = w.document(p.Folder, p.Path); err != nil {
			return revised{}, err
		}
		defer done()
	}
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
	return withDoc(w, p.Folder, p.Path, func(doc *document, root *os.Root) (wrote, error) {
		expect := doc.disk
		if p.Overwrite {
			expect = ""
		}
		text := doc.text()
		saved, err := w.store(ctx, doc.tree, root, doc.path, expect, strings.NewReader(text))
		if err != nil {
			if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeConflict {
				doc.conflict = true
				doc.wake()
			}
			return wrote{}, err
		}
		doc.base, doc.disk, doc.seen, doc.conflict = text, saved.Version, nil, false
		doc.sameHead, doc.sameTail, doc.dirty = len(text), len(text), false
		doc.wake()
		return saved, nil
	})
}

func (w *Workspace) reloadDocument(ctx context.Context, _ api.Owner, p reloadParams) (revised, error) {
	return withDoc(w, p.Folder, p.Path, func(doc *document, root *os.Root) (revised, error) {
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
			for name, body := range map[string]string{"unsaved": doc.text(), "base": doc.base, "disk": theirs} {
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
			doc.base, doc.disk, doc.seen, doc.sameHead, doc.sameTail, doc.dirty = theirs, ver, info, len(theirs), len(theirs), false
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

type undoOp struct {
	start, inserted int
	removed         string
}

func (d *document) apply(edits []Edit, origin string) error {
	oldHead, oldTail, oldDirty := d.sameHead, d.sameTail, d.dirty
	var undo []undoOp
	rollback := func(err error) error {
		for _, u := range slices.Backward(undo) {
			d.buf.replace(u.start, u.start+u.inserted, u.removed)
		}
		d.sameHead, d.sameTail, d.dirty = oldHead, oldTail, oldDirty
		if len(undo) > 0 {
			d.cached = ""
		}
		return err
	}
	size, cached := len(origin), d.cached
	for _, edit := range edits {
		size += len(edit.Text)
		if edit.Range == nil {
			if len(edit.Text) > contentLimit {
				return rollback(&api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be over %d bytes, the most a document holds; nothing was changed", d.path, contentLimit)})
			}
			if len(edits) > 1 {
				undo = append(undo, undoOp{inserted: len(edit.Text), removed: d.buf.slice(0, d.buf.len())})
			}
			d.buf.reset(edit.Text)
			d.sameHead, d.sameTail, cached = 0, 0, edit.Text
			continue
		}
		start, end := d.buf.offset(edit.Range.Start), d.buf.offset(edit.Range.End)
		if start < 0 || end < start {
			return rollback(&api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has no span from line %d to line %d at version %d", d.path, edit.Range.Start.Line, edit.Range.End.Line, d.version)})
		}
		oldLen := d.buf.len()
		if oldLen-(end-start)+len(edit.Text) > contentLimit {
			return rollback(&api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be over %d bytes, the most a document holds; nothing was changed", d.path, contentLimit)})
		}
		if len(edits) > 1 {
			undo = append(undo, undoOp{start: start, inserted: len(edit.Text), removed: d.buf.slice(start, end)})
		}
		d.buf.replace(start, end, edit.Text)
		d.sameHead, d.sameTail, cached = min(d.sameHead, start), min(d.sameTail, oldLen-end), ""
	}
	d.cached = cached
	d.updateDirty()
	d.version++
	if d.changes == nil {
		d.changes = make([]change, documentLog)
	}
	pop := func() {
		d.logged -= d.changes[d.head].size
		d.changes[d.head] = change{}
		d.head = (d.head + 1) % documentLog
		d.count--
	}
	if d.count == documentLog {
		pop()
	}
	d.changes[(d.head+d.count)%documentLog] = change{edits: edits, origin: origin, size: size}
	d.count++
	d.logged += size
	for d.count > 0 && d.logged > documentLogBytes {
		pop()
	}
	d.wake()
	return nil
}

func (d *document) setBase(base, disk string, seen fs.FileInfo) {
	d.base, d.disk, d.seen, d.sameHead, d.sameTail = base, disk, seen, 0, 0
	d.updateDirty()
}

func (d *document) updateDirty() {
	n := d.buf.len()
	if n != len(d.base) {
		d.dirty = true
		return
	}
	if d.sameHead+d.sameTail >= n {
		d.dirty = false
		return
	}
	lo, hi := d.sameHead, n-d.sameTail
	a, c := d.buf.parts(lo, hi)
	if s := d.base[lo:hi]; string(a) == s[:len(a)] && string(c) == s[len(a):] {
		d.sameHead, d.sameTail, d.dirty = n, n, false
		return
	}
	d.dirty = true
}

func (d *document) text() string {
	if d.cached == "" && d.buf.len() > 0 {
		d.cached = d.buf.slice(0, d.buf.len())
	}
	return d.cached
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
		return doc.text(), "document " + strconv.Itoa(doc.version), doc.woken, nil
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
	if doc := w.loaded(folder, path); doc != nil {
		doc.mu.Lock()
		defer doc.mu.Unlock()
		return doc.text(), nil
	}
	read, _, err := readTextFile(root, path)
	return read.Text, err
}

func (d *document) since(ver int) ([]Revision, <-chan struct{}) {
	return d.sinceInto(ver, nil)
}

func (d *document) sinceInto(ver int, dst []Revision) ([]Revision, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	now := Revision{Version: d.version, Disk: d.disk, Dirty: d.dirty, Conflict: d.conflict}
	missed := d.version - ver
	if ver == 0 || missed > d.count || missed == 0 {
		if ver == 0 || missed > d.count {
			now.Snapshot, now.Text = true, d.text()
		}
		return append(dst, now), d.woken
	}
	start := d.head + d.count - missed
	for i := range missed {
		made := d.changes[(start+i)%documentLog]
		rev := now
		rev.Version, rev.Changes, rev.Origin = ver+i+1, made.edits, made.origin
		dst = append(dst, rev)
	}
	return dst, d.woken
}

type textBuf struct {
	buf              []byte
	gapStart, gapEnd int
	newlines         []int
}

func (b *textBuf) len() int { return len(b.buf) - (b.gapEnd - b.gapStart) }

func (b *textBuf) logical(phys int) int {
	if phys < b.gapStart {
		return phys
	}
	return phys - (b.gapEnd - b.gapStart)
}

func (b *textBuf) parts(lo, hi int) ([]byte, []byte) {
	if hi <= b.gapStart {
		return b.buf[lo:hi], nil
	}
	gap := b.gapEnd - b.gapStart
	if lo >= b.gapStart {
		return b.buf[lo+gap : hi+gap], nil
	}
	return b.buf[lo:b.gapStart], b.buf[b.gapEnd : hi+gap]
}

func (b *textBuf) reset(s string) {
	if cap(b.buf) >= len(s) {
		b.buf = b.buf[:len(s)]
	} else {
		b.buf = make([]byte, len(s))
	}
	copy(b.buf, s)
	b.gapStart, b.gapEnd = len(s), len(s)
	b.newlines = appendNewlines(b.newlines[:0], 0, s)
}

func (b *textBuf) moveGap(pos int) {
	if pos == b.gapStart {
		return
	}
	gap := b.gapEnd - b.gapStart
	if gap == 0 {
		b.gapStart, b.gapEnd = pos, pos
		return
	}
	if pos < b.gapStart {
		n := b.gapStart - pos
		copy(b.buf[b.gapEnd-n:b.gapEnd], b.buf[pos:b.gapStart])
		for i, _ := slices.BinarySearch(b.newlines, pos); i < len(b.newlines) && b.newlines[i] < b.gapStart; i++ {
			b.newlines[i] += gap
		}
		b.gapStart, b.gapEnd = pos, b.gapEnd-n
		return
	}
	n := pos - b.gapStart
	copy(b.buf[b.gapStart:pos], b.buf[b.gapEnd:b.gapEnd+n])
	end := b.gapEnd + n
	for i, _ := slices.BinarySearch(b.newlines, b.gapEnd); i < len(b.newlines) && b.newlines[i] < end; i++ {
		b.newlines[i] -= gap
	}
	b.gapStart, b.gapEnd = pos, end
}

func (b *textBuf) ensureGap(need int) {
	gap := b.gapEnd - b.gapStart
	if gap >= need {
		return
	}
	grow, oldEnd := max(need-gap, gapMinGrow, len(b.buf)/4), b.gapEnd
	if cap(b.buf) >= len(b.buf)+grow {
		tail := len(b.buf) - oldEnd
		b.buf = b.buf[:len(b.buf)+grow]
		copy(b.buf[oldEnd+grow:], b.buf[oldEnd:oldEnd+tail])
	} else {
		next := make([]byte, len(b.buf)+grow)
		copy(next, b.buf[:b.gapStart])
		copy(next[oldEnd+grow:], b.buf[oldEnd:])
		b.buf = next
	}
	b.gapEnd = oldEnd + grow
	for i, _ := slices.BinarySearch(b.newlines, oldEnd); i < len(b.newlines); i++ {
		b.newlines[i] += grow
	}
}

func (b *textBuf) replace(start, end int, ins string) {
	b.moveGap(start)
	delEnd := b.gapEnd + (end - start)
	lo, _ := slices.BinarySearch(b.newlines, b.gapEnd)
	hi := lo
	for hi < len(b.newlines) && b.newlines[hi] < delEnd {
		hi++
	}
	b.gapEnd = delEnd
	if hi > lo {
		b.newlines = slices.Delete(b.newlines, lo, hi)
	}
	if len(ins) == 0 {
		return
	}
	b.ensureGap(len(ins))
	copy(b.buf[b.gapStart:], ins)
	if strings.IndexByte(ins, '\n') >= 0 {
		var stack [8]int
		b.newlines = slices.Insert(b.newlines, lo, appendNewlines(stack[:0], b.gapStart, ins)...)
	}
	b.gapStart += len(ins)
}

func (b *textBuf) slice(lo, hi int) string {
	a, c := b.parts(lo, hi)
	if len(c) == 0 {
		return string(a)
	}
	var out strings.Builder
	out.Grow(hi - lo)
	out.Write(a)
	out.Write(c)
	return out.String()
}

func (b *textBuf) offset(at Position) int {
	if at.Line < 0 || at.Line > len(b.newlines) {
		return -1
	}
	lineStart, lineEnd := 0, b.len()
	if at.Line > 0 {
		lineStart = b.logical(b.newlines[at.Line-1]) + 1
	}
	if at.Character <= 0 {
		return lineStart
	}
	if at.Line < len(b.newlines) {
		lineEnd = b.logical(b.newlines[at.Line])
	}
	a, c := b.parts(lineStart, lineEnd)
	n, used := advanceUTF16(a, at.Character)
	if used < at.Character && len(c) > 0 {
		n2, _ := advanceUTF16(c, at.Character-used)
		n += n2
	}
	return lineStart + n
}

func appendNewlines(dst []int, base int, s string) []int {
	for i := 0; i < len(s); {
		n := strings.IndexByte(s[i:], '\n')
		if n < 0 {
			break
		}
		dst = append(dst, base+i+n)
		i += n + 1
	}
	return dst
}

func advanceUTF16(s []byte, units int) (int, int) {
	i, counted := 0, 0
	for counted < units && i < len(s) {
		if s[i] < utf8.RuneSelf {
			i++
			counted++
			continue
		}
		r, size := utf8.DecodeRune(s[i:])
		i += size
		counted++
		if r > 0xFFFF {
			counted++
		}
	}
	return i, counted
}
