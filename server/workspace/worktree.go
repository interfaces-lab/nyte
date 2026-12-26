package workspace

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

func (w *Workspace) MainFolder(ctx context.Context, folder string) (string, error) {
	return MainFolder(ctx, folder)
}

// worktreeRoot is where the work tree of a repository that has a name goes.
func (w *Workspace) worktreeRoot(source *repository, name string) string {
	return filepath.Join(w.dir, "worktrees", name, filepath.Base(source.root))
}

func (w *Workspace) Worktree(ctx context.Context, folder, name, branch, from string) (string, error) {
	return withRepo(ctx, w, folder, func(source *repository) (string, error) {
		resolved, err := filepath.EvalSymlinks(folder)
		if err != nil {
			return "", err
		}
		inside, err := filepath.Rel(source.root, resolved)
		if err != nil {
			return "", err
		}
		root := w.worktreeRoot(source, name)
		if _, err := os.Stat(root); !errors.Is(err, fs.ErrNotExist) {
			return filepath.Join(root, inside), err
		}
		if from == "" {
			from = "HEAD"
		}
		if _, err := runGit(ctx, source.root, "worktree", "add", "-q", "-b", branch, "--", root, from); err != nil {
			return "", err
		}
		return filepath.Join(root, inside), nil
	})
}
