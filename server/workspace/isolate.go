package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/api"
)

// Copy is a copy of a folder that a subagent works in: a git work tree that
// started from the folder's files as they were. Folder is the folder inside
// the copy that matches the one it was made from.
type Copy struct {
	Folder string
	source string
	root   string
	base   string
}

// Applied reports what Apply did: the files it changed in the source folder,
// and the ones it kept because they changed there too. Folder is where the
// copy is while it holds kept changes, and "" once it is gone.
type Applied struct {
	Changed []string
	Kept    []string
	Folder  string
}

// Isolate makes a [Copy] of folder, named name, for a subagent to work in. It
// starts from folder's files as they are now, uncommitted changes included.
// A repository with no commit yet is a conflict. Bring the changes back with
// [Workspace.Apply], and call [Workspace.Done] once the copy is no longer
// used.
func (w *Workspace) Isolate(ctx context.Context, folder, name string) (*Copy, error) {
	return withRepo(ctx, w, folder, func(source *repository) (_ *Copy, err error) {
		st, _, err := source.current(ctx)
		if err != nil {
			return nil, err
		}
		head := st.repository.Head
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
		cp := &Copy{Folder: filepath.Join(root, inside), source: source.root, root: root, base: base}
		w.mu.Lock()
		w.copies[cp] = struct{}{}
		w.mu.Unlock()
		defer func() {
			if err != nil {
				w.Done(cp)
			}
		}()
		if err := os.MkdirAll(filepath.Dir(cp.root), 0o700); err != nil {
			return nil, err
		}
		if _, err := runGit(ctx, source.root, "worktree", "add", "-q", "--detach", cp.root, head); err != nil {
			return nil, err
		}
		if _, err := withRepo(ctx, w, cp.root, func(copied *repository) (struct{}, error) {
			_, kept, err := copied.restore(ctx, head, cp.base)
			if err != nil {
				return struct{}{}, err
			}
			if len(kept) > 0 {
				return struct{}{}, fmt.Errorf("the copy at %s is missing %d of the source folder's changes", cp.root, len(kept))
			}
			return struct{}{}, nil
		}); err != nil {
			return nil, errors.Join(err, w.discardCopy(context.WithoutCancel(ctx), cp))
		}
		return cp, nil
	})
}

// Done tells the workspace that copied is no longer used, so pruning may
// remove what it started from. The copy's folder stays.
func (w *Workspace) Done(copied *Copy) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.copies, copied)
}

func (w *Workspace) discardCopy(ctx context.Context, cp *Copy) error {
	if copied, release, err := w.repository(ctx, cp.root); err == nil {
		w.forget(copied)
		release()
	}
	_, err := runGit(ctx, cp.source, "worktree", "remove", "--force", cp.root)
	return err
}

// Apply brings the changes made in copied to the folder it was copied from. A
// file that changed in both keeps the folder's version. The copy is removed
// when nothing was kept.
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
