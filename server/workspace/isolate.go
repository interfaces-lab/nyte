package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/api"
)

type Copy struct {
	Folder string

	source *repository
	root   string
	base   string
}

type Applied struct {
	Changed []string
	Kept    []string

	Folder string
}

func (w *Workspace) Isolate(ctx context.Context, folder, name string) (*Copy, error) {
	source, err := w.repository(ctx, folder)
	if err != nil {
		return nil, err
	}

	held, _, err := source.current(ctx)
	if err != nil {
		return nil, err
	}

	head := held.repository.Head

	if head == "" {
		return nil, &api.Error{Code: api.CodeConflict, Message: "the repository has no commit yet, and a work tree starts from one"}
	}

	base, err := source.snapshot(ctx)
	if err != nil {
		return nil, err
	}

	resolved, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return nil, err
	}

	inside, err := filepath.Rel(source.root, resolved)
	if err != nil {
		return nil, err
	}

	made := &Copy{source: source, root: filepath.Join(w.dir, "worktrees", name, filepath.Base(source.root)), base: base}
	made.Folder = filepath.Join(made.root, inside)

	if makeErr := os.MkdirAll(filepath.Dir(made.root), 0o700); makeErr != nil {
		return nil, makeErr
	}

	if _, err = runGit(ctx, source, "worktree", "add", "-q", "--detach", made.root, head); err != nil {
		return nil, err
	}

	if err := w.fill(ctx, made, head); err != nil {
		return nil, errors.Join(err, w.discardCopy(context.WithoutCancel(ctx), made))
	}

	return made, nil
}

func (w *Workspace) fill(ctx context.Context, made *Copy, head string) error {
	copied, err := w.repository(ctx, made.root)
	if err != nil {
		return err
	}

	brought, err := copied.restore(ctx, head, made.base)
	if err != nil {
		return err
	}

	if len(brought.Kept) > 0 {
		return fmt.Errorf("the copy at %s is missing %d of the source folder's changes", made.root, len(brought.Kept))
	}

	return nil
}

func (w *Workspace) discardCopy(ctx context.Context, made *Copy) error {
	if copied, err := w.repository(ctx, made.root); err == nil {
		w.forget(copied)
	}

	_, err := runGit(ctx, made.source, "worktree", "remove", "--force", made.root)

	return err
}

func (w *Workspace) Apply(ctx context.Context, copied *Copy) (Applied, error) {
	work, err := w.repository(ctx, copied.root)
	if err != nil {
		return Applied{}, err
	}

	result, err := work.snapshot(ctx)
	if err != nil {
		return Applied{}, err
	}

	brought, err := copied.source.restore(ctx, copied.base, result)
	if err != nil {
		return Applied{}, err
	}

	applied := Applied{Changed: brought.Restored, Kept: brought.Kept, Folder: copied.Folder}

	if len(applied.Kept) > 0 {
		return applied, nil
	}

	if err := w.discardCopy(ctx, copied); err != nil {
		return applied, err
	}

	applied.Folder = ""

	return applied, nil
}
