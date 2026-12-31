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
	w                         *Workspace
	root, gitDir, commonDir   string
	objects, snapshots, index string
	env, inside               []string
	stream                    *fsevents.Stream
	reading, taking, mu       sync.Mutex
	taken                     string
	pruning                   *sync.RWMutex
	status                    *status
	cursor                    Cursor
	woken, looked             chan struct{}
	writes                    chan struct{}
	rested                    time.Time
	pause                     time.Duration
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
	r.cursor, r.compared = Cursor(time.Now().UnixNano()), map[comparison][]Changed{}
	r.woken, r.looked, r.writes = make(chan struct{}), make(chan struct{}), make(chan struct{}, 1)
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
	r.rested = time.Time{}
	wakeChan(&r.woken)
	wakeChan(&r.looked)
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
	st, cursor, stale := r.status, r.cursor, r.stale || r.status == nil
	r.stale = false
	r.mu.Unlock()
	if !stale {
		return st, cursor, nil
	}
	began := time.Now()
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	read := &status{repository: Repository{Root: r.root}}
	if err == nil {
		for _, m := range operationMarkers {
			if _, err := os.Lstat(joinRoot(r.gitDir, m.file)); err == nil {
				read.repository.Operation = m.op
				break
			}
		}
		read.files = r.parseStatus(string(out), &read.repository)
		read.repository.Withheld, err = r.withheld(ctx)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		r.stale = true
		return nil, 0, err
	}
	if st == nil || !reflect.DeepEqual(st.repository, read.repository) || !slices.Equal(st.files, read.files) {
		r.status = read
		r.cursor++
	}
	r.pause = restFor * time.Since(began)
	r.rested = time.Now().Add(r.pause)
	wakeChan(&r.looked)
	return r.status, r.cursor, nil
}

func (r *repository) rest(ctx context.Context) error {
	settled := time.Now().Add(settleFor)
	for {
		looked, wait := r.claimLook(settled)
		if wait <= 0 {
			return nil
		}
		timer := time.NewTimer(wait)
		select {
		case <-looked:
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		}
		timer.Stop()
	}
}

func (r *repository) claimLook(settled time.Time) (looked <-chan struct{}, wait time.Duration) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.stale {
		return r.looked, 0
	}
	wait = max(time.Until(settled), time.Until(r.rested))
	if wait <= 0 {
		r.rested = time.Now().Add(r.pause)
	}
	return r.looked, wait
}

func (r *repository) settle(ctx context.Context) (Cursor, error) {
	r.stream.Flush()
	_, cursor, err := r.current(ctx)
	return cursor, err
}
