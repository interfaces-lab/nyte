package workspace

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
)

const snapshotFileLimit = 8 << 20

var snapshotConfig = []string{"-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", "-c", "core.untrackedCache=false", "-c", "advice.addIgnoredFile=false"}

type blob struct{ mode, hash string }

func (b blob) absent() bool         { return b.mode == "" || b.mode == "000000" }
func (b blob) same(other blob) bool { return b.absent() && other.absent() || b == other }

func (r *repository) snapshot(ctx context.Context) (_ string, err error) {
	r.stream.Flush()
	r.taking.Lock()
	defer r.taking.Unlock()
	r.pruning.RLock()
	defer r.pruning.RUnlock()
	r.mu.Lock()
	touched := r.touched
	if r.touchedAll || r.taken == "" {
		touched = nil
	}
	r.touched, r.touchedAll = map[string]struct{}{}, false
	r.mu.Unlock()
	if touched != nil && len(touched) == 0 {
		return r.taken, nil
	}
	defer func() {
		if err != nil {
			r.mu.Lock()
			r.touchedAll = true
			r.mu.Unlock()
		}
	}()
	if touched == nil {
		if data, readErr := os.ReadFile(filepath.Join(r.gitDir, "index")); errors.Is(readErr, fs.ErrNotExist) {
			if rmErr := os.Remove(r.index); rmErr != nil && !errors.Is(rmErr, fs.ErrNotExist) {
				return "", rmErr
			}
		} else if readErr != nil {
			return "", readErr
		} else if writeErr := os.WriteFile(r.index, data, 0o600); writeErr != nil {
			return "", writeErr
		}
	}
	held, _, err := r.current(ctx)
	if err != nil {
		return "", err
	}
	env := append(r.ownObjects(), "GIT_INDEX_FILE="+r.index)
	snap := func(args ...string) ([]byte, error) {
		return ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, args)...)
	}
	var add, drop, left []string
	for _, file := range held.files {
		if file.Worktree == "untracked" && (strings.HasSuffix(file.Path, "/") || file.stamp.size > snapshotFileLimit) {
			left = append(left, ":(exclude,literal)"+file.Path)
			if _, named := touched[file.Path]; named && file.stamp.size > snapshotFileLimit {
				drop = append(drop, ":(literal)"+file.Path)
			}
		}
	}
	for changed := range touched {
		if _, missing := os.Lstat(filepath.Join(r.root, changed)); missing != nil {
			drop = append(drop, ":(literal)"+changed)
		} else {
			add = append(add, ":(literal)"+changed)
		}
	}
	if len(drop) > 0 {
		if _, err = snap(append([]string{"rm", "--cached", "-f", "-r", "-q", "--ignore-unmatch", "--"}, drop...)...); err != nil {
			return "", err
		}
	}
	if touched == nil || len(add) > 0 {
		if _, err = snap(slices.Concat([]string{"add", "-A", "--"}, add, left)...); err != nil {
			if exit, ok := errors.AsType[*gitError](err); !ok || exit.code != 1 {
				return "", err
			}
		}
	}
	out, err := snap("write-tree")
	if err != nil {
		return "", err
	}
	r.taken = strings.TrimSpace(string(out))
	return r.taken, nil
}

func (r *repository) restore(ctx context.Context, from, to string) (restored, kept []string, err error) {
	out, err := r.git(ctx, "diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to, "--")
	if err != nil {
		return nil, nil, unresolved(err)
	}
	root, err := os.OpenRoot(r.root)
	if err != nil {
		return nil, nil, err
	}
	defer root.Close()
	temporary, err := os.MkdirTemp(filepath.Dir(r.index), "restore-")
	if err != nil {
		return nil, nil, err
	}
	defer os.RemoveAll(temporary)
	withIndex := func(name string, input []byte, args ...string) ([]byte, error) {
		return ask(ctx, r.root, append(slices.Clone(r.env), "GIT_INDEX_FILE="+filepath.Join(temporary, name)), input, args...)
	}
	var paths []string
	var present, writes []byte
	before, after, now := map[string]blob{}, map[string]blob{}, map[string]blob{}
	records := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	for i := 0; i+1 < len(records); i += 2 {
		f, changed := strings.Fields(strings.TrimPrefix(records[i], ":")), records[i+1]
		if f[0] == "160000" || f[1] == "160000" {
			continue
		}
		paths, before[changed], after[changed] = append(paths, changed), blob{f[0], f[2]}, blob{f[1], f[3]}
		if info, statErr := root.Lstat(changed); statErr == nil && (info.Mode().IsRegular() || info.Mode()&fs.ModeSymlink != 0) {
			present = append(append(present, changed...), 0)
		}
	}
	if len(present) > 0 {
		if _, err = withIndex("now", present, "update-index", "--add", "--info-only", "-z", "--stdin"); err != nil {
			return nil, nil, err
		}
		listed, lsErr := withIndex("now", nil, "ls-files", "--stage", "-z")
		if lsErr != nil {
			return nil, nil, lsErr
		}
		for record := range strings.SplitSeq(strings.TrimSuffix(string(listed), "\x00"), "\x00") {
			entry, at, _ := strings.Cut(record, "\t")
			f := strings.Fields(entry)
			now[at] = blob{f[0], f[1]}
		}
	}
	for _, changed := range slices.Backward(paths) {
		switch {
		case now[changed].same(after[changed]):
			restored = append(restored, changed)
		case !now[changed].same(before[changed]):
			kept = append(kept, changed)
		case after[changed].absent():
			if rmErr := root.Remove(changed); rmErr != nil && !errors.Is(rmErr, fs.ErrNotExist) {
				return restored, kept, rmErr
			}
			for folder := path.Dir(changed); folder != "." && root.Remove(folder) == nil; folder = path.Dir(folder) {
			}
			restored = append(restored, changed)
		default:
			writes, restored = append(append(writes, changed...), 0), append(restored, changed)
		}
	}
	if len(writes) > 0 {
		if _, err = withIndex("to", nil, "read-tree", to); err != nil {
			return restored, kept, err
		}
		if _, err = withIndex("to", writes, "checkout-index", "-f", "-z", "--stdin"); err != nil {
			return restored, kept, err
		}
	}
	slices.Sort(restored)
	slices.Sort(kept)
	return restored, kept, nil
}
