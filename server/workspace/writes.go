package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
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
		Stage   []string `json:"stage,omitzero"`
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
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		// git add refuses a path that is in neither the index nor the folder,
		// as a staged deletion and the old name of a staged rename are.
		paths := slices.DeleteFunc(slices.Clone(p.Paths), func(path string) bool {
			file, listed := st.file(path)
			if listed {
				return file.Worktree == "" && file.Conflict == ""
			}
			return slices.ContainsFunc(st.files, func(f File) bool { return f.From == path })
		})
		if len(paths) == 0 {
			cursor, err := r.settle(ctx)
			return written{Cursor: cursor}, err
		}
		return r.change(ctx, append([]string{"add", "-A", "--"}, paths...)...)
	})
}

func (w *Workspace) commit(ctx context.Context, _ api.Owner, p commitParams) (written, error) {
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		var conflicted []string
		for _, file := range st.files {
			if file.Conflict != "" {
				conflicted = append(conflicted, file.Path)
			}
		}
		if len(conflicted) > 0 {
			return written{}, &api.Error{Code: api.CodeConflict, Message: "Resolve and stage these conflicted files before committing: " + strings.Join(conflicted, ", ")}
		}
		if len(p.Stage) == 0 {
			return r.change(ctx, "commit", "-q", "-m", p.Message)
		}
		index := filepath.Join(r.gitDir, "index")
		before, err := os.ReadFile(index)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return written{}, err
		}
		if _, err = runGit(ctx, r.root, append([]string{"add", "-A", "--"}, p.Stage...)...); err == nil {
			_, err = runGit(ctx, r.root, "commit", "-q", "-m", p.Message)
		}
		if err != nil {
			settled := context.WithoutCancel(ctx)
			if now, _ := r.git(settled, "rev-parse", "--verify", "--quiet", "HEAD"); strings.TrimSpace(string(now)) == st.repository.Head {
				err = errors.Join(err, restoreIndex(index, before))
			}
			_, _ = r.settle(settled)
			return written{}, err
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

// restoreIndex puts back an index read before a commit that failed. It takes
// git's own lock on the index, and leaves the index to whoever else has it.
func restoreIndex(index string, before []byte) error {
	lock, err := os.OpenFile(index+".lock", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644) //nolint:gosec // G302: git makes its index readable to others too.
	if errors.Is(err, fs.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer os.Remove(lock.Name())
	_, wrote := lock.Write(before)
	if err := errors.Join(wrote, lock.Close()); err != nil {
		return err
	}
	if before == nil {
		return os.Remove(index)
	}
	return os.Rename(lock.Name(), index)
}

func (w *Workspace) branch(ctx context.Context, _ api.Owner, p branchParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "-c", p.Name)
}

func (w *Workspace) checkout(ctx context.Context, _ api.Owner, p checkoutParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "--", p.Branch)
}

func (w *Workspace) unstage(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	// git restore --staged refuses a conflicted file that HEAD doesn't have.
	return w.change(ctx, string(p.Folder), append([]string{"reset", "-q", "--"}, p.Paths...)...)
}

func (w *Workspace) discard(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		var tracked, untracked []string
		for _, p := range p.Paths {
			file, found := st.file(p)
			_, missing := os.Lstat(joinRoot(r.root, p))
			switch {
			case !found && errors.Is(missing, fs.ErrNotExist):
			case !found || file.Worktree != "untracked":
				tracked = append(tracked, p)
			case strings.HasSuffix(p, "/"):
				return written{}, &api.Error{Code: api.CodeConflict, Message: strings.TrimSuffix(p, "/") + " is a Git repository of its own, with its own commits, so discarding changes doesn't delete it."}
			default:
				untracked = append(untracked, filepath.Join(r.root, p))
			}
		}
		if len(tracked) > 0 {
			if _, err := runGit(ctx, r.root, append([]string{"restore", "--worktree", "--"}, tracked...)...); err != nil {
				return written{}, err
			}
		}
		if len(untracked) > 0 {
			if err := moveToTrash(ctx, untracked); err != nil {
				return written{}, err
			}
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

func (w *Workspace) change(ctx context.Context, folder string, args ...string) (written, error) {
	return withWrites(ctx, w, folder, func(r *repository, _ *status) (written, error) { return r.change(ctx, args...) })
}

// withWrites runs one change to a repository at a time, with the status it
// starts from. git holds no lock while a commit's hooks run, so a branch
// switched meanwhile would get the commit.
func withWrites(ctx context.Context, w *Workspace, folder string, fn func(*repository, *status) (written, error)) (written, error) {
	return withRepo(ctx, w, folder, func(r *repository) (written, error) {
		select {
		case r.writes <- struct{}{}:
		case <-ctx.Done():
			return written{}, ctx.Err()
		}
		defer func() { <-r.writes }()
		r.stream.Flush()
		st, _, err := r.current(ctx)
		if err != nil {
			return written{}, err
		}
		return fn(r, st)
	})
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
	exit, err := supervisor.Run(ctx, supervisor.Command{Path: path, Args: slices.Concat(gitConfig, args), Dir: dir, Env: gitEnv})
	if err == nil && exit.Killed {
		return supervisor.Exit{}, ctx.Err()
	}
	return exit, err
}
