// Package review keeps the review ledger: for every file agents changed that
// the owner hasn't reviewed all of, the text the owner last accepted, its
// base. What waits for review is the difference between a file's base and the
// file as it is, which clients compute and show hunk by hunk. The owner keeps
// changes with review.keep, and undoes them by editing the file and saving it
// through the API, which folds the owner's change into the base. Entries carry
// across turns and never hold up a run.
package review

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// Review is the service that keeps the ledger. It is safe for concurrent
// use.
type Review struct {
	store *store.Store
	files *workspace.Workspace

	// mu guards the fields below. Take it after files.Exclusive, never
	// before.
	mu      sync.Mutex
	entries map[string]store.ReviewFile
	// version is the last version given to an entry.
	version int64
	// changed is closed and made again when an entry changes.
	changed chan struct{}
}

// New returns the service, which keeps its entries in s and reads and folds
// the files of files. Load it before it serves.
func New(s *store.Store, files *workspace.Workspace) *Review {
	return &Review{store: s, files: files, entries: map[string]store.ReviewFile{}, changed: make(chan struct{})}
}

// Load reads the entries a server before this one kept. Call it once, before
// the service serves.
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

// File is a file waiting for review, as review.watch sends it.
type File struct {
	Path     string    `json:"path" jsonschema:"the file's path, relative to folder, with slashes"`
	Base     *string   `json:"base,omitzero" jsonschema:"the file's text as the owner last accepted it. It is absent when an agent made the file and none of it is kept yet, or when it is too_large"`
	TooLarge bool      `json:"too_large,omitzero" jsonschema:"base is over 8 MB, the most files.read reads, so it is left out"`
	Created  bool      `json:"created" jsonschema:"an agent made the file, which wasn't there when it was first changed"`
	Chats    []id.Chat `json:"chats" jsonschema:"the chats whose agents wrote the file, oldest first"`
	Version  int64     `json:"version" jsonschema:"changes with every change to the file's entry; pass it to review.keep"`
}

// View is every file under a folder waiting for review, by path.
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

type keptFile struct {
	api.Object

	Version int64 `json:"version,omitzero" jsonschema:"the entry's new version, absent when nothing is left to review and the entry is gone"`
}

type keptAll struct {
	api.Object

	Kept int `json:"kept" jsonschema:"how many files had changes waiting"`
}

// Methods returns the API methods the service serves.
func (r *Review) Methods() []api.Method {
	return []api.Method{
		api.Stream("review.watch", "Follow the files under folder that agents changed and the owner hasn't reviewed all of. Each has its path, relative to folder with slashes; its base, the text the owner last accepted; created when an agent made it, with no base while none of it is kept; the chats whose agents wrote it, oldest first; and a version, which changes with every change to its entry. What waits for review is the difference between base, or no file when base is absent, and the file as it is now: compute it, and show it hunk by hunk. A base over 8 MB, the most files.read reads, is left out and the file says too_large. The owner's own writes through files.write, documents.save and PUT /api/files are folded into base where they don't touch an agent's change, so they never show as an agent's. Writes from outside the server, such as another editor's, are not folded and show in the difference. To undo a change, put its lines back as base has them and save: once the file is as base has it, its entry is gone. To undo a file an agent made, remove it with files.remove, which drops its entry. files.move takes an entry along. Changes wait across turns and never hold up a run. The first event lists every file, and another comes, with every file again, whenever one under folder changes: replace what you hold. folder is an absolute path. Cancel the request to stop.", r.watch, api.Repeatable),
		api.Define("review.keep", "Keep agents' changes to a file, at path relative to folder. With base, that text becomes the file's base: send the base you hold with the hunks the owner kept applied, and the hunks left still wait. Without base, everything waiting in the file is kept. When nothing is left to review, because base was left out or is the file as it is now, the entry is gone and the answer has no version. Otherwise, version is the entry's new one. version is the entry's version as review.watch last sent it: when the entry changed since, the call is a conflict that changes nothing, so take the next event and keep again. A path with no entry is not_found, and one that leads out of folder is bad_request.", r.keep),
		api.Define("review.keep_all", "Keep every change waiting in the files under folder, whatever they hold now, and drop their entries. The answer says how many files had changes waiting. folder is an absolute path.", r.keepAll, api.Repeatable),
	}
}

func (r *Review) watch(ctx context.Context, _ api.Owner, p folderParams, emit func(View) error) (api.None, error) {
	folder := canonical(string(p.Folder))
	var sent []int64
	for {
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
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (r *Review) keep(ctx context.Context, _ api.Owner, p keepParams) (keptFile, error) {
	if !filepath.IsLocal(p.Path) {
		return keptFile{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside folder", p.Path)}
	}
	path := canonical(filepath.Join(string(p.Folder), p.Path))
	var kept keptFile
	var err error
	r.files.Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		f, ok := r.entries[path]
		switch {
		case !ok:
			err = &api.Error{Code: api.CodeNotFound, Message: p.Path + " has no changes waiting for review"}
		case f.Version != p.Version:
			err = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is at version %d, not %d; review what changed and keep it again", p.Path, f.Version, p.Version)}
		case p.Base == nil:
			err = r.drop(ctx, path)
		default:
			f.Base = p.Base
			err = r.commit(ctx, f)
			kept.Version = r.entries[path].Version
		}
	})
	return kept, err
}

func (r *Review) keepAll(ctx context.Context, _ api.Owner, p folderParams) (keptAll, error) {
	folder := canonical(string(p.Folder))
	var kept keptAll
	var err error
	r.files.Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		gone := r.under(folder)
		kept.Kept = len(gone)
		err = r.drop(ctx, gone...)
	})
	return kept, err
}

// Written records that an agent of chat wrote path, an absolute path, which
// held oldText before and holds newText now, nil when it wasn't there. A file
// with no entry gets one whose base is oldText, unless the write changed
// nothing; a file with one keeps its base. Either way the entry is dropped
// when the file is as its base has it.
func (r *Review) Written(ctx context.Context, chat id.Chat, path string, oldText, newText *string) {
	if !filepath.IsAbs(path) {
		return
	}
	path = canonical(path)
	r.files.Exclusive(func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		f, ok := r.entries[path]
		if !ok {
			if sameText(oldText, newText) {
				return
			}
			f = store.ReviewFile{Path: path, Base: oldText, Created: oldText == nil}
		}
		if !slices.Contains(f.Chats, chat) {
			f.Chats = append(slices.Clone(f.Chats), chat)
		}
		_ = r.commit(ctx, f)
	})
}

// Reviewing reports whether path, an absolute path, has an entry.
func (r *Review) Reviewing(path string) bool {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.entries[path]
	return ok
}

// Saved folds the owner's change to path, from prev to next, into its base
// where it doesn't touch an agent's change, so the owner's own edit doesn't
// wait for review, and an agent's change the owner put back as base has it
// is gone. Where the two touch, base stays and the owner's lines wait for
// review as the agent's. It is called while no edit or other write runs.
func (r *Review) Saved(ctx context.Context, path string, prev, next []byte) {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	f, ok := r.entries[path]
	if !ok {
		return
	}
	var base []byte
	if f.Base != nil {
		base = []byte(*f.Base)
	}
	if folded, err := workspace.Fold(context.WithoutCancel(ctx), base, prev, next); err == nil && (f.Base != nil || len(folded) > 0) {
		f.Base = new(string(folded))
	}
	_ = r.commit(ctx, f)
}

// Moved moves the entries at from, a file or a folder, to the same places
// under to, and gives each a new version.
func (r *Review) Moved(ctx context.Context, from, to string) {
	ctx, from, to = context.WithoutCancel(ctx), canonical(from), canonical(to)
	r.mu.Lock()
	defer r.mu.Unlock()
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

// Removed drops the entries of path, a file or a folder.
func (r *Review) Removed(ctx context.Context, path string) {
	path = canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	_ = r.drop(ctx, r.under(path)...)
}

// under lists the paths of the entries at path or inside it. Hold r.mu.
func (r *Review) under(path string) []string {
	var found []string
	for at := range r.entries {
		if _, ok := inside(path, at); ok || at == path {
			found = append(found, at)
		}
	}
	return found
}

// commit saves f as its path's entry, or drops the entry when the file is as
// f's base has it. An entry that would stay as it is isn't saved again. Hold
// r.mu.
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
	if was, ok := r.entries[f.Path]; ok && slices.Equal(was.Chats, f.Chats) && sameText(was.Base, f.Base) {
		return nil
	}
	f.Version = r.version + 1
	if err := r.store.Write(ctx, func(tx *store.Tx) error { return store.PutReviewFile(ctx, tx, f) }); err != nil {
		return err
	}
	r.version, r.entries[f.Path] = f.Version, f
	r.wake()
	return nil
}

// drop deletes the entries of paths that there are. Hold r.mu.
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

// wake tells the watches an entry changed. Hold r.mu.
func (r *Review) wake() {
	close(r.changed)
	r.changed = make(chan struct{})
}

func sameText(a, b *string) bool {
	return a == b || a != nil && b != nil && *a == *b
}

// inside reports where path is inside folder, and false when it isn't.
func inside(folder, path string) (string, bool) {
	rel, err := filepath.Rel(folder, path)
	return rel, err == nil && rel != "." && filepath.IsLocal(rel)
}

// canonical is path with its symbolic links resolved, as far as it is there,
// so one file has one entry however it is reached, as an agent writes it or
// as the owner's folder names it.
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
