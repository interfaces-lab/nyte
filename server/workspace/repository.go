package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	gather = 20 * time.Millisecond

	pendingLimit = 64

	touchedLimit = 1024
)

type repository struct {
	root, gitDir, commonDir string

	objects, snapshots, index string

	env []string

	stream *fsevents.Stream

	inside []string

	reading sync.Mutex
	taking  sync.Mutex
	taken   string

	mu     sync.Mutex
	status *status
	cursor Cursor
	woken  chan struct{}

	full    bool
	pending map[string]struct{}

	touched    map[string]struct{}
	touchedAll bool

	generation uint64
	compared   map[comparison][]Changed
	comparedAt uint64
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
	r.snapshots = filepath.Join(dir, "objects", key(r.commonDir))
	r.index = filepath.Join(dir, "indexes", key(r.gitDir))
	r.env = []string{"GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.snapshots, "GIT_LITERAL_PATHSPECS=1"}
	r.inside = slices.Compact([]string{r.gitDir, r.commonDir})
	r.cursor = Cursor(time.Now().UnixNano())
	r.woken = make(chan struct{})
	r.full, r.pending, r.touched, r.compared = true, map[string]struct{}{}, map[string]struct{}{}, map[comparison][]Changed{}

	for _, folder := range []string{r.snapshots, filepath.Dir(r.index)} {
		if err := os.MkdirAll(folder, 0o700); err != nil {
			return err
		}
	}

	watched := []string{r.root}

	for _, inside := range r.inside {
		if !within(inside, r.root) {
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
}

func (r *repository) changed(events []fsevents.Event) {
	r.mu.Lock()
	defer r.mu.Unlock()

	moved := false

	for _, event := range events {
		if inner, ok := r.gitPath(event.Path); ok {
			if event.Rescan || affectsStatus(inner) {
				r.full, moved = true, true
			}

			continue
		}

		changed, err := filepath.Rel(r.root, event.Path)
		if err != nil || changed == ".." || strings.HasPrefix(changed, "../") {
			continue
		}

		changed, moved = filepath.ToSlash(changed), true

		everything := changed == "." || path.Base(changed) == ".gitignore" || path.Base(changed) == ".gitattributes"

		if everything || len(r.pending) >= pendingLimit {
			r.full = true
		} else {
			r.pending[changed] = struct{}{}
		}

		if everything || len(r.touched) >= touchedLimit {
			r.touchedAll = true
		} else {
			r.touched[changed] = struct{}{}
		}
	}

	if moved {
		r.generation++

		close(r.woken)
		r.woken = make(chan struct{})
	}
}

func (r *repository) gitPath(path string) (string, bool) {
	for _, dir := range r.inside {
		if within(path, dir) {
			return strings.TrimPrefix(strings.TrimPrefix(path, dir), "/"), true
		}
	}

	return "", false
}

func affectsStatus(path string) bool {
	if strings.HasSuffix(path, ".lock") {
		return false
	}

	top, _, _ := strings.Cut(path, "/")

	switch top {
	case "ORIG_HEAD", "FETCH_HEAD", "COMMIT_EDITMSG", "gc.pid", "fsmonitor--daemon", "hooks", "lfs":
		return false
	}

	return !strings.HasPrefix(path, "refs/prefetch/")
}

func (r *repository) wait() <-chan struct{} {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.woken
}

func (r *repository) current(ctx context.Context) (*status, Cursor, error) {
	r.reading.Lock()
	defer r.reading.Unlock()

	r.mu.Lock()
	held, cursor, full, paths := r.status, r.cursor, r.full || r.status == nil, r.pending
	r.full, r.pending = false, map[string]struct{}{}
	r.mu.Unlock()

	if !full && len(paths) == 0 {
		return held, cursor, nil
	}

	var (
		read *status
		err  error
	)

	if !full {
		read, err = r.readPaths(ctx, held, paths)
	}

	if read == nil && err == nil {
		read, err = r.readAll(ctx)
	}

	r.mu.Lock()
	defer r.mu.Unlock()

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

func (r *repository) gone(ctx context.Context) bool {
	found, err := locate(ctx, r.root)

	return err != nil || found.root != r.root
}

func within(path, dir string) bool {
	return path == dir || strings.HasPrefix(path, strings.TrimSuffix(dir, "/")+"/")
}
