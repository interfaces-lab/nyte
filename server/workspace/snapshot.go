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

// snapshotFileLimit is the largest untracked file a snapshot holds. Larger
// ones are left out, and a restore leaves them alone: every agent tool that
// snapshotted without such a cap has a bug report about filling a disk with
// copies of logs, dumps and build outputs nobody meant to keep.
const snapshotFileLimit = 8 << 20

// snapshotConfig keeps git from writing anything for a snapshot index but
// the index: no fsmonitor daemon, no shared index file beside the user's,
// no untracked cache, and no advice about the ignored paths it is named.
var snapshotConfig = []string{"-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", "-c", "core.untrackedCache=false", "-c", "advice.addIgnoredFile=false"}

// restoredTree is what a restore did with each path that differs between its
// two trees.
type restoredTree struct {
	// Restored are the paths that now have what to has, whether the restore
	// changed them or they had it already.
	Restored []string

	// Kept are the paths left alone: the folder had neither what from has
	// nor what to has.
	Kept []string
}

// blob is what a tree, an index or the disk has at a path. An empty mode or
// 000000 is no file.
type blob struct {
	mode, hash string
}

// snapshot writes the work tree down as a tree and returns its name: every
// file that isn't ignored, as git add stores it, leaving out untracked files
// over 8 MiB and repositories inside the tree. It is written through an
// index and an object directory of the workspace's own, which borrow the
// repository's objects, so the repository is never written to and a clean
// tree adds no object.
//
// The index keeps git's stat cache from one snapshot to the next, so only
// the paths changed since the last one are added again. The first snapshot
// starts from a copy of the user's index, whose stat cache is warm, and
// adds everything, as one does after a rescan or a change to ignore rules.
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

// writeTree brings the snapshot index up to date with the touched paths, or
// with everything when touched is nil, and writes it as a tree.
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

			// It may be in the index from when it was smaller.
			if named {
				drop = append(drop, ":(literal)"+file.Path)
			}
		}
	}

	// git add refuses a path that is in neither the folder nor the index.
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

		// 1 says some paths it was named are ignored; it added the rest.
		if exit, ok := errors.AsType[*gitFailed](err); ok && exit.code == 1 {
			err = nil
		}

		if err != nil {
			return "", err
		}
	}

	out, err := ask(ctx, r.root, env, nil, slices.Concat(snapshotConfig, []string{"write-tree"})...)

	return strings.TrimSpace(string(out)), err
}

// seed starts the snapshot index again from a copy of the user's, so git
// finds every file it has hashed before and drops what is now ignored.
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

// restore changes the files that differ between the trees from and to into
// what to has, where the folder still has what from has. Files are written
// by git from a temporary index, so filters, modes and links apply as a
// checkout applies them, and the user's index, HEAD and refs are never
// touched. Repositories inside the tree are left as they are.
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

	// git says what each file in the folder is, as it would store it.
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

			// The folders the file leaves empty go with it.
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
