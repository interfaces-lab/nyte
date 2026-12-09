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

func (r *repository) ownObjects() []string {
	return []string{"GIT_OBJECT_DIRECTORY=" + r.snapshots, "GIT_ALTERNATE_OBJECT_DIRECTORIES=" + r.objects}
}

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
