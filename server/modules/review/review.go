package review

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/lines"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Review struct {
	store *store.Store
	files func() Files

	mu      sync.Mutex
	entries map[string]store.ReviewFile
	before  map[string][]reviewed
	version int64
	changed chan struct{}
}

// reviewed is what waited for review while a file held a text, noted before
// each of the owner's saves. An undo of the owner's that brings the text back
// brings back what waited in it.
type reviewed struct {
	text [sha256.Size]byte
	file store.ReviewFile
}

const beforeKept = 16

// Files is what the ledger needs of the workspace, which tells it of every write.
type Files interface {
	Exclusive(write func())
	Rewrite(ctx context.Context, folder, path, id string, version int, change func(text, file string) (newText, newFile *string, err error)) error
	HeadMoves(ctx context.Context, path, since string, holds func() string) (head string, moves [][2]string)
	GitWakes(ctx context.Context, folder string) (wait func() <-chan struct{}, release func())
}

func New(s *store.Store, files func() Files) *Review {
	return &Review{store: s, files: files, entries: map[string]store.ReviewFile{}, before: map[string][]reviewed{}, changed: make(chan struct{})}
}

func (r *Review) Load(ctx context.Context) error {
	return r.store.Read(ctx, func(from *store.Snapshot) error {
		files, err := store.ReviewFiles(ctx, from)
		if err != nil {
			return err
		}
		r.mu.Lock()
		defer r.mu.Unlock()
		for _, f := range files {
			r.entries[f.Path] = f
			r.version = max(r.version, f.Version)
		}
		return nil
	})
}

type File struct {
	Path     string    `json:"path" jsonschema:"the file's path, relative to folder, with slashes"`
	Base     *string   `json:"base,omitzero" jsonschema:"the file's text as the owner last accepted it. It is absent when an agent made the file and none of it is kept yet, or when it is too_large"`
	TooLarge bool      `json:"too_large,omitzero" jsonschema:"base is over 8 MB, the most files.read reads, so it is left out"`
	Created  bool      `json:"created" jsonschema:"an agent made the file, which wasn't there when it was first changed"`
	Chats    []id.Chat `json:"chats" jsonschema:"the chats whose agents wrote the file, oldest first"`
	Version  int64     `json:"version" jsonschema:"changes with every change to the file's entry; pass it to review.keep"`
}

type View struct {
	api.Object

	Files []File `json:"files"`
}

type folderParams struct {
	api.Object

	Folder abs.Path `json:"folder"`
}

type keepParams struct {
	api.Object

	Folder  abs.Path `json:"folder"`
	Path    string   `json:"path"`
	Version int64    `json:"version" jsonschema:"the entry's version, as review.watch last sent it"`
	Base    *string  `json:"base,omitzero" jsonschema:"the text the file's base becomes: the base you hold with the hunks the owner kept applied. Leave it out to keep everything"`
}

type undoParams struct {
	api.Object

	Folder   abs.Path `json:"folder"`
	Path     string   `json:"path"`
	Version  int64    `json:"version" jsonschema:"the entry's version, as review.watch last sent it"`
	ID       string   `json:"id,omitzero" jsonschema:"the id of the file's document, as documents.open last sent it"`
	Document int      `json:"document" jsonschema:"the version of the file's document, as documents.open last sent it"`
	Edit     *Edit    `json:"edit,omitzero" jsonschema:"the one to undo. Leave it out to undo every edit in the file"`
}

// Edit is an agent's edit as a client shows it. Several can turn one text into
// another, so the client says which it found.
type Edit struct {
	Start int    `json:"start" jsonschema:"the first line of base that it changed, from 0"`
	End   int    `json:"end" jsonschema:"the line of base after the last that it changed, which is start when it only added lines"`
	At    int    `json:"at" jsonschema:"where it is in the file, as a line from 0"`
	Text  string `json:"text" jsonschema:"the lines that it put there, which are empty when it only took lines out"`
}

type undoneFile struct {
	api.Object

	Left    int  `json:"left,omitzero" jsonschema:"how many edits stay because unsaved text changes the same lines"`
	Removed bool `json:"removed,omitzero" jsonschema:"the agent made the file, nothing else was in it, and it is in the Trash"`
}

type keptFile struct {
	api.Object

	Version int64 `json:"version,omitzero" jsonschema:"the entry's new version, absent when nothing is left to review and the entry is gone"`
}

type keptAll struct {
	api.Object

	Kept int `json:"kept" jsonschema:"how many files had changes waiting"`
}

func (r *Review) Methods() []api.Method {
	return []api.Method{
		api.Stream("review.watch", "Follow the files under folder that agents changed and the owner hasn't reviewed all of. Each has its path, relative to folder with slashes; its base, the text the owner last accepted; created when an agent made it, with no base while none of it is kept; the chats whose agents wrote it, oldest first; and a version, which changes with every change to its entry. What waits for review is the difference between base, or no file when base is absent, and the file as it is now: compute it, and show it hunk by hunk. A base over 8 MB, the most files.read reads, is left out and the file says too_large. The owner's own writes through files.write, documents.save and PUT /api/files are folded into base where they don't touch an agent's change, so they never show as an agent's. So is what git itself changes as it moves HEAD, in a switch, a pull or a rebase, and an agent's change in the same lines goes with it. Other writes from outside the server, such as another editor's, are not folded and show in the difference. review.undo takes changes back out. files.move takes an entry along. Changes wait across turns and never hold up a run. The first event lists every file, and another comes, with every file again, whenever one under folder changes: replace what you hold. folder is an absolute path. Cancel the request to stop.", r.watch, api.Repeatable),
		api.Define("review.keep", "Keep agents' changes to a file, at path relative to folder. With base, that text becomes the file's base: send the base you hold with the hunks the owner kept applied, and the hunks left still wait. Without base, everything waiting in the file is kept. When nothing is left to review, because base was left out or is the file as it is now, the entry is gone and the answer has no version. Otherwise, version is the entry's new one. version is the entry's version as review.watch last sent it: when the entry changed since, the call is a conflict that changes nothing, so take the next event and keep again. A path with no entry is not_found, and one that leads out of folder is bad_request.", r.keep),
		api.Define("review.undo", "Take an agent's changes to a file, at path relative to folder, back out of it: one edit, or all of them. They go from the file and from its document at once, and text in the document that isn't saved stays there, unsaved. A change stays where unsaved text changes the same lines, and left says how many did. A file that an agent made, with nothing else in it or in its document, goes to the Trash. When the entry or the document is at another version, the file changed on disk, or edit isn't in it, the call is a conflict that changes nothing.", r.undo),
		api.Define("review.keep_all", "Keep every change waiting in the files under folder, whatever they hold now, and drop their entries. The answer says how many files had changes waiting. folder is an absolute path.", r.keepAll, api.Repeatable),
	}
}

func (r *Review) watch(ctx context.Context, _ api.Owner, p folderParams, emit func(View) error) (api.None, error) {
	folder := canonical(string(p.Folder))
	wait, release := r.files().GitWakes(ctx, folder)
	defer release()
	var sent []int64
	for {
		moved := wait()
		r.mu.Lock()
		waiting := r.under(folder)
		r.mu.Unlock()
		for _, path := range waiting {
			r.catchUp(ctx, path, onDisk(path))
		}
		r.mu.Lock()
		changed := r.changed
		view := View{Files: []File{}}
		for path, f := range r.entries {
			rel, ok := inside(folder, path)
			if !ok {
				continue
			}
			file := File{Path: filepath.ToSlash(rel), Base: f.Base, Created: f.Created, Chats: f.Chats, Version: f.Version}
			if f.Base != nil && len(*f.Base) > workspace.ContentLimit {
				file.Base, file.TooLarge = nil, true
			}
			view.Files = append(view.Files, file)
		}
		r.mu.Unlock()
		slices.SortFunc(view.Files, func(a, b File) int { return strings.Compare(a.Path, b.Path) })
		versions := make([]int64, len(view.Files))
		for i, f := range view.Files {
			versions[i] = f.Version
		}
		if sent == nil || !slices.Equal(versions, sent) {
			if err := emit(view); err != nil {
				return api.None{}, err
			}
			sent = versions
		}
		select {
		case <-changed:
		case <-moved:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (r *Review) entry(path, named string, version int64) (store.ReviewFile, error) {
	f, ok := r.entries[path]
	if !ok {
		return f, &api.Error{Code: api.CodeNotFound, Message: named + " has no changes waiting for review"}
	}
	if f.Version != version {
		return f, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; look at what changed and try again", named, f.Version, version)}
	}
	return f, nil
}

func (r *Review) keep(ctx context.Context, _ api.Owner, p keepParams) (keptFile, error) {
	if !filepath.IsLocal(p.Path) {
		return keptFile{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside folder", p.Path)}
	}
	path := canonical(filepath.Join(string(p.Folder), p.Path))
	var kept keptFile
	var err error
	r.files().Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		var f store.ReviewFile
		f, err = r.entry(path, p.Path, p.Version)
		switch {
		case err != nil:
		case p.Base == nil:
			delete(r.before, path)
			err = r.drop(ctx, path)
		default:
			delete(r.before, path)
			f.Base = p.Base
			err = r.commit(ctx, f)
			kept.Version = r.entries[path].Version
		}
	})
	return kept, err
}

func (r *Review) undo(ctx context.Context, _ api.Owner, p undoParams) (undoneFile, error) {
	var undone undoneFile
	path := canonical(filepath.Join(string(p.Folder), p.Path))
	r.catchUp(ctx, path, onDisk(path))
	err := r.files().Rewrite(context.WithValue(ctx, undoing{}, true), string(p.Folder), p.Path, p.ID, p.Document, func(text, file string) (newText, newFile *string, err error) {
		r.mu.Lock()
		f, err := r.entry(path, p.Path, p.Version)
		r.mu.Unlock()
		if err != nil {
			return nil, nil, err
		}
		if undone.Removed = f.Base == nil && text == file; undone.Removed {
			return nil, nil, nil
		}
		was, now := split(deref(f.Base)), split(file)
		undo := lines.Edits(now, was)
		if p.Edit != nil {
			undo = p.Edit.undo(was, now)
		}
		if undo == nil {
			return nil, nil, &api.Error{Code: api.CodeConflict, Message: p.Path + " doesn't have that edit any more"}
		}
		unsaved := lines.Edits(now, split(text))
		undone.Left = len(undo)
		undo = slices.DeleteFunc(undo, func(edit lines.Edit) bool { return slices.ContainsFunc(unsaved, edit.Touches) })
		undone.Left -= len(undo)
		text, file = lines.Apply(now, slices.Concat(undo, unsaved)), lines.Apply(now, undo)
		return &text, &file, nil
	})
	return undone, err
}

// undo is what takes the edit back out of now, or nil when it isn't in there.
func (e Edit) undo(was, now []string) []lines.Edit {
	end := e.At + len(split(e.Text))
	if e.Start < 0 || e.End < e.Start || e.End > len(was) || e.At < 0 || end > len(now) || strings.Join(now[e.At:end], "") != e.Text {
		return nil
	}
	return []lines.Edit{{Start: e.At, End: end, New: was[e.Start:e.End]}}
}

// undoing marks the write of an undo, which leaves base as it is.
type undoing struct{}

// fold takes what the owner changed between prev and next into base, but for
// changes in the lines of an agent's.
func fold(base *string, prev, next []byte) string {
	was := split(string(prev))
	agents := lines.Edits(was, split(deref(base)))
	owners := slices.DeleteFunc(lines.Edits(was, split(string(next))), func(edit lines.Edit) bool { return slices.ContainsFunc(agents, edit.Touches) })
	return lines.Apply(was, slices.Concat(agents, owners))
}

// catchUp takes what git itself changed in a file since its base was last worked
// out into the base, as a switch or a pull does, so that it never shows as an
// agent's. An agent's edit in lines that git changed too goes with them.
func (r *Review) catchUp(ctx context.Context, path string, holds func() string) {
	r.mu.Lock()
	was, ok := r.entries[path]
	r.mu.Unlock()
	if !ok {
		return
	}
	f := was
	head, moves := r.files().HeadMoves(ctx, path, was.Head, holds)
	for _, move := range moves {
		now := split(move[0])
		git := lines.Edits(now, split(move[1]))
		agents := slices.DeleteFunc(lines.Edits(now, split(deref(f.Base))), func(edit lines.Edit) bool { return slices.ContainsFunc(git, edit.Touches) })
		if base := lines.Apply(now, slices.Concat(git, agents)); f.Base != nil || base != "" {
			f.Base = &base
		}
	}
	if f.Head = head; f.Head == was.Head {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if now := r.entries[path]; now.Version == was.Version && now.Head == was.Head {
		_ = r.commit(ctx, f)
	}
}

func onDisk(path string) func() string {
	return func() string {
		text, _ := os.ReadFile(path) //nolint:gosec // G304: an agent wrote the file, and its path was checked then.
		return string(text)
	}
}

func deref(text *string) string {
	if text == nil {
		return ""
	}
	return *text
}

func split(text string) []string { return slices.Collect(strings.Lines(text)) }

func (r *Review) keepAll(ctx context.Context, _ api.Owner, p folderParams) (keptAll, error) {
	folder := canonical(string(p.Folder))
	var kept keptAll
	var err error
	r.files().Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		gone := r.under(folder)
		kept.Kept = len(gone)
		r.forget(folder)
		err = r.drop(ctx, gone...)
	})
	return kept, err
}

func (r *Review) Written(ctx context.Context, chat id.Chat, path string, oldText, newText *string) {
	if !filepath.IsAbs(path) {
		return
	}
	path = canonical(path)
	was := func() string { return deref(oldText) }
	r.catchUp(ctx, path, was)
	head, _ := r.files().HeadMoves(ctx, path, "", was)
	r.files().Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		f, ok := r.entries[path]
		if !ok {
			if sameText(oldText, newText) {
				return
			}
			f = store.ReviewFile{Path: path, Base: oldText, Created: oldText == nil, Head: head}
		}
		delete(r.before, path)
		if !slices.Contains(f.Chats, chat) {
			f.Chats = append(slices.Clone(f.Chats), chat)
		}
		_ = r.commit(ctx, f)
	})
}

func (r *Review) Reviewing(path string) bool {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.entries[path]
	return ok || len(r.before[path]) > 0
}

func (r *Review) Saved(ctx context.Context, path string, prev, next []byte) {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	f, ok := r.entries[path]
	back := sha256.Sum256(next)
	if i := slices.IndexFunc(r.before[path], func(b reviewed) bool { return b.text == back }); i >= 0 {
		f = r.before[path][i].file
		r.before[path] = r.before[path][:i]
		_ = r.commit(ctx, f)
		return
	}
	if !ok {
		return
	}
	r.before[path] = append(r.before[path], reviewed{sha256.Sum256(prev), f})
	if kept := r.before[path]; len(kept) > beforeKept {
		r.before[path] = kept[1:]
	}
	if folded := fold(f.Base, prev, next); ctx.Value(undoing{}) == nil && (f.Base != nil || folded != "") {
		f.Base = &folded
	}
	_ = r.commit(ctx, f)
}

func (r *Review) Moved(ctx context.Context, from, to string) {
	ctx, from, to = context.WithoutCancel(ctx), canonical(from), canonical(to)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.forget(from)
	moved := r.under(from)
	if len(moved) == 0 {
		return
	}
	files := make([]store.ReviewFile, len(moved))
	for i, path := range moved {
		files[i] = r.entries[path]
		files[i].Path = filepath.Join(to, strings.TrimPrefix(path, from))
		r.version++
		files[i].Version = r.version
	}
	err := r.store.Write(ctx, func(tx *store.Tx) error {
		for _, path := range moved {
			if err := store.DeleteReviewFile(ctx, tx, path); err != nil {
				return err
			}
		}
		for _, f := range files {
			if err := store.PutReviewFile(ctx, tx, f); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return
	}
	for _, path := range moved {
		delete(r.entries, path)
	}
	for _, f := range files {
		r.entries[f.Path] = f
	}
	r.wake()
}

func (r *Review) Removed(ctx context.Context, path string) {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.forget(path)
	_ = r.drop(ctx, r.under(path)...)
}

func (r *Review) forget(path string) {
	maps.DeleteFunc(r.before, func(at string, _ []reviewed) bool {
		_, ok := inside(path, at)
		return ok || at == path
	})
}

func (r *Review) under(path string) []string {
	var found []string
	for at := range r.entries {
		if _, ok := inside(path, at); ok || at == path {
			found = append(found, at)
		}
	}
	return found
}

func (r *Review) commit(ctx context.Context, f store.ReviewFile) error {
	ctx = context.WithoutCancel(ctx)
	info, err := os.Stat(f.Path)
	if errors.Is(err, fs.ErrNotExist) {
		if f.Base == nil {
			return r.drop(ctx, f.Path)
		}
	} else if err == nil && f.Base != nil && info.Mode().IsRegular() && info.Size() == int64(len(*f.Base)) {
		if data, readErr := os.ReadFile(f.Path); readErr == nil && bytes.Equal(data, []byte(*f.Base)) {
			return r.drop(ctx, f.Path)
		}
	}
	was, ok := r.entries[f.Path]
	same := ok && slices.Equal(was.Chats, f.Chats) && sameText(was.Base, f.Base)
	if same && was.Head == f.Head {
		return nil
	}
	if f.Version = r.version + 1; same {
		f.Version = was.Version
	}
	if err := r.store.Write(ctx, func(tx *store.Tx) error { return store.PutReviewFile(ctx, tx, f) }); err != nil {
		return err
	}
	r.version, r.entries[f.Path] = max(r.version, f.Version), f
	if !same {
		r.wake()
	}
	return nil
}

func (r *Review) drop(ctx context.Context, paths ...string) error {
	paths = slices.DeleteFunc(paths, func(path string) bool {
		_, ok := r.entries[path]
		return !ok
	})
	if len(paths) == 0 {
		return nil
	}
	ctx = context.WithoutCancel(ctx)
	err := r.store.Write(ctx, func(tx *store.Tx) error {
		for _, path := range paths {
			if err := store.DeleteReviewFile(ctx, tx, path); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	for _, path := range paths {
		delete(r.entries, path)
	}
	r.wake()
	return nil
}

func (r *Review) wake() {
	close(r.changed)
	r.changed = make(chan struct{})
}

func sameText(a, b *string) bool {
	return a == b || a != nil && b != nil && *a == *b
}

func inside(folder, path string) (string, bool) {
	rel, err := filepath.Rel(folder, path)
	return rel, err == nil && rel != "." && filepath.IsLocal(rel)
}

func canonical(path string) string {
	path = filepath.Clean(path)
	for dir, rest := path, ""; ; {
		if resolved, err := filepath.EvalSymlinks(dir); err == nil {
			return filepath.Join(resolved, rest)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return path
		}
		dir, rest = parent, filepath.Join(filepath.Base(dir), rest)
	}
}
