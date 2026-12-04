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
	// gather is how long the system collects file events before it delivers
	// them. Lower costs a wake-up per file in a burst; higher is delay added
	// to every edit an agent makes before a client sees it.
	gather = 20 * time.Millisecond

	// pendingLimit is how many changed paths the next status reads alone.
	// Past it one full status is cheaper than a long pathspec.
	pendingLimit = 64

	// touchedLimit is how many changed paths the next snapshot adds alone.
	touchedLimit = 1024
)

// repository is one work tree the workspace follows: where git keeps it, the
// stream of file events that says what changed, the latest status with the
// cursor that counts its changes, and what is pending for the next status
// and the next snapshot.
type repository struct {
	root, gitDir, commonDir string

	// objects is the repository's own object directory, and snapshots and
	// index the object directory and index that snapshots are written to.
	objects, snapshots, index string

	// env lets every read see snapshot objects and take paths as written.
	env []string

	stream *fsevents.Stream

	// inside are the git directories, to tell their files from the work
	// tree's.
	inside []string

	// reading lets one status be computed at a time, and taking one
	// snapshot. taken is the last snapshot, guarded by taking.
	reading sync.Mutex
	taking  sync.Mutex
	taken   string

	mu     sync.Mutex
	status *status
	cursor Cursor
	woken  chan struct{}

	// full says the next status reads everything; pending are the paths it
	// reads otherwise.
	full    bool
	pending map[string]struct{}

	// touched are the paths changed since the last snapshot, and
	// touchedAll says the next one adds everything.
	touched    map[string]struct{}
	touchedAll bool

	// generation goes up with every batch of events that matters. compared
	// holds comparisons made in generation comparedAt.
	generation uint64
	compared   map[comparison][]Changed
	comparedAt uint64
}

// locate asks git where the repository a folder is in keeps its work tree
// and its files. A folder in no repository with a work tree is not_found.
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

// follow starts watching a located repository, with its snapshots under dir.
// The cursor starts from the clock, so it is ahead of any cursor this
// repository gave out before, in this run of the server or an earlier one.
//
// Snapshot objects are kept per common git directory, which linked work
// trees share, so the work tree of an isolated chat reads its parent's
// snapshots. Each work tree has an index of its own.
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

	// Objects and logs change with every commit and fetch and say nothing
	// about a status.
	r.stream, err = fsevents.Watch(fsevents.Options{
		Paths:   watched,
		Exclude: []string{r.objects, filepath.Join(r.commonDir, "logs"), filepath.Join(r.gitDir, "logs")},
		Latency: gather,
	}, r.changed)

	return err
}

// key names a git directory in the workspace's own folders.
func key(dir string) string {
	sum := sha256.Sum256([]byte(dir))

	return hex.EncodeToString(sum[:8])
}

func (r *repository) close() {
	r.stream.Close()
}

// changed takes a batch of file events. A path in the work tree is read
// again by the next status and added again by the next snapshot. A path in
// the git directory that a status depends on, an ignore or attributes file,
// or a rescan makes the next status read everything.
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

		// Ignore and attributes files change the status of files they don't
		// name, and a snapshot holds a file only while it isn't ignored.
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

// gitPath reports whether a path is inside a git directory, and where.
func (r *repository) gitPath(path string) (string, bool) {
	for _, dir := range r.inside {
		if within(path, dir) {
			return strings.TrimPrefix(strings.TrimPrefix(path, dir), "/"), true
		}
	}

	return "", false
}

// affectsStatus reports whether a change to a file in the git directory can
// change a status. Lock files come and go around every write, and the rest
// of these are records git keeps for itself.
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

// wait returns a channel that closes the next time the status may have
// changed.
func (r *repository) wait() <-chan struct{} {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.woken
}

// current returns the status as it is now, with the cursor that counts how
// often it has changed. Only what changed since the last status is read
// again, and one caller at a time reads it for all.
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

// settle waits until the file events for everything written so far have
// been taken in, and returns the cursor after them. A write calls it before
// it answers, so the cursor it gives covers what it changed.
func (r *repository) settle(ctx context.Context) (Cursor, error) {
	r.stream.Flush()

	_, cursor, err := r.current(ctx)

	return cursor, err
}

// gone reports whether the repository's root no longer leads to it: the
// work tree or its git directory was removed.
func (r *repository) gone(ctx context.Context) bool {
	found, err := locate(ctx, r.root)

	return err != nil || found.root != r.root
}

// within reports whether path is dir or under it.
func within(path, dir string) bool {
	return path == dir || strings.HasPrefix(path, strings.TrimSuffix(dir, "/")+"/")
}
