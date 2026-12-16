package workspace

import (
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/interfaces-lab/nyte/server/abs"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/supervisor"
)

type (
	pathsParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Paths  []string `json:"paths"`
	}
	commitParams struct {
		api.Object
		Folder  abs.Path `json:"folder"`
		Message string   `json:"message"`
	}
	branchParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Name   string   `json:"name"`
	}
	checkoutParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Branch string   `json:"branch"`
	}
)

var gitEnv = []string{"GIT_TERMINAL_PROMPT=0", "GIT_PAGER=cat", "GIT_EDITOR=true", "GIT_LITERAL_PATHSPECS=1", "LC_ALL=C"}

func (w *Workspace) stage(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return w.change(ctx, string(p.Folder), append([]string{"add", "-A", "--"}, p.Paths...)...)
}

func (w *Workspace) commit(ctx context.Context, _ api.Owner, p commitParams) (written, error) {
	return w.change(ctx, string(p.Folder), "commit", "-q", "-m", p.Message)
}

func (w *Workspace) branch(ctx context.Context, _ api.Owner, p branchParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "-c", p.Name)
}

func (w *Workspace) checkout(ctx context.Context, _ api.Owner, p checkoutParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "--", p.Branch)
}

func (w *Workspace) unstage(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (written, error) {
		held, _, err := r.current(ctx)
		if err != nil {
			return written{}, err
		}
		cmd := []string{"restore", "--staged", "--"}
		if held.repository.Head == "" {
			cmd = []string{"rm", "--cached", "-r", "-q", "--"}
		}
		return r.change(ctx, append(cmd, p.Paths...)...)
	})
}

func (w *Workspace) discard(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (written, error) {
		held, _, err := r.current(ctx)
		if err != nil {
			return written{}, err
		}
		var tracked, untracked []string
		for _, p := range p.Paths {
			if file, found := held.file(p); found && file.Worktree == "untracked" {
				untracked = append(untracked, p)
			} else {
				tracked = append(tracked, p)
			}
		}
		if len(tracked) > 0 {
			if _, err = runGit(ctx, r.root, append([]string{"restore", "--worktree", "--"}, tracked...)...); err != nil {
				return written{}, err
			}
		}
		if len(untracked) > 0 {
			root, openErr := os.OpenRoot(r.root)
			if openErr != nil {
				return written{}, openErr
			}
			defer root.Close()
			for _, p := range untracked {
				if rmErr := root.RemoveAll(p); rmErr != nil {
					return written{}, rmErr
				}
			}
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

func (w *Workspace) change(ctx context.Context, folder string, args ...string) (written, error) {
	return withRepo(ctx, w, folder, func(r *repository) (written, error) { return r.change(ctx, args...) })
}

func (r *repository) change(ctx context.Context, args ...string) (written, error) {
	if _, err := runGit(ctx, r.root, args...); err != nil {
		return written{}, err
	}
	cursor, err := r.settle(ctx)
	return written{Cursor: cursor}, err
}

func runGit(ctx context.Context, dir string, args ...string) (string, error) {
	exit, err := startGit(ctx, dir, args...)
	if err != nil {
		return "", err
	}
	if exit.Code != 0 {
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("git %s: %s", args[0], strings.TrimSpace(exit.Output))}
	}
	return exit.Output, nil
}

func startGit(ctx context.Context, dir string, args ...string) (supervisor.Exit, error) {
	path, err := userGit()
	if err != nil {
		return supervisor.Exit{}, err
	}
	exit, err := supervisor.Run(ctx, supervisor.Command{Path: path, Args: append([]string{"-c", "core.quotePath=off", "-c", "color.ui=false"}, args...), Dir: dir, Env: gitEnv})
	if err == nil && exit.Killed {
		return supervisor.Exit{}, ctx.Err()
	}
	return exit, err
}
