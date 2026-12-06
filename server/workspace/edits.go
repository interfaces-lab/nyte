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

// Edit changes the file at an absolute path through change, which is given
// what the file holds, nil when there is none, and returns what it should
// hold. It runs under the lock every write of the server's takes, so none
// lands between the read and the write. The file is written in place, as
// files.write writes it, or made with the folders above it. The path can
// be anywhere, as a command the shell tool runs can write anywhere. Edit
// returns what the file held, nil for none, and what it holds now.
func (w *Workspace) Edit(path string, change func(held []byte) ([]byte, error)) (before, after []byte, err error) {
	w.writing.Lock()
	defer w.writing.Unlock()

	info, err := os.Stat(path)

	switch {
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

	if after, err = change(before); err != nil {
		return nil, nil, err
	}

	if len(after) > contentLimit {
		return nil, nil, fmt.Errorf("%s would be %d bytes, over the limit of %d", path, len(after), contentLimit)
	}

	flags := os.O_WRONLY | os.O_TRUNC

	if before == nil {
		flags = os.O_WRONLY | os.O_CREATE | os.O_EXCL

		if made := os.MkdirAll(filepath.Dir(path), 0o755); made != nil { //nolint:gosec // G301: folders as files.write makes them.
			return nil, nil, made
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

// Keep stores what the file at an absolute path held, for an edit record, as
// git add would store it in the folder's repository, and names the blob. It
// is written to the workspace's own objects, beside the snapshots, so the
// repository is never written to. It names nothing when the folder is in no
// repository or the path is outside its work tree.
func (w *Workspace) Keep(ctx context.Context, folder, path string, content []byte) string {
	within, cancel := context.WithTimeout(ctx, snapshotWithin)
	defer cancel()

	repo, err := w.repository(within, folder)
	if err != nil {
		return ""
	}

	inside, ok := repo.relative(path)
	if !ok {
		return ""
	}

	out, err := ask(within, repo.root, repo.ownObjects(), content, "hash-object", "-w", "--stdin", "--path="+inside)
	if err != nil {
		return ""
	}

	return strings.TrimSpace(string(out))
}

// Tree writes a tree of the folder's repository that holds just the files
// given, each an absolute path with the blob Keep named for it, and names
// it. Each file takes the mode it has on disk now, so the tree's two sides
// of a change agree on it and a restore finds the file as the tree has it.
// A path outside the work tree is left out. It names nothing when the
// folder is in no repository.
func (w *Workspace) Tree(ctx context.Context, folder string, files map[string]string) string {
	within, cancel := context.WithTimeout(ctx, snapshotWithin)
	defer cancel()

	repo, err := w.repository(within, folder)
	if err != nil {
		return ""
	}

	temporary, err := os.MkdirTemp(filepath.Dir(repo.index), "tree-")
	if err != nil {
		return ""
	}

	defer os.RemoveAll(temporary)

	env := append(repo.ownObjects(), "GIT_INDEX_FILE="+filepath.Join(temporary, "index"))

	var listed []byte

	for path, blob := range files {
		inside, ok := repo.relative(path)
		if !ok {
			continue
		}

		mode := "100644"

		if info, statErr := os.Stat(path); statErr == nil && info.Mode()&0o111 != 0 {
			mode = "100755"
		}

		listed = fmt.Appendf(listed, "%s %s\t%s\x00", mode, blob, inside)
	}

	if len(listed) > 0 {
		if _, listErr := ask(within, repo.root, env, listed, "update-index", "-z", "--index-info"); listErr != nil {
			return ""
		}
	}

	out, err := ask(within, repo.root, env, nil, "write-tree")
	if err != nil {
		return ""
	}

	return strings.TrimSpace(string(out))
}

// ownObjects is the environment that has git write objects to the
// workspace's own object directory, reading the repository's beside them.
func (r *repository) ownObjects() []string {
	return []string{"GIT_OBJECT_DIRECTORY=" + r.snapshots, "GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.objects}
}

// relative names an absolute path as git names it in the work tree, with
// the links in its folder resolved, as git resolves the root. It reports
// whether the path is inside the work tree.
func (r *repository) relative(path string) (string, bool) {
	if folder, err := filepath.EvalSymlinks(filepath.Dir(path)); err == nil {
		path = filepath.Join(folder, filepath.Base(path))
	}

	inside, err := filepath.Rel(r.root, path)
	if err != nil || inside == "." || inside == ".." || strings.HasPrefix(inside, "../") {
		return "", false
	}

	return filepath.ToSlash(inside), true
}
