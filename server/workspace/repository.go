package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

const (
	gather       = 20 * time.Millisecond
	pendingLimit = 64
	touchedLimit = 1024
)

type repository struct {
	lease
	root, gitDir, commonDir   string
	objects, snapshots, index string
	env, inside               []string
	stream                    *fsevents.Stream
	reading, taking, mu       sync.Mutex
	taken                     string
	pruning                   *sync.RWMutex
	status                    *status
	cursor                    Cursor
	woken                     chan struct{}
	waiting                   bool
	full, touchedAll          bool
	pending, spare, touched   map[string]struct{}
	generation, comparedAt    uint64
	compared                  map[comparison][]Changed
}

func locate(ctx context.Context, folder string) (*repository, error) {
	out, err := ask(ctx, folder, nil, nil, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir", "--git-path", "objects")
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	found := strings.Split(strings.TrimSuffix(string(out), "\n"), "\n")
	if err != nil || len(found) != 4 {
		return nil, &api.Error{Code: api.CodeNotFound, Message: folder + " is in no git repository with a work tree"}
	}
	return &repository{root: found[0], gitDir: found[1], commonDir: found[2], objects: found[3]}, nil
}

func (r *repository) follow(dir string) error {
	r.snapshots, r.index = filepath.Join(dir, "objects", key(r.commonDir)), filepath.Join(dir, "indexes", key(r.gitDir))
	r.env, r.inside = []string{"GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.snapshots, "GIT_LITERAL_PATHSPECS=1"}, slices.Compact([]string{r.gitDir, r.commonDir})
	r.cursor, r.woken, r.full = Cursor(time.Now().UnixNano()), make(chan struct{}), true
	r.pending, r.touched, r.compared = map[string]struct{}{}, map[string]struct{}{}, map[comparison][]Changed{}
	for _, folder := range []string{r.snapshots, filepath.Dir(r.index)} {
		if err := os.MkdirAll(folder, 0o700); err != nil {
			return err
		}
	}
	watched := []string{r.root}
	for _, inside := range r.inside {
		if _, ok := relPath(r.root, inside); !ok {
			watched = append(watched, inside)
		}
	}
	var err error
	r.stream, err = fsevents.Watch(fsevents.Options{
		Paths:   watched,
		Exclude: []string{r.objects, filepath.Join(r.commonDir, "logs"), filepath.Join(r.gitDir, "logs")},
		Latency: gather,
	}, r.changed)
	return err
}

func key(dir string) string {
	sum := sha256.Sum256([]byte(dir))
	return hex.EncodeToString(sum[:8])
}

func (r *repository) close() {
	r.stream.Close()
	r.mu.Lock()
	defer r.mu.Unlock()
	wakeChan(&r.woken, &r.waiting)
}

func (r *repository) wait() <-chan struct{} {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.waiting = true
	if r.woken == nil {
		r.woken = make(chan struct{})
	}
	return r.woken
}

func (r *repository) changed(events []fsevents.Event) {
	r.mu.Lock()
	defer r.mu.Unlock()
	moved := false
nextEvent:
	for _, event := range events {
		for _, dir := range r.inside {
			inner, ok := relPath(dir, event.Path)
			if !ok {
				continue
			}
			if event.Rescan || !ignoredGitInner(inner) {
				r.full, moved = true, true
			}
			continue nextEvent
		}
		changed, ok := relPath(r.root, event.Path)
		if !ok {
			continue
		}
		moved = true
		base := changed[strings.LastIndexByte(changed, '/')+1:]
		everything := changed == "." || base == ".gitignore" || base == ".gitattributes"
		if !r.full {
			if everything || len(r.pending) >= pendingLimit {
				r.full = true
			} else {
				if r.pending == nil {
					r.pending = map[string]struct{}{}
				}
				r.pending[changed] = struct{}{}
			}
		}
		if !r.touchedAll {
			if everything || len(r.touched) >= touchedLimit {
				r.touchedAll = true
			} else {
				if r.touched == nil {
					r.touched = map[string]struct{}{}
				}
				r.touched[changed] = struct{}{}
			}
		}
	}
	if moved {
		r.generation++
		wakeChan(&r.woken, &r.waiting)
	}
}

func ignoredGitInner(inner string) bool {
	if strings.HasSuffix(inner, ".lock") || strings.HasPrefix(inner, "refs/prefetch/") {
		return true
	}
	top, _, _ := strings.Cut(inner, "/")
	switch top {
	case "ORIG_HEAD", "FETCH_HEAD", "COMMIT_EDITMSG", "gc.pid", "fsmonitor--daemon", "hooks", "lfs":
		return true
	}
	return false
}

func (r *repository) current(ctx context.Context) (*status, Cursor, error) {
	r.reading.Lock()
	defer r.reading.Unlock()
	r.mu.Lock()
	held, cursor, full := r.status, r.cursor, r.full || r.status == nil
	var paths map[string]struct{}
	if len(r.pending) > 0 {
		paths = r.pending
		if r.spare != nil {
			r.pending, r.spare = r.spare, nil
		} else {
			r.pending = map[string]struct{}{}
		}
	}
	r.full = false
	r.mu.Unlock()
	if !full && len(paths) == 0 {
		return held, cursor, nil
	}
	var read *status
	var err error
	if !full {
		read, err = r.readPaths(ctx, held, paths)
	}
	if read == nil && err == nil {
		read, err = r.readAll(ctx)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if paths != nil {
		clear(paths)
		r.spare = paths
	}
	if err != nil {
		r.full = true
		return nil, 0, err
	}
	if held == nil || !held.equal(read) {
		r.status = read
		r.cursor++
	}
	return r.status, r.cursor, nil
}

func (r *repository) settle(ctx context.Context) (Cursor, error) {
	r.stream.Flush()
	_, cursor, err := r.current(ctx)
	return cursor, err
}
