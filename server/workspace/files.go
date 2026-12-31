package workspace

import (
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const (
	listLimit    = 200_000
	restFor      = 4
	pendingLimit = 64
)

type tree struct {
	lease
	root          string
	stream        *fsevents.Stream
	reading, mu   sync.Mutex
	rested        time.Time
	listing       *listing
	cursor        Cursor
	woken, listed chan struct{}
	full          bool
	pending       map[string]struct{}
	// unsettled says a file was written here whose write the watch was not
	// waited for.
	unsettled atomic.Bool
	// writes is the workspace's count of writes, which the watch adds to.
	writes *atomic.Uint64
}

type listing struct {
	files, ignored []string
	// unreadable is the folders in files that the system keeps the server out of.
	unreadable []string
	truncated  bool
	// partial says the listing is the paths nearest the top of a folder that
	// is still being walked for the rest.
	partial bool
}

type seenPath struct {
	path string
	mode fs.FileMode
}

func (w *Workspace) tree(folder string) (*tree, func(), error) {
	folder, err := absFolder(folder)
	if err != nil {
		return nil, nil, err
	}
	w.mu.Lock()
	if t, ok := w.trees[folder]; ok {
		t.hold()
		w.mu.Unlock()
		return t, t.release, nil
	}
	w.mu.Unlock()

	if info, err := os.Stat(folder); err != nil || !info.IsDir() {
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: folder + " is not a folder"}
	}
	made := &tree{root: folder, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{}), listed: make(chan struct{}), full: true, pending: map[string]struct{}{}, writes: &w.writes}
	exclude := []string{filepath.Join(folder, ".git", "objects"), filepath.Join(folder, ".git", "logs")}
	for dir := range systemDirs(folder) {
		exclude = append(exclude, joinRoot(folder, strings.TrimSuffix(dir, "/")))
	}
	made.stream, err = fsevents.Watch(fsevents.Options{Paths: []string{folder}, Exclude: exclude}, made.changed)
	if err != nil {
		return nil, nil, err
	}

	w.mu.Lock()
	defer w.mu.Unlock()
	t, ok := w.trees[folder]
	if ok {
		made.stream.Close()
	} else {
		t = made
		t.release = w.letGo(&t.lease, func() { w.unwatch(t) })
		w.trees[folder] = t
	}
	t.hold()
	return t, t.release, nil
}

func (w *Workspace) unwatch(t *tree) {
	if w.trees[t.root] == t {
		delete(w.trees, t.root)
		t.close()
		t.stream.Close()
		t.stir()
	}
}

func (w *Workspace) latest(ctx context.Context, t *tree) (*listing, Cursor, <-chan struct{}, error) {
	wake := t.waitOn(&t.listed)
	now, cursor, err := t.current(ctx)
	if errors.Is(err, fs.ErrNotExist) {
		w.mu.Lock()
		w.unwatch(t)
		w.mu.Unlock()
		return nil, 0, nil, &api.Error{Code: api.CodeNotFound, Message: t.root + " is not a folder"}
	}
	return now, cursor, wake, err
}

func (t *tree) changed(events []fsevents.Event) {
	t.mu.Lock()
	defer t.mu.Unlock()
	wakeListing, wakeDisk, wrote := false, false, false
	for _, event := range events {
		changed, ok := relPath(t.root, event.Path)
		if !ok {
			continue
		}
		isIgnore := changed == ".gitignore" || strings.HasSuffix(changed, "/.gitignore")
		switch {
		case event.Rescan, changed == ".", isIgnore:
			t.full, wakeListing, wakeDisk, wrote = true, true, true, true
		case changed == ".git", changed == ".git/index", changed == ".git/info/exclude":
			t.full, wakeListing, wakeDisk = true, true, true
		case strings.Contains("/"+changed+"/", "/.git/"):
		case t.listing != nil && ancestorMatches(changed, func(dir string) bool { return hasSorted(t.listing.ignored, dir) }):
			wakeDisk = true
		case len(t.pending) >= pendingLimit:
			t.full, wakeListing, wakeDisk, wrote = true, true, true, true
		default:
			t.pending[changed] = struct{}{}
			wakeListing, wakeDisk, wrote = true, true, true
		}
	}
	if wrote {
		t.writes.Add(1)
	}
	if wakeListing {
		wakeChan(&t.listed)
	}
	if wakeDisk {
		wakeChan(&t.woken)
	}
}

func (t *tree) stir() {
	t.mu.Lock()
	defer t.mu.Unlock()
	wakeChan(&t.woken)
	wakeChan(&t.listed)
}

func (t *tree) wait() <-chan struct{} { return t.waitOn(&t.woken) }

func (t *tree) waitOn(ch *chan struct{}) <-chan struct{} {
	t.mu.Lock()
	defer t.mu.Unlock()
	return *ch
}

func (t *tree) current(ctx context.Context) (*listing, Cursor, error) {
	t.reading.Lock()
	defer t.reading.Unlock()
	t.mu.Lock()
	last, cursor, full := t.listing, t.cursor, t.full || t.listing == nil
	var paths map[string]struct{}
	if len(t.pending) > 0 {
		paths, t.pending = t.pending, map[string]struct{}{}
	}
	t.full = false
	t.mu.Unlock()
	if !full && len(paths) == 0 {
		return last, cursor, nil
	}
	var (
		read    *listing
		changed bool
		err     error
	)
	if full {
		if wait := time.Until(t.rested); wait > 0 {
			err = sleepCtx(ctx, wait)
		}
		began := time.Now()
		if err == nil {
			if _, statErr := os.Stat(t.root); statErr != nil {
				err = fs.ErrNotExist
			}
		}
		if err == nil && last == nil {
			read, err = t.preview(ctx)
			changed = read != nil
		}
		if err == nil && read == nil {
			var ignored map[string]bool
			if ignored, err = Ignored(ctx, t.root, nil); err == nil {
				if ignored == nil {
					ignored = map[string]bool{}
				}
				maps.Copy(ignored, systemDirs(t.root))
				read = &listing{}
				read.walk(t.root, ".", ignored, listLimit)
				slices.Sort(read.files)
				slices.Sort(read.ignored)
				slices.Sort(read.unreadable)
				read.files, read.ignored = slices.Compact(read.files), slices.Compact(read.ignored)
				t.rested = time.Now().Add(restFor * time.Since(began))
				changed = last == nil || last.partial || last.truncated != read.truncated || !slices.Equal(last.files, read.files) || !slices.Equal(last.ignored, read.ignored) || !slices.Equal(last.unreadable, read.unreadable)
			}
		}
	} else {
		read, changed, err = t.incremental(ctx, last, paths)
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if err != nil {
		t.full = true
		return nil, 0, err
	}
	if changed {
		t.listing = read
		t.cursor++
	}
	t.full = t.full || t.listing.partial
	return t.listing, t.cursor, nil
}

const previewLimit = 2_000

// preview lists the paths nearest the top of a folder that holds more than
// previewLimit, so that they can be sent before the whole folder is walked. It
// is nil for a smaller folder. Git is asked by its rules alone, as git
// check-ignore takes a millisecond a path in a large index: a tracked file
// that a rule names is ignored here until the whole folder is listed.
func (t *tree) preview(ctx context.Context) (*listing, error) {
	skipped := systemDirs(t.root)
	var seen listing
	seen.walk(t.root, ".", skipped, previewLimit)
	if !seen.truncated {
		return nil, nil
	}
	names := make([]string, len(seen.files))
	for i, path := range seen.files {
		names[i] = strings.TrimSuffix(path, "/")
	}
	ignored, err := ignoredAmong(ctx, t.root, names, "--no-index")
	if err != nil {
		return nil, err
	}
	maps.Copy(ignored, skipped)
	read := &listing{ignored: seen.ignored, partial: true}
	inIgnored := func(path string) bool {
		return ancestorMatches(strings.TrimSuffix(path, "/"), func(dir string) bool { return ignored[dir] })
	}
	for _, path := range seen.files {
		switch {
		case inIgnored(path):
		case ignored[path]:
			read.ignored = append(read.ignored, path)
		default:
			read.files = append(read.files, path)
		}
	}
	read.unreadable = slices.DeleteFunc(seen.unreadable, func(path string) bool { return ignored[path] || inIgnored(path) })
	slices.Sort(read.files)
	slices.Sort(read.ignored)
	slices.Sort(read.unreadable)
	return read, nil
}

func (t *tree) incremental(ctx context.Context, prev *listing, paths map[string]struct{}) (*listing, bool, error) {
	var present []seenPath
	for changed := range paths {
		// What Lstat finds through a link is listed where it is, not here.
		if throughLink(t.root, changed) {
			continue
		}
		info, err := os.Lstat(joinRoot(t.root, changed))
		if err != nil || !ordinary(info.Mode()) {
			continue
		}
		if info.IsDir() && hasSorted(prev.ignored, changed+"/") || !info.IsDir() && (hasSorted(prev.files, changed) || hasSorted(prev.ignored, changed)) {
			delete(paths, changed)
			continue
		}
		present = append(present, seenPath{changed, info.Mode()})
	}
	if len(paths) == 0 {
		return prev, false, nil
	}
	var ignored map[string]bool
	if len(present) > 0 {
		query := make([]string, len(present))
		for i, item := range present {
			query[i] = item.path
		}
		var err error
		if ignored, err = Ignored(ctx, t.root, query); err != nil {
			return nil, false, err
		}
	}
	var delta listing
	for listed := range ignored {
		if listed != "./" {
			delta.ignored = append(delta.ignored, listed)
		}
	}
	budget := max(0, listLimit-len(prev.files)-len(prev.ignored))
	for _, item := range present {
		if ancestorMatches(item.path, func(dir string) bool { return ignored[dir] }) || ignored["./"] && strings.Contains(item.path, "/") {
			continue
		}
		for i := len(item.path) - 1; i >= 0; i-- {
			if item.path[i] == '/' {
				delta.files = append(delta.files, item.path[:i+1])
			}
		}
		delta.list(item.path, item.mode, ignored)
		if item.mode.IsDir() && !ignored[item.path+"/"] && !ignored["./"] {
			delta.walk(t.root, item.path, ignored, budget)
		}
	}
	files, filesChanged := mergeListing(prev.files, paths, delta.files)
	ignoredList, ignoredChanged := mergeListing(prev.ignored, paths, delta.ignored)
	unreadable, unreadableChanged := mergeListing(prev.unreadable, paths, delta.unreadable)
	if len(unreadable) == 0 {
		unreadable = nil
	}
	truncated := prev.truncated || delta.truncated
	if !filesChanged && !ignoredChanged && !unreadableChanged && truncated == prev.truncated {
		return prev, false, nil
	}
	return &listing{files: files, ignored: ignoredList, unreadable: unreadable, truncated: truncated}, true, nil
}

// throughLink says whether what is above path in root is no longer all folders.
func throughLink(root, path string) bool {
	return ancestorMatches(path, func(dir string) bool {
		info, err := os.Lstat(joinRoot(root, strings.TrimSuffix(dir, "/")))
		return err != nil || !info.IsDir()
	})
}

func mergeListing(prev []string, paths map[string]struct{}, added []string) ([]string, bool) {
	merged := slices.DeleteFunc(slices.Clone(prev), func(listed string) bool { return under(strings.TrimSuffix(listed, "/"), paths) })
	merged = append(merged, added...)
	slices.Sort(merged)
	merged = slices.Compact(merged)
	if slices.Equal(prev, merged) {
		return prev, false
	}
	return merged, true
}

func (t *tree) settle(ctx context.Context) (Cursor, error) {
	t.stream.Flush()
	for {
		now, cursor, err := t.current(ctx)
		if err != nil || !now.partial {
			return cursor, err
		}
	}
}

// systemDirs is the folders under root that macOS and its apps write to and the
// owner doesn't: listed, but neither walked nor watched, as an ignored folder is.
func systemDirs(root string) map[string]bool {
	dirs := map[string]bool{}
	home, err := os.UserHomeDir()
	if err != nil {
		return dirs
	}
	for _, name := range []string{"Library", ".Trash"} {
		if dir, ok := relPath(root, filepath.Join(home, name)); ok && dir != "." {
			dirs[dir+"/"] = true
		}
	}
	return dirs
}

func Ignored(ctx context.Context, root string, paths []string) (map[string]bool, error) {
	out, err := look(ctx, root, []string{"GIT_LITERAL_PATHSPECS=1"}, nil, append([]string{"ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--"}, paths...)...)
	if _, ok := errors.AsType[*gitError](err); ok {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	listed := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	slices.Sort(listed)
	ignored := map[string]bool{}
	for i, p := range listed {
		if p != "" && (i+1 == len(listed) || !strings.HasSuffix(p, "/") || p == "./" || !strings.HasPrefix(listed[i+1], p)) {
			ignored[p] = true
		}
	}
	return ignored, nil
}

func IgnoredIn(ctx context.Context, dir string) (map[string]bool, bool, error) {
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, false, err
	}
	g, err := GitOf(ctx, resolved)
	if err != nil || g.Top == "" {
		return nil, false, err
	}
	top := g.Top
	rel, err := filepath.Rel(top, resolved)
	if err != nil {
		return nil, false, err
	}

	// git ls-files run from inside an ignored folder fails, so ask from the top.
	var paths []string
	prefix := ""
	if rel != "." {
		paths, prefix = []string{rel}, filepath.ToSlash(rel)+"/"
	}
	ignored, err := Ignored(ctx, top, paths)
	if err != nil {
		return nil, false, err
	}
	whole := false
	for i := range len(prefix) {
		if prefix[i] == '/' && ignored[prefix[:i+1]] {
			whole = true
		}
	}
	below := map[string]bool{}
	for path := range ignored {
		if name, ok := strings.CutPrefix(path, prefix); ok && name != "" {
			below[name] = true
		}
	}
	return below, whole, nil
}

func (l *listing) walk(root, start string, ignored map[string]bool, limit int) {
	for queue := []string{start}; len(queue) > 0; queue = queue[1:] {
		dir := queue[0]
		entries, err := os.ReadDir(joinRoot(root, dir))
		if errors.Is(err, fs.ErrPermission) && dir != "." {
			l.unreadable = append(l.unreadable, dir+"/")
		}
		for _, entry := range entries {
			name := entry.Name()
			if name == ".git" {
				continue
			}
			if len(l.files)+len(l.ignored) >= limit {
				l.truncated = true
				return
			}
			listed := name
			if dir != "." {
				listed = dir + "/" + name
			}
			if entry.IsDir() && !ignored[listed+"/"] && !ignored["./"] {
				queue = append(queue, listed)
			}
			l.list(listed, entry.Type(), ignored)
		}
	}
}

func (l *listing) list(listed string, mode fs.FileMode, ignored map[string]bool) {
	if mode.IsDir() {
		listed += "/"
	} else if !ordinary(mode) {
		return
	}
	if ignored[listed] || ignored["./"] {
		l.ignored = append(l.ignored, listed)
	} else {
		l.files = append(l.files, listed)
	}
}

func hasSorted(s []string, x string) bool {
	_, ok := slices.BinarySearch(s, x)
	return ok
}

func ancestorMatches(p string, match func(string) bool) bool {
	for i := 0; ; {
		slash := strings.IndexByte(p[i:], '/')
		if slash < 0 {
			return false
		}
		i += slash + 1
		if match(p[:i]) {
			return true
		}
	}
}
