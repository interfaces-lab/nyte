package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const (
	// listLimit is how many files and folders a listing holds. A folder with
	// more is listed from the top down as far as this goes, and says so.
	listLimit = 200_000

	// restFor is how many times as long as a whole listing took the tree
	// waits before it makes another, so a folder that changes faster than it
	// can be read costs a fraction of a processor and not a whole one.
	restFor = 4
)

// Listed brings a watcher of a folder up to date through its cursor. A path
// is relative to Root and uses slashes, and a folder's ends in one.
type Listed struct {
	api.Object

	Cursor   Cursor `json:"cursor"`
	Snapshot bool   `json:"snapshot,omitzero"`
	Root     string `json:"root"`

	// Files are the files and folders that are new since the watcher's last
	// event, Ignored the new ones that git ignores, which are listed and
	// not looked into, and Removed the ones that are gone.
	Files   []string `json:"files"`
	Ignored []string `json:"ignored"`
	Removed []string `json:"removed"`

	// Truncated says the folder holds more than was listed.
	Truncated bool `json:"truncated,omitzero"`
}

// tree is one folder the workspace lists: the stream of file events that
// says what changed in it, the latest listing with the cursor that counts
// its changes, and what is pending for the next one.
type tree struct {
	root   string
	stream *fsevents.Stream

	// reading lets one listing be made at a time. rested is when the next
	// whole one may start.
	reading sync.Mutex
	rested  time.Time

	mu      sync.Mutex
	listing *listing
	cursor  Cursor
	woken   chan struct{}

	// full says the next listing reads everything; pending are the paths it
	// reads otherwise.
	full    bool
	pending map[string]struct{}
}

// listing is what a folder holds: the files and folders in it that git
// doesn't ignore, and the ignored ones, which are not looked into. Both are
// sorted. A folder in no repository has nothing ignored.
type listing struct {
	files, ignored []string
	truncated      bool
}

// tree finds the tree of a folder and starts watching it the first time.
func (w *Workspace) tree(folder string) (*tree, error) {
	if !filepath.IsAbs(folder) {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q; give an absolute path", folder)}
	}

	folder = filepath.Clean(folder)

	w.mu.Lock()
	defer w.mu.Unlock()

	if known, ok := w.trees[folder]; ok {
		return known, nil
	}

	if info, err := os.Stat(folder); err != nil || !info.IsDir() {
		return nil, &api.Error{Code: api.CodeNotFound, Message: folder + " is not a folder"}
	}

	// The cursor starts from the clock, as a repository's does, so it is
	// ahead of any this folder gave out before.
	t := &tree{root: folder, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{}), full: true, pending: map[string]struct{}{}}

	var err error

	t.stream, err = fsevents.Watch(fsevents.Options{
		Paths:   []string{folder},
		Exclude: []string{filepath.Join(folder, ".git", "objects"), filepath.Join(folder, ".git", "logs")},
		Latency: gather,
	}, t.changed)
	if err != nil {
		return nil, err
	}

	w.trees[folder] = t

	return t, nil
}

// drop stops watching a folder that is gone.
func (w *Workspace) drop(t *tree) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.trees[t.root] == t {
		delete(w.trees, t.root)
		t.stream.Close()
	}
}

func (w *Workspace) list(ctx context.Context, _ api.Owner, p folderParams) (Listed, error) {
	t, err := w.tree(p.Folder)
	if err != nil {
		return Listed{}, err
	}

	// A caller that made a file and then asks must see it; see status.
	t.stream.Flush()

	now, cursor, _, err := w.latest(ctx, t)
	if err != nil {
		return Listed{}, err
	}

	return Listed{Cursor: cursor, Snapshot: true, Root: t.root, Files: now.files, Ignored: now.ignored, Truncated: now.truncated}, nil
}

func (w *Workspace) watchFiles(ctx context.Context, _ api.Owner, p watchParams, emit func(Listed) error) (api.None, error) {
	t, err := w.tree(p.Folder)
	if err != nil {
		return api.None{}, err
	}

	// sent is the listing the watcher holds, which its next event is the
	// difference from. The server keeps no older ones, so a watcher that
	// comes back with anything but the latest cursor starts over.
	var sent *listing

	for first := true; ; first = false {
		now, cursor, wake, err := w.latest(ctx, t)
		if err != nil {
			return api.None{}, err
		}

		event := Listed{Cursor: cursor, Root: t.root, Truncated: now.truncated}

		switch {
		case sent == now || first && p.After != nil && *p.After == cursor:
		case sent == nil:
			event.Snapshot, event.Files, event.Ignored = true, now.files, now.ignored
			err = emit(event)
		default:
			event.Files, event.Ignored, event.Removed = now.since(sent)
			err = emit(event)
		}

		if err != nil {
			return api.None{}, err
		}

		sent = now

		select {
		case <-wake:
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

// latest reads a tree's listing. wake closes when it may have changed. A
// folder that is gone is not_found, and is watched no longer.
func (w *Workspace) latest(ctx context.Context, t *tree) (now *listing, cursor Cursor, wake <-chan struct{}, err error) {
	// The channel is taken before the listing is read, so a change between
	// the two still wakes the watcher.
	wake = t.wait()

	now, cursor, err = t.current(ctx)
	if errors.Is(err, fs.ErrNotExist) {
		w.drop(t)

		return nil, 0, nil, &api.Error{Code: api.CodeNotFound, Message: t.root + " is not a folder"}
	}

	return now, cursor, wake, err
}

// changed takes a batch of file events. A path under an ignored folder, or
// inside a git directory, changes nothing that is listed. A change to an
// ignore file or to the index changes what is ignored anywhere, so the next
// listing reads everything, as it does when too many paths are pending.
func (t *tree) changed(events []fsevents.Event) {
	t.mu.Lock()
	defer t.mu.Unlock()

	for _, event := range events {
		changed, err := filepath.Rel(t.root, event.Path)
		if err != nil || changed == ".." || strings.HasPrefix(changed, "../") {
			continue
		}

		changed = filepath.ToSlash(changed)

		switch {
		case event.Rescan, changed == ".", changed == ".git", changed == ".git/index", changed == ".git/info/exclude", path.Base(changed) == ".gitignore":
			t.full = true
		case strings.Contains("/"+changed+"/", "/.git/"):
		case t.listing != nil && t.listing.inIgnored(changed):
		case len(t.pending) >= pendingLimit:
			t.full = true
		default:
			t.pending[changed] = struct{}{}
		}
	}

	// Every batch wakes whoever waits: a file's follower cares about a
	// write that changes nothing in the listing.
	close(t.woken)
	t.woken = make(chan struct{})
}

// stir wakes whoever waits on the folder, for a change that is no file
// event: unsaved text.
func (t *tree) stir() {
	t.mu.Lock()
	defer t.mu.Unlock()

	close(t.woken)
	t.woken = make(chan struct{})
}

// wait returns a channel that closes the next time something in the folder
// has changed.
func (t *tree) wait() <-chan struct{} {
	t.mu.Lock()
	defer t.mu.Unlock()

	return t.woken
}

// current returns the listing as it is now, with the cursor that counts how
// often it has changed. Only what changed since the last listing is read
// again, and one caller at a time reads it for all.
func (t *tree) current(ctx context.Context) (*listing, Cursor, error) {
	t.reading.Lock()
	defer t.reading.Unlock()

	t.mu.Lock()
	held, cursor, full, paths := t.listing, t.cursor, t.full || t.listing == nil, t.pending
	t.full, t.pending = false, map[string]struct{}{}
	t.mu.Unlock()

	var (
		read *listing
		err  error
	)

	if full {
		read, err = t.readAll(ctx)
	} else {
		// Most events are a write to a file that is already listed, which
		// changes nothing here.
		maps.DeleteFunc(paths, func(changed string, _ struct{}) bool { return held.has(t.root, changed) })

		if len(paths) == 0 {
			return held, cursor, nil
		}

		read, err = t.readPaths(ctx, held, paths)
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	if err != nil {
		t.full = true

		return nil, 0, err
	}

	if held == nil || !held.equal(read) {
		t.listing = read
		t.cursor++
	}

	return t.listing, t.cursor, nil
}

// settle waits until the file events for everything written so far have
// been taken in, and returns the cursor after them.
func (t *tree) settle(ctx context.Context) (Cursor, error) {
	t.stream.Flush()

	_, cursor, err := t.current(ctx)

	return cursor, err
}

// readAll lists the whole folder: git says what is ignored, and the folders
// that aren't are read from the top down.
func (t *tree) readAll(ctx context.Context) (*listing, error) {
	select {
	case <-time.After(time.Until(t.rested)):
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	began := time.Now()

	if _, err := os.Stat(t.root); err != nil {
		return nil, fs.ErrNotExist
	}

	ignored, err := ignoredIn(ctx, t.root, nil)
	if err != nil {
		return nil, err
	}

	read := &listing{}
	read.walk(t.root, ".", ignored)
	read.sort()

	t.rested = time.Now().Add(restFor * time.Since(began))

	return read, nil
}

// readPaths lists some paths again and merges them into held: what held has
// at or under a path is replaced by what is there now.
func (t *tree) readPaths(ctx context.Context, held *listing, paths map[string]struct{}) (*listing, error) {
	ignored, err := ignoredIn(ctx, t.root, slices.Collect(maps.Keys(paths)))
	if err != nil {
		return nil, err
	}

	elsewhere := func(listed string) bool { return !under(strings.TrimSuffix(listed, "/"), paths) }
	read := &listing{truncated: held.truncated}

	for listed := range ignored {
		if listed != "./" {
			read.ignored = append(read.ignored, listed)
		}
	}

	for _, listed := range held.files {
		if elsewhere(listed) {
			read.files = append(read.files, listed)
		}
	}

	for _, listed := range held.ignored {
		if elsewhere(listed) {
			read.ignored = append(read.ignored, listed)
		}
	}

	for changed := range paths {
		info, err := os.Lstat(filepath.Join(t.root, changed))
		if err != nil || beneath(changed, ignored) || whole(ignored) && strings.Contains(changed, "/") {
			continue
		}

		// A path can arrive before the folder it is in, or without it.
		for dir := path.Dir(changed); dir != "."; dir = path.Dir(dir) {
			read.files = append(read.files, dir+"/")
		}

		switch _, skipped := ignored[changed+"/"]; {
		case skipped:
		case info.IsDir() && whole(ignored):
			read.ignored = append(read.ignored, changed+"/")
		case info.IsDir():
			read.files = append(read.files, changed+"/")
			read.walk(t.root, changed, ignored)
		default:
			read.list(changed, info.Mode(), ignored)
		}
	}

	read.sort()

	return read, nil
}

// ignoredIn asks git which files and folders under root match its ignore
// rules, at, under or above some paths when any are given. An ignored
// folder is named once, with a slash, and not looked into. A folder in no repository has
// nothing ignored. For a root that is itself ignored git answers "./", and
// then everything in it is: see whole.
func ignoredIn(ctx context.Context, root string, paths []string) (map[string]struct{}, error) {
	out, err := ask(ctx, root, []string{"GIT_LITERAL_PATHSPECS=1"}, nil, append([]string{"ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--"}, paths...)...)
	if _, ok := errors.AsType[*gitFailed](err); ok {
		return nil, nil
	}

	if err != nil {
		return nil, err
	}

	listed := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	slices.Sort(listed)

	ignored := map[string]struct{}{}

	// git also names each folder that holds nothing but ignored files, and
	// then what is in it. Such a folder isn't ignored itself: a new file in
	// it wouldn't be. What is under it sorts right after it.
	for i, path := range listed {
		if path != "" && (i+1 == len(listed) || !strings.HasSuffix(path, "/") || path == "./" || !strings.HasPrefix(listed[i+1], path)) {
			ignored[path] = struct{}{}
		}
	}

	return ignored, nil
}

// walk lists what is under a folder, level by level, so a listing cut short
// has the top of the tree whole. An ignored folder and a git directory are
// not entered, and a symbolic link is a file wherever it points.
func (l *listing) walk(root, start string, ignored map[string]struct{}) {
	for queue := []string{start}; len(queue) > 0; queue = queue[1:] {
		// A folder that can't be read, or went while its turn came, has
		// nothing to list.
		entries, _ := os.ReadDir(filepath.Join(root, queue[0]))

		for _, entry := range entries {
			if entry.Name() == ".git" {
				continue
			}

			if len(l.files)+len(l.ignored) >= listLimit {
				l.truncated = true

				return
			}

			listed := path.Join(queue[0], entry.Name())

			if _, skipped := ignored[listed+"/"]; entry.IsDir() && !skipped && !whole(ignored) {
				queue = append(queue, listed)
			}

			l.list(listed, entry.Type(), ignored)
		}
	}
}

// list adds one path: a folder with a slash, a file or a link as it is, and
// anything else, such as a socket, not at all.
func (l *listing) list(listed string, mode fs.FileMode, ignored map[string]struct{}) {
	switch {
	case mode.IsDir():
		listed += "/"
	case !mode.IsRegular() && mode&fs.ModeSymlink == 0:
		return
	}

	if _, ok := ignored[listed]; ok || whole(ignored) {
		l.ignored = append(l.ignored, listed)
	} else {
		l.files = append(l.files, listed)
	}
}

func (l *listing) sort() {
	slices.Sort(l.files)
	slices.Sort(l.ignored)

	l.files, l.ignored = slices.Compact(l.files), slices.Compact(l.ignored)
}

func (l *listing) equal(other *listing) bool {
	return l.truncated == other.truncated && slices.Equal(l.files, other.files) && slices.Equal(l.ignored, other.ignored)
}

// has reports whether a path is listed as what the folder has there now: a
// file that is still a file, or an ignored folder that is still a folder.
// Such a path's event changes nothing in the listing.
func (l *listing) has(root, changed string) bool {
	info, err := os.Lstat(filepath.Join(root, changed))
	if err != nil {
		return false
	}

	if info.IsDir() {
		_, ok := slices.BinarySearch(l.ignored, changed+"/")

		return ok
	}

	_, listed := slices.BinarySearch(l.files, changed)
	_, ignored := slices.BinarySearch(l.ignored, changed)

	return listed || ignored
}

// inIgnored reports whether a path is inside a folder listed as ignored.
func (l *listing) inIgnored(changed string) bool {
	for dir := path.Dir(changed); dir != "."; dir = path.Dir(dir) {
		if _, ok := slices.BinarySearch(l.ignored, dir+"/"); ok {
			return true
		}
	}

	return false
}

// whole reports whether git ignores the root itself. Each thing in it is
// then listed as ignored and none is looked into, so listing an ignored
// folder shows one level of it, however much is below.
func whole(ignored map[string]struct{}) bool {
	_, ok := ignored["./"]

	return ok
}

// beneath reports whether a path is inside one of some ignored folders.
func beneath(changed string, ignored map[string]struct{}) bool {
	for dir := path.Dir(changed); dir != "."; dir = path.Dir(dir) {
		if _, ok := ignored[dir+"/"]; ok {
			return true
		}
	}

	return false
}

// since lists what a watcher holding another listing needs to hold this
// one: the paths that are new on each side, and the ones on neither now. A
// path that went from one side to the other is new on that side only.
func (l *listing) since(held *listing) (files, ignored, removed []string) {
	files, left := apart(held.files, l.files)
	ignored, lifted := apart(held.ignored, l.ignored)

	for _, gone := range left {
		if _, ok := slices.BinarySearch(l.ignored, gone); !ok {
			removed = append(removed, gone)
		}
	}

	for _, gone := range lifted {
		if _, ok := slices.BinarySearch(l.files, gone); !ok {
			removed = append(removed, gone)
		}
	}

	slices.Sort(removed)

	return files, ignored, removed
}

// apart compares two sorted lists: what only now has, and what only held
// has.
func apart(held, now []string) (added, gone []string) {
	for _, listed := range now {
		for len(held) > 0 && held[0] < listed {
			gone = append(gone, held[0])
			held = held[1:]
		}

		if len(held) > 0 && held[0] == listed {
			held = held[1:]

			continue
		}

		added = append(added, listed)
	}

	return added, append(gone, held...)
}
