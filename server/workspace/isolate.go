package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/interfaces-lab/nyte/server/api"
)

// Copy is a folder of its own for an agent that writes while others work in
// the folder it was made from: a work tree of the same repository that
// started from the source folder's files as they were, uncommitted changes
// included.
type Copy struct {
	// Folder is where the agent works: the same place inside the copy as
	// the source folder is inside its repository.
	Folder string

	source *repository
	root   string
	base   string
}

// Applied is what came of bringing a copy's changes back.
type Applied struct {
	// Changed are the files the copy's work changed in the source folder,
	// and Kept the ones left alone because they changed there meanwhile.
	Changed []string
	Kept    []string

	// Folder is where the copy still is, when files were kept; empty once
	// it has been removed.
	Folder string
}

// Isolate makes a copy of a folder under a name no other copy has.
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

	// The root has its symbolic links resolved, so the folder must too
	// before one is found inside the other.
	resolved, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return nil, err
	}

	inside, err := filepath.Rel(source.root, resolved)
	if err != nil {
		return nil, err
	}

	// The copy keeps the repository's folder name, which tools and agents
	// read as the project's name.
	made := &Copy{source: source, root: filepath.Join(w.dir, "worktrees", name, filepath.Base(source.root)), base: base}
	made.Folder = filepath.Join(made.root, inside)

	if makeErr := os.MkdirAll(filepath.Dir(made.root), 0o700); makeErr != nil {
		return nil, makeErr
	}

	if _, err = runGit(ctx, source, "worktree", "add", "-q", "--detach", made.root, head); err != nil {
		return nil, err
	}

	if err := w.fill(ctx, made, head); err != nil {
		// A copy that couldn't be made whole would have an agent work on
		// files that aren't the source folder's, so it is taken away again.
		return nil, errors.Join(err, w.discardCopy(context.WithoutCancel(ctx), made))
	}

	return made, nil
}

// fill brings over what the source folder had on top of HEAD, which is what
// the new work tree was checked out at: the difference between the two
// trees.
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

// discardCopy stops following a copy and removes its work tree.
func (w *Workspace) discardCopy(ctx context.Context, made *Copy) error {
	if copied, err := w.repository(ctx, made.root); err == nil {
		w.forget(copied)
	}

	_, err := runGit(ctx, made.source, "worktree", "remove", "--force", made.root)

	return err
}

// Apply brings what changed in a copy back to the folder it was made from.
// A file the source folder changed in the meantime is left as it is there.
// A copy whose changes all arrived is removed.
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
