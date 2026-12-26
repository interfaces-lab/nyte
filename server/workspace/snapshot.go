package workspace

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const snapshotFileLimit = 8 << 20

var snapshotConfig = []string{"-c", "core.splitIndex=false", "-c", "core.untrackedCache=false", "-c", "advice.addIgnoredFile=false"}

// leftOut says why a snapshot leaves a file out, or nothing when it has it.
func (f *File) leftOut() string {
	switch {
	case f.Worktree != "untracked":
		return ""
	case strings.HasSuffix(f.Path, "/"):
		return "is a Git repository of its own"
	case f.stamp.size > snapshotFileLimit:
		return "is untracked and larger than 8 MB"
	}
	return ""
}

func (r *repository) snapshot(ctx context.Context) (string, error) {
	r.stream.Flush()
	r.taking.Lock()
	defer r.taking.Unlock()
	r.pruning.RLock()
	defer r.pruning.RUnlock()
	r.mu.Lock()
	generation := r.generation
	r.mu.Unlock()
	if r.taken != "" && r.takenAt == generation {
		return r.taken, nil
	}
	if err := copyIndex(filepath.Join(r.gitDir, "index"), r.index); err != nil {
		return "", err
	}
	st, _, err := r.current(ctx)
	if err != nil {
		return "", err
	}
	env := append(r.ownObjects(), "GIT_INDEX_FILE="+r.index)
	snap := func(args ...string) ([]byte, error) {
		return r.ask(ctx, env, nil, slices.Concat(snapshotConfig, args)...)
	}
	g, err := guardFor(r.w.guarded(ctx), r.root, env, []string{"add"})
	if err != nil {
		return "", err
	}
	if g.whole {
		add := []string{"add", "-A", "--"}
		for _, file := range st.files {
			if file.leftOut() != "" {
				add = append(add, ":(exclude,literal)"+file.Path)
			}
		}
		_, err = snap(add...)
	} else {
		files := slices.DeleteFunc(slices.Clone(st.files), func(f File) bool { return f.leftOut() != "" })
		_, err = r.takeIn(ctx, env, files, []string{"."})
	}
	if err != nil {
		if exit, ok := errors.AsType[*gitError](err); !ok || exit.code != 1 {
			return "", err
		}
	}
	out, err := snap("write-tree")
	if err != nil {
		return "", err
	}
	r.taken, r.takenAt = strings.TrimSpace(string(out)), generation
	return r.taken, nil
}

// copyIndex copies an index with its time, or removes the copy when there is no
// index. WARNING: git compares the content of files as new as the index, which
// an edit can leave with the time and size the index has. A copy newer than the
// index has git take such an edit for no change.
func copyIndex(from, to string) error {
	info, err := os.Stat(from)
	if errors.Is(err, fs.ErrNotExist) {
		if err := os.Remove(to); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return nil
	}
	if err != nil {
		return err
	}
	data, err := os.ReadFile(from) //nolint:gosec // G304: the repository's own index.
	if err != nil {
		return err
	}
	if err := os.WriteFile(to, data, 0o600); err != nil {
		return err
	}
	return os.Chtimes(to, info.ModTime(), info.ModTime())
}
