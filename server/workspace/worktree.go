package workspace

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

// MainFolder is the function [MainFolder], for callers that hold a Workspace.
func (w *Workspace) MainFolder(ctx context.Context, folder string) (string, error) {
	return MainFolder(ctx, folder)
}

// Worktree makes a linked work tree of folder's repository under the
// server's own data, named name. It checks out a new branch named branch that
// starts at from, or at folder's HEAD when from is empty. None of folder's
// uncommitted changes go with it. It returns the folder in the work tree that
// matches folder, so a chat made in a folder inside the repository works in
// the same folder inside the work tree. When a work tree named name is
// already there, Worktree returns it as it is and makes no second one.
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
		root := filepath.Join(w.dir, "worktrees", name, filepath.Base(source.root))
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
