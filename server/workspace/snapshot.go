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

var snapshotConfig = []string{"-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", "-c", "core.untrackedCache=false", "-c", "advice.addIgnoredFile=false"}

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
	if data, err := os.ReadFile(filepath.Join(r.gitDir, "index")); errors.Is(err, fs.ErrNotExist) {
		if err := os.Remove(r.index); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
	} else if err != nil {
		return "", err
	} else if err := os.WriteFile(r.index, data, 0o600); err != nil {
		return "", err
	}
	st, _, err := r.current(ctx)
	if err != nil {
		return "", err
	}
	env := append(r.ownObjects(), "GIT_INDEX_FILE="+r.index)
	snap := func(args ...string) ([]byte, error) {
		return ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, args)...)
	}
	add := []string{"add", "-A", "--"}
	for _, file := range st.files {
		if file.Worktree == "untracked" && (strings.HasSuffix(file.Path, "/") || file.stamp.size > snapshotFileLimit) {
			add = append(add, ":(exclude,literal)"+file.Path)
		}
	}
	if _, err = snap(add...); err != nil {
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
