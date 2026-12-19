package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Edit rewrites the file at path with what change makes of its content, and
// returns the content before and after. change gets nil when the file isn't
// there, and Edit then makes the file and the folders above it. When change
// returns an error, Edit writes nothing and returns it. Content over
// [ContentLimit], before or after, is refused. No other Edit and no write
// through the API runs at the same time.
func (w *Workspace) Edit(path string, change func(old []byte) ([]byte, error)) ([]byte, []byte, error) {
	w.writing.Lock()
	defer w.writing.Unlock()
	var before []byte
	switch info, err := os.Stat(path); {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		return nil, nil, err
	case !info.Mode().IsRegular():
		return nil, nil, fmt.Errorf("%s is not a file", path)
	case info.Size() > contentLimit:
		return nil, nil, fmt.Errorf("%s is %d bytes, over the limit of %d", path, info.Size(), contentLimit)
	default:
		if before, err = os.ReadFile(path); err != nil { //nolint:gosec // G304: the path is the agent's to choose.
			return nil, nil, err
		}
	}
	after, err := change(before)
	if err != nil {
		return nil, nil, err
	}
	if len(after) > contentLimit {
		return nil, nil, fmt.Errorf("%s would be %d bytes, over the limit of %d", path, len(after), contentLimit)
	}
	flags := os.O_WRONLY | os.O_TRUNC
	if before == nil {
		flags = os.O_WRONLY | os.O_CREATE | os.O_EXCL
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil { //nolint:gosec // G301: folders as files.write makes them.
			return nil, nil, err
		}
	}
	file, err := os.OpenFile(path, flags, 0o644) //nolint:gosec // G302: a file as files.write makes it.
	if err != nil {
		return nil, nil, err
	}
	_, wrote := file.Write(after)
	if err := errors.Join(wrote, file.Close()); err != nil {
		return nil, nil, err
	}
	return before, after, nil
}

// ContentLimit is the most bytes files.read reads from a file, and the most
// text a document holds.
const ContentLimit = contentLimit

// Reviewer keeps what agents changed until the owner reviews it. The
// workspace tells it what the owner changes through the API, so the owner's
// own changes are never taken for an agent's. Paths are absolute.
type Reviewer interface {
	// Reviewing reports whether path has changes waiting for review.
	Reviewing(path string) bool
	// Saved is called after the owner wrote path, for a path Reviewing
	// reported true for. prev is what the file held before, nil when it
	// wasn't there, and next is what it holds now. Saved runs while no Edit
	// or other write can run, so it must not call Edit or Exclusive.
	Saved(ctx context.Context, path string, prev, next []byte)
	// Moved is called after the owner moved a file or a folder from one path
	// to another. Like Saved, it must not call Edit or Exclusive.
	Moved(ctx context.Context, from, to string)
	// Removed is called after the owner moved a file or a folder to the
	// Trash.
	Removed(ctx context.Context, path string)
}

// Exclusive runs fn while no Edit and no write through the API runs. fn must
// not call Edit or Exclusive.
func (w *Workspace) Exclusive(fn func()) {
	w.writing.Lock()
	defer w.writing.Unlock()
	fn()
}

// Fold applies the change from prev to next onto base, as git merge-file
// --ours applies it, and returns what base becomes. Where the change touches
// lines in which base differs from prev, or lines next to them, base's lines
// stay. A change base already has is taken once.
func Fold(ctx context.Context, base, prev, next []byte) ([]byte, error) {
	dir, err := os.MkdirTemp("", "nyte-fold-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	for name, body := range map[string][]byte{"base": base, "prev": prev, "next": next} {
		if err := os.WriteFile(filepath.Join(dir, name), body, 0o600); err != nil {
			return nil, err
		}
	}
	return ask(ctx, dir, nil, nil, "merge-file", "-p", "--ours", "base", "prev", "next")
}

// readWithin reads path, returning nil when it isn't there. It reports false
// when path is not a regular file, is over the limit or can't be read.
func readWithin(root *os.Root, path string) ([]byte, bool) {
	switch info, err := root.Stat(path); {
	case errors.Is(err, fs.ErrNotExist):
		return nil, true
	case err != nil || !info.Mode().IsRegular() || info.Size() > contentLimit:
		return nil, false
	}
	data, err := root.ReadFile(path)
	return data, err == nil
}

// Keep stores content as a git blob with the snapshots of folder's
// repository, and returns the blob's ID. path is the absolute path of the
// file the content belongs to, so git applies that file's attributes, such
// as line-ending filters. Keep returns "" when path is outside the
// repository or git fails.
func (w *Workspace) Keep(ctx context.Context, folder, path string, content []byte) string {
	return w.inSnapshot(ctx, folder, func(within context.Context, r *repository) string {
		inside, ok := r.relative(path)
		if !ok {
			return ""
		}
		out, err := ask(within, r.root, r.ownObjects(), content, "hash-object", "-w", "--stdin", "--path="+inside)
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	})
}

// Tree stores a git tree with the snapshots of folder's repository, and
// returns its ID. files maps the absolute path of each file to the ID of a
// blob that [Workspace.Keep] stored. A file that is executable on disk now is
// stored as executable, and a path outside the repository is left out. Tree
// returns "" when git fails.
func (w *Workspace) Tree(ctx context.Context, folder string, files map[string]string) string {
	return w.inSnapshot(ctx, folder, func(within context.Context, r *repository) string {
		temporary, err := os.MkdirTemp(filepath.Dir(r.index), "tree-")
		if err != nil {
			return ""
		}
		defer os.RemoveAll(temporary)
		env := append(r.ownObjects(), "GIT_INDEX_FILE="+filepath.Join(temporary, "index"))
		var listed []byte
		for p, id := range files {
			inside, ok := r.relative(p)
			if !ok {
				continue
			}
			mode := "100644"
			if info, err := os.Stat(p); err == nil && info.Mode()&0o111 != 0 {
				mode = "100755"
			}
			listed = fmt.Appendf(listed, "%s %s\t%s\x00", mode, id, inside)
		}
		if len(listed) > 0 {
			if _, err := ask(within, r.root, env, listed, "update-index", "-z", "--index-info"); err != nil {
				return ""
			}
		}
		out, err := ask(within, r.root, env, nil, "write-tree")
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	})
}

func (w *Workspace) inSnapshot(ctx context.Context, folder string, fn func(context.Context, *repository) string) string {
	within, cancel := context.WithTimeout(ctx, snapshotWithin)
	defer cancel()
	repo, release, err := w.repository(within, folder)
	if err != nil {
		return ""
	}
	defer release()
	w.pruning.RLock()
	defer w.pruning.RUnlock()
	return fn(within, repo)
}

func (r *repository) ownObjects() []string {
	return []string{"GIT_OBJECT_DIRECTORY=" + r.snapshots, "GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.objects}
}

func (r *repository) relative(p string) (string, bool) {
	if folder, err := filepath.EvalSymlinks(filepath.Dir(p)); err == nil {
		p = filepath.Join(folder, filepath.Base(p))
	}
	inside, err := filepath.Rel(r.root, p)
	if err != nil || inside == "." || !filepath.IsLocal(inside) {
		return "", false
	}
	return filepath.ToSlash(inside), true
}
