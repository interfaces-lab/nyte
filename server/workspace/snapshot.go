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

type restoredTree struct {
	Restored []string

	Kept []string
}

type blob struct {
	mode, hash string
}

func (r *repository) snapshot(ctx context.Context) (string, error) {
	r.stream.Flush()

	r.taking.Lock()
	defer r.taking.Unlock()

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

	taken, err := r.writeTree(ctx, touched)
	if err != nil {
		r.mu.Lock()
		r.touchedAll = true
		r.mu.Unlock()

		return "", err
	}

	r.taken = taken

	return taken, nil
}

func (r *repository) writeTree(ctx context.Context, touched map[string]struct{}) (string, error) {
	if touched == nil {
		if err := r.seed(); err != nil {
			return "", err
		}
	}

	held, _, err := r.current(ctx)
	if err != nil {
		return "", err
	}

	env := []string{"GIT_INDEX_FILE=" + r.index, "GIT_OBJECT_DIRECTORY=" + r.snapshots, "GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.objects}

	var add, drop, left []string

	for _, file := range held.files {
		_, named := touched[file.Path]

		switch {
		case file.Worktree != "untracked":
		case strings.HasSuffix(file.Path, "/"):
			left = append(left, ":(exclude,literal)"+file.Path)
		case file.stamp.size > snapshotFileLimit:
			left = append(left, ":(exclude,literal)"+file.Path)

			if named {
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
		if _, err = ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, []string{"rm", "--cached", "-f", "-r", "-q", "--ignore-unmatch", "--"}, drop)...); err != nil {
			return "", err
		}
	}

	if touched == nil || len(add) > 0 {
		_, err = ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, []string{"add", "-A", "--"}, add, left)...)

		if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 {
			err = nil
		}

		if err != nil {
			return "", err
		}
	}

	out, err := ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, []string{"write-tree"})...)

	return strings.TrimSpace(string(out)), err
}

func (r *repository) seed() error {
	indexes, err := os.OpenRoot(filepath.Dir(r.index))
	if err != nil {
		return err
	}

	defer indexes.Close()

	data, err := os.ReadFile(filepath.Join(r.gitDir, "index"))
	if errors.Is(err, fs.ErrNotExist) {
		err = indexes.Remove(filepath.Base(r.index))
	}

	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	if err != nil {
		return err
	}

	return indexes.WriteFile(filepath.Base(r.index), data, 0o600)
}

func (r *repository) restore(ctx context.Context, from, to string) (restoredTree, error) {
	out, err := ask(ctx, r.root, r.env, nil, "diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to, "--")
	if err != nil {
		return restoredTree{}, unresolved(err)
	}

	root, err := os.OpenRoot(r.root)
	if err != nil {
		return restoredTree{}, err
	}

	defer root.Close()

	temporary, err := os.MkdirTemp(filepath.Dir(r.index), "restore-")
	if err != nil {
		return restoredTree{}, err
	}

	defer os.RemoveAll(temporary)

	var (
		paths   []string
		present []byte
	)

	before, after, now := map[string]blob{}, map[string]blob{}, map[string]blob{}
	records := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")

	for i := 0; i+1 < len(records); i += 2 {
		fields, changed := strings.Fields(strings.TrimPrefix(records[i], ":")), records[i+1]
		if fields[0] == "160000" || fields[1] == "160000" {
			continue
		}

		paths = append(paths, changed)
		before[changed], after[changed] = blob{fields[0], fields[2]}, blob{fields[1], fields[3]}

		if info, err := root.Lstat(changed); err == nil && (info.Mode().IsRegular() || info.Mode()&fs.ModeSymlink != 0) {
			present = append(append(present, changed...), 0)
		}
	}

	if len(present) > 0 {
		env := append(slices.Clone(r.env), "GIT_INDEX_FILE="+filepath.Join(temporary, "now"))

		if _, err := ask(ctx, r.root, env, present, "update-index", "--add", "--info-only", "-z", "--stdin"); err != nil {
			return restoredTree{}, err
		}

		listed, err := ask(ctx, r.root, env, nil, "ls-files", "--stage", "-z")
		if err != nil {
			return restoredTree{}, err
		}

		for record := range strings.SplitSeq(strings.TrimSuffix(string(listed), "\x00"), "\x00") {
			entry, at, _ := strings.Cut(record, "\t")
			fields := strings.Fields(entry)
			now[at] = blob{fields[0], fields[1]}
		}
	}

	var (
		done   restoredTree
		writes []byte
	)

	for _, changed := range slices.Backward(paths) {
		switch {
		case now[changed].same(after[changed]):
			done.Restored = append(done.Restored, changed)
		case !now[changed].same(before[changed]):
			done.Kept = append(done.Kept, changed)
		case after[changed].absent():
			if err := root.Remove(changed); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return done, err
			}

			for folder := path.Dir(changed); folder != "." && root.Remove(folder) == nil; folder = path.Dir(folder) {
			}

			done.Restored = append(done.Restored, changed)
		default:
			writes = append(append(writes, changed...), 0)
			done.Restored = append(done.Restored, changed)
		}
	}

	if len(writes) > 0 {
		env := append(slices.Clone(r.env), "GIT_INDEX_FILE="+filepath.Join(temporary, "to"))

		if _, err := ask(ctx, r.root, env, nil, "read-tree", to); err != nil {
			return done, err
		}

		if _, err := ask(ctx, r.root, env, writes, "checkout-index", "-f", "-z", "--stdin"); err != nil {
			return done, err
		}
	}

	slices.Sort(done.Restored)
	slices.Sort(done.Kept)

	return done, nil
}

func (b blob) absent() bool {
	return b.mode == "" || b.mode == "000000"
}

func (b blob) same(other blob) bool {
	return b.absent() && other.absent() || b == other
}
