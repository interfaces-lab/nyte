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
	source string
	root   string
	base   string
}

type Applied struct {
	Changed []string
	Kept    []string
	Folder  string
}

func (w *Workspace) Isolate(ctx context.Context, folder, name string) (*Copy, error) {
	return withRepo(ctx, w, folder, func(source *repository) (_ *Copy, err error) {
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
		root := filepath.Join(w.dir, "worktrees", name, filepath.Base(source.root))
		made := &Copy{Folder: filepath.Join(root, inside), source: source.root, root: root, base: base}
		w.mu.Lock()
		w.copies[made] = struct{}{}
		w.mu.Unlock()
		defer func() {
			if err != nil {
				w.Done(made)
			}
		}()
		if err := os.MkdirAll(filepath.Dir(made.root), 0o700); err != nil {
			return nil, err
		}
		if _, err := runGit(ctx, source.root, "worktree", "add", "-q", "--detach", made.root, head); err != nil {
			return nil, err
		}
		if _, err := withRepo(ctx, w, made.root, func(copied *repository) (struct{}, error) {
			_, kept, err := copied.restore(ctx, head, made.base)
			if err != nil {
				return struct{}{}, err
			}
			if len(kept) > 0 {
				return struct{}{}, fmt.Errorf("the copy at %s is missing %d of the source folder's changes", made.root, len(kept))
			}
			return struct{}{}, nil
		}); err != nil {
			return nil, errors.Join(err, w.discardCopy(context.WithoutCancel(ctx), made))
		}
		return made, nil
	})
}

func (w *Workspace) Done(copied *Copy) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.copies, copied)
}

func (w *Workspace) discardCopy(ctx context.Context, made *Copy) error {
	if copied, letGo, err := w.repository(ctx, made.root); err == nil {
		w.forget(copied)
		letGo()
	}
	_, err := runGit(ctx, made.source, "worktree", "remove", "--force", made.root)
	return err
}

func (w *Workspace) Apply(ctx context.Context, copied *Copy) (Applied, error) {
	result, err := withRepo(ctx, w, copied.root, func(work *repository) (string, error) { return work.snapshot(ctx) })
	if err != nil {
		return Applied{}, err
	}
	return withRepo(ctx, w, copied.source, func(source *repository) (Applied, error) {
		restored, kept, err := source.restore(ctx, copied.base, result)
		if err != nil {
			return Applied{}, err
		}
		applied := Applied{Changed: restored, Kept: kept, Folder: copied.Folder}
		if len(kept) == 0 {
			if err := w.discardCopy(ctx, copied); err != nil {
				return applied, err
			}
			applied.Folder = ""
		}
		return applied, nil
	})
}
