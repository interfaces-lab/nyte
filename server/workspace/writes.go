package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/supervisor"
)

type pathsParams struct {
	api.Object

	Folder string   `json:"folder"`
	Paths  []string `json:"paths"`
}

type commitParams struct {
	api.Object

	Folder  string `json:"folder"`
	Message string `json:"message"`
}

type branchParams struct {
	api.Object

	Folder string `json:"folder"`
	Name   string `json:"name"`
}

type checkoutParams struct {
	api.Object

	Folder string `json:"folder"`
	Branch string `json:"branch"`
}

type restoreParams struct {
	api.Object

	Folder string `json:"folder"`
	To     string `json:"to"`
	From   string `json:"from,omitzero"`
}

type discarded struct {
	api.Object

	Cursor Cursor `json:"cursor"`
	Before string `json:"before"`
}

type restored struct {
	api.Object

	Cursor   Cursor   `json:"cursor"`
	Before   string   `json:"before"`
	Restored []string `json:"restored"`
	Kept     []string `json:"kept"`
}

// gitEnv pins what the user's git would otherwise take from the terminal it
// isn't in: no prompt for a password, no pager, no editor, messages in one
// language, and paths taken as written, not as patterns.
var gitEnv = []string{
	"GIT_TERMINAL_PROMPT=0",
	"GIT_PAGER=cat",
	"GIT_EDITOR=true",
	"GIT_LITERAL_PATHSPECS=1",
	"LC_ALL=C",
}

func (w *Workspace) stage(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return w.change(ctx, p.Folder, append([]string{"add", "-A", "--"}, p.Paths...)...)
}

func (w *Workspace) unstage(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return written{}, err
	}

	held, _, err := repo.current(ctx)
	if err != nil {
		return written{}, err
	}

	// Before the first commit there is no HEAD for the index to match.
	if held.repository.Head == "" {
		return w.change(ctx, p.Folder, append([]string{"rm", "--cached", "-r", "-q", "--"}, p.Paths...)...)
	}

	return w.change(ctx, p.Folder, append([]string{"restore", "--staged", "--"}, p.Paths...)...)
}

func (w *Workspace) commit(ctx context.Context, _ api.Owner, p commitParams) (written, error) {
	return w.change(ctx, p.Folder, "commit", "-q", "-m", p.Message)
}

func (w *Workspace) branch(ctx context.Context, _ api.Owner, p branchParams) (written, error) {
	return w.change(ctx, p.Folder, "switch", "-q", "-c", p.Name)
}

func (w *Workspace) checkout(ctx context.Context, _ api.Owner, p checkoutParams) (written, error) {
	return w.change(ctx, p.Folder, "switch", "-q", "--", p.Branch)
}

func (w *Workspace) discard(ctx context.Context, _ api.Owner, p pathsParams) (discarded, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return discarded{}, err
	}

	before, err := repo.snapshot(ctx)
	if err != nil {
		return discarded{}, err
	}

	held, _, err := repo.current(ctx)
	if err != nil {
		return discarded{}, err
	}

	// git restore knows nothing of a file the index doesn't have, so those
	// are removed here.
	var tracked, untracked []string

	for _, path := range p.Paths {
		at, found := slices.BinarySearchFunc(held.files, path, func(file File, path string) int { return strings.Compare(file.Path, path) })
		if found && held.files[at].Worktree == "untracked" {
			untracked = append(untracked, path)

			continue
		}

		tracked = append(tracked, path)
	}

	if len(tracked) > 0 {
		if _, err = runGit(ctx, repo, append([]string{"restore", "--worktree", "--"}, tracked...)...); err != nil {
			return discarded{}, err
		}
	}

	root, err := os.OpenRoot(repo.root)
	if err != nil {
		return discarded{}, err
	}

	defer root.Close()

	for _, path := range untracked {
		if removeErr := root.RemoveAll(path); removeErr != nil {
			return discarded{}, removeErr
		}
	}

	cursor, err := repo.settle(ctx)

	return discarded{Cursor: cursor, Before: before}, err
}

func (w *Workspace) restore(ctx context.Context, _ api.Owner, p restoreParams) (restored, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return restored{}, err
	}

	to, err := snapshotNamed(ctx, repo, p.To)
	if err != nil {
		return restored{}, err
	}

	before, err := repo.snapshot(ctx)
	if err != nil {
		return restored{}, err
	}

	from := before

	if p.From != "" {
		if from, err = snapshotNamed(ctx, repo, p.From); err != nil {
			return restored{}, err
		}
	}

	done, err := repo.restore(ctx, from, to)
	if err != nil {
		return restored{}, err
	}

	cursor, err := repo.settle(ctx)

	return restored{Cursor: cursor, Before: before, Restored: done.Restored, Kept: done.Kept}, err
}

// change runs the user's git in a folder's repository and answers with the
// cursor after what it changed.
func (w *Workspace) change(ctx context.Context, folder string, args ...string) (written, error) {
	repo, err := w.repository(ctx, folder)
	if err != nil {
		return written{}, err
	}

	if _, err = runGit(ctx, repo, args...); err != nil {
		return written{}, err
	}

	cursor, err := repo.settle(ctx)

	return written{Cursor: cursor}, err
}

// runGit runs the user's git at the root of a repository. A command that
// git refuses is a conflict that carries what git printed.
func runGit(ctx context.Context, repo *repository, args ...string) (string, error) {
	exit, err := startGit(ctx, repo.root, args...)
	if err != nil {
		return "", err
	}

	if exit.Killed {
		return "", ctx.Err()
	}

	if exit.Code != 0 {
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("git %s: %s", args[0], strings.TrimSpace(exit.Output))}
	}

	return exit.Output, nil
}

// startGit runs the user's git in a folder and returns how it ended,
// whatever its exit code.
func startGit(ctx context.Context, dir string, args ...string) (supervisor.Exit, error) {
	path, err := userGit()
	if err != nil {
		return supervisor.Exit{}, err
	}

	return supervisor.Run(ctx, supervisor.Command{Path: path, Args: append([]string{"-c", "core.quotePath=off", "-c", "color.ui=false"}, args...), Dir: dir, Env: gitEnv})
}

// snapshotNamed reads a snapshot's name, as a run's before or after carries
// it, into the tree it names.
func snapshotNamed(ctx context.Context, repo *repository, name string) (string, error) {
	out, err := ask(ctx, repo.root, repo.env, nil, "rev-parse", "--verify", "--quiet", "--end-of-options", name+"^{tree}")
	if _, ok := errors.AsType[*gitFailed](err); ok {
		return "", &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%q names no snapshot of this repository", name)}
	}

	return strings.TrimSpace(string(out)), err
}
