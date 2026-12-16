package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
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
	stale                     bool
	generation, comparedAt    uint64
	takenAt                   uint64
	compared                  map[comparison][]Changed
}

func locate(ctx context.Context, folder string) (*repository, error) {
	g, err := GitOf(ctx, folder)
	if err != nil {
		return nil, err
	}
	if g.Top == "" {
		return nil, &api.Error{Code: api.CodeNotFound, Message: folder + " is in no git repository with a work tree"}
	}
	return &repository{root: g.Top, gitDir: g.Dir, commonDir: g.Common, objects: g.Objects}, nil
}

func (r *repository) follow(dir string) error {
	r.snapshots, r.index = filepath.Join(dir, "objects", key(r.commonDir)), filepath.Join(dir, "indexes", key(r.gitDir))
	r.env, r.inside = []string{"GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.snapshots, "GIT_LITERAL_PATHSPECS=1"}, slices.Compact([]string{r.gitDir, r.commonDir})
	r.cursor, r.woken, r.compared = Cursor(time.Now().UnixNano()), make(chan struct{}), map[comparison][]Changed{}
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
	wakeChan(&r.woken)
}

func (r *repository) wait() <-chan struct{} {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.woken
}

func (r *repository) changed(events []fsevents.Event) {
	r.mu.Lock()
	defer r.mu.Unlock()
	moved := false
nextEvent:
	for _, event := range events {
		for _, dir := range r.inside {
			if inner, ok := relPath(dir, event.Path); ok {
				// Git writes these without changing what it reports.
				top, _, _ := strings.Cut(inner, "/")
				quiet := strings.HasSuffix(inner, ".lock") || strings.HasPrefix(inner, "refs/prefetch/") ||
					slices.Contains([]string{"ORIG_HEAD", "FETCH_HEAD", "COMMIT_EDITMSG", "gc.pid", "fsmonitor--daemon", "hooks", "lfs"}, top)
				moved = moved || event.Rescan || !quiet
				continue nextEvent
			}
		}
		if _, ok := relPath(r.root, event.Path); ok {
			moved = true
		}
	}
	if moved {
		r.stale = true
		r.generation++
		wakeChan(&r.woken)
	}
}

func (r *repository) current(ctx context.Context) (*status, Cursor, error) {
	r.reading.Lock()
	defer r.reading.Unlock()
	r.mu.Lock()
	held, cursor, stale := r.status, r.cursor, r.stale || r.status == nil
	r.stale = false
	r.mu.Unlock()
	if !stale {
		return held, cursor, nil
	}
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	read := &status{repository: Repository{Root: r.root}}
	if err == nil {
		for _, m := range operationMarkers {
			if _, statErr := os.Lstat(joinRoot(r.gitDir, m.file)); statErr == nil {
				read.repository.Operation = m.op
				break
			}
		}
		read.files = r.parseStatus(string(out), &read.repository)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		r.stale = true
		return nil, 0, err
	}
	if held == nil || !reflect.DeepEqual(held.repository, read.repository) || !slices.Equal(held.files, read.files) {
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
