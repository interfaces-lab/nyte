package workspace

import (
	"cmp"
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const (
	listLimit = 200_000
	restFor   = 4
)

type FilesChange struct {
	api.Object
	Cursor  Cursor   `json:"cursor"`
	Root    string   `json:"root"`
	Folders []string `json:"folders"`
}

type Listed struct {
	api.Object
	Cursor    Cursor   `json:"cursor"`
	Root      string   `json:"root"`
	Files     []string `json:"files"`
	Ignored   []string `json:"ignored"`
	Truncated bool     `json:"truncated,omitzero"`
}

type tree struct {
	lease
	root                   string
	stream                 *fsevents.Stream
	reading, mu            sync.Mutex
	rested                 time.Time
	listing                *listing
	cursor                 Cursor
	woken, listed          chan struct{}
	waiting, listedWaiting bool
	full                   bool
	pending, spare         map[string]struct{}
}

type listing struct {
	files, ignored []string
	truncated      bool
}

type seenPath struct {
	path string
	mode fs.FileMode
}

type span struct{ lo, hi int }

func (w *Workspace) tree(folder string) (*tree, func(), error) {
	folder, err := absFolder(folder)
	if err != nil {
		return nil, nil, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	t, ok := w.trees[folder]
	if !ok {
		if info, statErr := os.Stat(folder); statErr != nil || !info.IsDir() {
			return nil, nil, &api.Error{Code: api.CodeNotFound, Message: folder + " is not a folder"}
		}
		t = &tree{root: folder, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{}), listed: make(chan struct{}), full: true, pending: map[string]struct{}{}}
		t.stream, err = fsevents.Watch(fsevents.Options{Paths: []string{folder}, Exclude: []string{filepath.Join(folder, ".git", "objects"), filepath.Join(folder, ".git", "logs")}, Latency: gather}, t.changed)
		if err != nil {
			return nil, nil, err
		}
		w.trees[folder] = t
	}
	if t.release == nil {
		t.release = w.letGo(&t.lease, func() { w.unwatch(t) })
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

func (w *Workspace) list(ctx context.Context, _ api.Owner, p folderParams) (Listed, error) {
	t, letGo, err := w.tree(p.Folder)
	if err != nil {
		return Listed{}, err
	}
	defer letGo()
	t.stream.Flush()
	now, cursor, _, err := w.latest(ctx, t)
	if err != nil {
		return Listed{}, err
	}
	return Listed{Cursor: cursor, Root: t.root, Files: now.files, Ignored: now.ignored, Truncated: now.truncated}, nil
}

func (w *Workspace) watchFiles(ctx context.Context, _ api.Owner, p folderParams, emit func(FilesChange) error) (api.None, error) {
	t, letGo, err := w.tree(p.Folder)
	if err != nil {
		return api.None{}, err
	}
	defer letGo()
	var sent *listing
	for {
		now, cursor, wake, err := w.latest(ctx, t)
		if err != nil {
			return api.None{}, err
		}
		if sent != now {
			event := FilesChange{Cursor: cursor, Root: t.root, Folders: []string{}}
			if sent != nil {
				event.Folders = changedFolders(sent, now)
			}
			if sent == nil || len(event.Folders) > 0 {
				if emitErr := emit(event); emitErr != nil {
					return api.None{}, emitErr
				}
			}
		}
		sent = now
		if waitErr := waitSettled(ctx, wake); waitErr != nil {
			return api.None{}, waitErr
		}
	}
}

// changedFolders names the folders whose entries differ between two
// listings, sorted, each with a trailing slash and the root as "".
func changedFolders(before, after *listing) []string {
	folders := map[string]bool{}
	for _, lists := range [][2][]string{{before.files, after.files}, {before.ignored, after.ignored}} {
		old, now := lists[0], lists[1]
		for len(old)+len(now) > 0 {
			var path string
			switch {
			case len(now) == 0 || len(old) > 0 && old[0] < now[0]:
				path, old = old[0], old[1:]
			case len(old) == 0 || now[0] < old[0]:
				path, now = now[0], now[1:]
			default:
				old, now = old[1:], now[1:]
				continue
			}
			at := strings.LastIndexByte(strings.TrimSuffix(path, "/"), '/')
			folders[path[:at+1]] = true
		}
	}
	return slices.Sorted(maps.Keys(folders))
}

func (w *Workspace) latest(ctx context.Context, t *tree) (*listing, Cursor, <-chan struct{}, error) {
	wake := t.waitOn(&t.listed, &t.listedWaiting)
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
	wakeListing, wakeDisk := false, false
	for _, event := range events {
		if t.full && wakeListing && wakeDisk {
			break
		}
		changed, ok := relPath(t.root, event.Path)
		if !ok {
			continue
		}
		isIgnore := len(changed) >= 10 && changed[len(changed)-1] == 'e' && strings.HasSuffix(changed, ".gitignore") && (len(changed) == 10 || changed[len(changed)-11] == '/')
		switch {
		case event.Rescan, changed == ".", changed == ".git", changed == ".git/index", changed == ".git/info/exclude", isIgnore:
			t.full, wakeListing, wakeDisk = true, true, true
		case inGitDir(changed):
		case t.listing != nil && ancestorMatches(changed, func(dir string) bool { return hasSorted(t.listing.ignored, dir) }):
			wakeDisk = true
		case len(t.pending) >= pendingLimit:
			t.full, wakeListing, wakeDisk = true, true, true
		default:
			if t.pending == nil {
				t.pending = map[string]struct{}{}
			}
			t.pending[changed] = struct{}{}
			wakeListing, wakeDisk = true, true
		}
	}
	if wakeListing {
		wakeChan(&t.listed, &t.listedWaiting)
	}
	if wakeDisk {
		wakeChan(&t.woken, &t.waiting)
	}
}

func (t *tree) stir() {
	t.mu.Lock()
	defer t.mu.Unlock()
	wakeChan(&t.woken, &t.waiting)
	wakeChan(&t.listed, &t.listedWaiting)
}

func (t *tree) wait() <-chan struct{} { return t.waitOn(&t.woken, &t.waiting) }

func (t *tree) waitOn(ch *chan struct{}, waiting *bool) <-chan struct{} {
	t.mu.Lock()
	defer t.mu.Unlock()
	*waiting = true
	if *ch == nil {
		*ch = make(chan struct{})
	}
	return *ch
}

func (t *tree) current(ctx context.Context) (*listing, Cursor, error) {
	t.reading.Lock()
	defer t.reading.Unlock()
	t.mu.Lock()
	held, cursor, full := t.listing, t.cursor, t.full || t.listing == nil
	var paths map[string]struct{}
	if len(t.pending) > 0 {
		paths = t.pending
		if t.spare != nil {
			t.pending, t.spare = t.spare, nil
		} else {
			t.pending = map[string]struct{}{}
		}
	}
	t.full = false
	t.mu.Unlock()
	if !full && len(paths) == 0 {
		return held, cursor, nil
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
		if err == nil {
			var ignored map[string]bool
			if ignored, err = ignoredIn(ctx, t.root, nil); err == nil {
				read = &listing{}
				read.walk(t.root, ".", ignored, listLimit)
				slices.Sort(read.files)
				slices.Sort(read.ignored)
				read.files, read.ignored = slices.Compact(read.files), slices.Compact(read.ignored)
				t.rested = time.Now().Add(restFor * time.Since(began))
				changed = held == nil || held.truncated != read.truncated || !slices.Equal(held.files, read.files) || !slices.Equal(held.ignored, read.ignored)
			}
		}
	} else {
		read, changed, err = t.incremental(ctx, held, paths)
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if paths != nil {
		clear(paths)
		t.spare = paths
	}
	if err != nil {
		t.full = true
		return nil, 0, err
	}
	if changed {
		t.listing = read
		t.cursor++
	}
	return t.listing, t.cursor, nil
}

func (t *tree) incremental(ctx context.Context, held *listing, paths map[string]struct{}) (*listing, bool, error) {
	var present []seenPath
	for changed := range paths {
		info, statErr := os.Lstat(joinRoot(t.root, changed))
		if statErr != nil {
			continue
		}
		if info.IsDir() && hasSorted(held.ignored, changed+"/") || !info.IsDir() && (hasSorted(held.files, changed) || hasSorted(held.ignored, changed)) {
			delete(paths, changed)
			continue
		}
		present = append(present, seenPath{changed, info.Mode()})
	}
	if len(paths) == 0 {
		return held, false, nil
	}
	var ignored map[string]bool
	if len(present) > 0 {
		query := make([]string, len(present))
		for i, item := range present {
			query[i] = item.path
		}
		var err error
		if ignored, err = ignoredIn(ctx, t.root, query); err != nil {
			return nil, false, err
		}
	}
	var delta listing
	for listed := range ignored {
		if listed != "./" {
			delta.ignored = append(delta.ignored, listed)
		}
	}
	budget := max(0, listLimit-len(held.files)-len(held.ignored))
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
	files, filesChanged := mergeListing(held.files, paths, delta.files)
	ignoredList, ignoredChanged := mergeListing(held.ignored, paths, delta.ignored)
	truncated := held.truncated || delta.truncated
	if !filesChanged && !ignoredChanged && truncated == held.truncated {
		return held, false, nil
	}
	return &listing{files: files, ignored: ignoredList, truncated: truncated}, true, nil
}

func mergeListing(held []string, paths map[string]struct{}, added []string) ([]string, bool) {
	var skipsBuf [4]span
	skips := skipsBuf[:0]
	for p := range paths {
		if i, ok := slices.BinarySearch(held, p); ok {
			skips = append(skips, span{i, i + 1})
		}
		lo := sort.Search(len(held), func(i int) bool {
			s := held[i]
			if c := strings.Compare(s[:min(len(s), len(p))], p); c != 0 {
				return c > 0
			}
			return len(s) > len(p) && s[len(p)] >= '/'
		})
		hi := lo
		for hi < len(held) && len(held[hi]) > len(p) && held[hi][len(p)] == '/' && strings.HasPrefix(held[hi], p) {
			hi++
		}
		if hi > lo {
			skips = append(skips, span{lo, hi})
		}
	}
	if len(added) > 1 {
		slices.Sort(added)
		added = slices.Compact(added)
	}
	if len(skips) == 0 && len(added) == 0 {
		return held, false
	}
	slices.SortFunc(skips, func(a, b span) int { return cmp.Compare(a.lo, b.lo) })
	out := make([]string, 0, len(held)+len(added))
	pos, j := 0, 0
	for _, sp := range append(skips, span{len(held), len(held)}) {
		if sp.lo > pos {
			for j < len(added) && added[j] < held[sp.lo-1] {
				k, exact := slices.BinarySearch(held[pos:sp.lo], added[j])
				out = append(out, held[pos:pos+k]...)
				pos += k
				if exact {
					out = append(out, held[pos])
					pos++
				} else {
					out = append(out, added[j])
				}
				j++
			}
			out = append(out, held[pos:sp.lo]...)
			for j < len(added) && added[j] == held[sp.lo-1] {
				j++
			}
		}
		pos = max(pos, sp.hi)
	}
	out = append(out, added[j:]...)
	if slices.Equal(held, out) {
		return held, false
	}
	return out, true
}

func (t *tree) settle(ctx context.Context) (Cursor, error) {
	t.stream.Flush()
	_, cursor, err := t.current(ctx)
	return cursor, err
}

func ignoredIn(ctx context.Context, root string, paths []string) (map[string]bool, error) {
	out, err := ask(ctx, root, []string{"GIT_LITERAL_PATHSPECS=1"}, nil, append([]string{"ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--"}, paths...)...)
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

func (l *listing) walk(root, start string, ignored map[string]bool, limit int) {
	for queue := []string{start}; len(queue) > 0; queue = queue[1:] {
		dir := queue[0]
		entries, _ := os.ReadDir(joinRoot(root, dir))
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
	} else if !mode.IsRegular() && mode&fs.ModeSymlink == 0 {
		return
	}
	if ignored[listed] || ignored["./"] {
		l.ignored = append(l.ignored, listed)
	} else {
		l.files = append(l.files, listed)
	}
}

func inGitDir(p string) bool {
	if strings.HasPrefix(p, ".git") {
		return len(p) == 4 || p[4] == '/'
	}
	i := strings.Index(p, "/.git")
	return i >= 0 && (i+5 == len(p) || p[i+5] == '/')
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
