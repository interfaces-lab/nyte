package workspace

import (
	"cmp"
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
	stageParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Paths  []string `json:"paths"`
		Hunk   *Hunk    `json:"hunk,omitzero"`
	}
	discardParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Paths  []string `json:"paths"`
		Staged bool     `json:"staged,omitzero"`
		Hunk   *Hunk    `json:"hunk,omitzero"`
	}
	commitParams struct {
		api.Object
		Folder  abs.Path `json:"folder"`
		Message string   `json:"message"`
		Stage   []string `json:"stage,omitzero"`
		Expect  string   `json:"expect,omitzero"`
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

func (w *Workspace) stage(ctx context.Context, _ api.Owner, p stageParams) (written, error) {
	if p.Hunk != nil {
		return w.applyHunk(ctx, string(p.Folder), p.Paths, *p.Hunk, stageHunk)
	}
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		// git add refuses a path that is in neither the index nor the folder,
		// as a staged deletion and the old name of a staged rename are.
		paths := slices.DeleteFunc(slices.Clone(p.Paths), func(path string) bool {
			file, listed := st.file(path)
			if listed {
				return file.Worktree == "" && file.Conflict == ""
			}
			return slices.ContainsFunc(st.files, func(f File) bool { return f.From == path && !f.movedByHand() })
		})
		if len(paths) > 0 {
			if err := r.stage(ctx, st, paths); err != nil {
				return written{}, err
			}
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

func (r *repository) stage(ctx context.Context, st *status, paths []string) error {
	if err := r.allowed(ctx, "add"); err != nil {
		return err
	}
	g, err := r.whole(ctx)
	if err != nil {
		return err
	}
	if g.whole {
		_, err := r.run(ctx, append([]string{"add", "-A", "--"}, paths...)...)
		return err
	}
	found, err := r.takeIn(ctx, r.env, st.files, paths)
	if err != nil {
		return said("add", err)
	}
	for i, path := range paths {
		if _, err := os.Lstat(filepath.Join(r.root, path)); err != nil && !found[i] {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("git add: %q is neither in the folder nor in the index", path)}
		}
	}
	return nil
}

func (w *Workspace) commit(ctx context.Context, _ api.Owner, p commitParams) (written, error) {
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		if err := st.unresolved(); err != nil {
			return written{}, err
		}
		still := func() error { return nil }
		if p.Expect != "" {
			state, err := r.commitState(ctx, p.Stage)
			if err != nil {
				return written{}, err
			}
			if state.String() != p.Expect {
				return written{}, errChangedSince
			}
			still = func() error { return r.still(ctx, state, p.Stage) }
		}
		if err := r.allowed(ctx, "commit"); err != nil {
			return written{}, err
		}
		if len(p.Stage) == 0 {
			if err := cmp.Or(r.committable(ctx), still()); err != nil {
				return written{}, err
			}
			return r.change(ctx, "commit", "-q", "-m", p.Message)
		}
		before, err := r.entries(ctx, p.Stage)
		if err != nil {
			return written{}, said("commit", err)
		}
		if err := r.stage(ctx, st, p.Stage); err != nil {
			return written{}, err
		}
		staged, err := r.entries(ctx, p.Stage)
		if err == nil {
			err = cmp.Or(r.committable(ctx), still())
		}
		if err == nil {
			_, err = r.run(ctx, "commit", "-q", "-m", p.Message)
		}
		if err != nil {
			settled := context.WithoutCancel(ctx)
			if now, _ := r.git(settled, "rev-parse", "--verify", "--quiet", "HEAD"); staged != nil && strings.TrimSpace(string(now)) == st.repository.Head {
				err = errors.Join(err, r.takeBack(settled, st, p.Stage, before, staged))
			}
			_, _ = r.settle(settled)
			return written{}, err
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

// entries are what the index has at paths: each file's mode, object and stage.
func (r *repository) entries(ctx context.Context, paths []string) (map[string]string, error) {
	out, err := r.git(ctx, append([]string{"ls-files", "--stage", "-z", "--"}, paths...)...)
	if err != nil {
		return nil, err
	}
	found := map[string]string{}
	for entry := range strings.SplitSeq(string(out), "\x00") {
		if has, path, ok := strings.Cut(entry, "\t"); ok {
			found[path] = has
		}
	}
	return found, nil
}

// takeBack undoes what staging paths did to the index, but for a file that
// something else has staged since.
func (r *repository) takeBack(ctx context.Context, st *status, paths []string, before, staged map[string]string) error {
	now, err := r.entries(ctx, paths)
	if err != nil {
		return said("reset", err)
	}
	var removed, restored strings.Builder
	intended := []string{"add", "-f", "--intent-to-add", "--"}
	remove := func(path string) {
		object := strings.Fields(staged[path])[1]
		removed.WriteString("0 " + object + "\t" + path + "\x00")
	}
	for path, has := range staged {
		file, _ := st.file(path)
		meant := file.Index == "" && file.Worktree == "added"
		switch had, was := before[path]; {
		case now[path] != has || had == has && !meant:
		case meant:
			remove(path)
			intended = append(intended, path)
		case was:
			restored.WriteString(had + "\t" + path + "\x00")
		default:
			remove(path)
		}
	}
	for path, had := range before {
		if _, kept := staged[path]; !kept && now[path] == "" {
			restored.WriteString(had + "\t" + path + "\x00")
		}
	}
	// A folder can be where a file was, so what goes out goes first.
	if input := removed.String() + restored.String(); input != "" {
		if _, err := r.ask(ctx, r.env, []byte(input), "update-index", "-z", "--index-info"); err != nil {
			return said("reset", err)
		}
	}
	if len(intended) > 4 {
		if _, err := r.git(ctx, intended...); err != nil {
			return said("reset", err)
		}
	}
	return nil
}

// committable refuses a commit of nothing where git may not look into the
// submodules. Git answers one with a status, for which it runs itself in each,
// and git commit has no option against that.
func (r *repository) committable(ctx context.Context) error {
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, []string{"commit"})
	if err != nil || g.whole {
		return err
	}
	if _, err := os.Stat(filepath.Join(r.gitDir, "MERGE_HEAD")); err == nil {
		return nil
	}
	_, err = r.git(ctx, "diff", "--cached", "--quiet", "--no-ext-diff", "--no-textconv")
	if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 {
		return nil
	}
	if err != nil {
		return said("commit", err)
	}
	return &api.Error{Code: api.CodeConflict, Message: "Nothing is staged, so there is nothing to commit. Stage a change first."}
}

func (w *Workspace) branch(ctx context.Context, _ api.Owner, p branchParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "-c", p.Name)
}

func (w *Workspace) checkout(ctx context.Context, _ api.Owner, p checkoutParams) (written, error) {
	return w.change(ctx, string(p.Folder), "switch", "-q", "--", p.Branch)
}

func (w *Workspace) unstage(ctx context.Context, _ api.Owner, p stageParams) (written, error) {
	if p.Hunk != nil {
		return w.applyHunk(ctx, string(p.Folder), p.Paths, *p.Hunk, unstageHunk)
	}
	// git restore --staged refuses a conflicted file that HEAD doesn't have.
	return w.change(ctx, string(p.Folder), append([]string{"reset", "-q", "--"}, p.Paths...)...)
}

func (w *Workspace) discard(ctx context.Context, _ api.Owner, p discardParams) (written, error) {
	switch {
	case p.Hunk != nil && p.Staged:
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: "a hunk is discarded from the unstaged changes; send staged or hunk, not both"}
	case p.Hunk != nil:
		return w.applyHunk(ctx, string(p.Folder), p.Paths, *p.Hunk, discardHunk)
	}
	return withWrites(ctx, w, string(p.Folder), func(r *repository, st *status) (written, error) {
		back, err := r.goingBack(ctx, st, p)
		if err != nil {
			return written{}, err
		}
		// The index goes last: until then what was staged is still in it.
		if len(back.restore) > 0 {
			command := []string{"restore", "--worktree", "--"}
			if p.Staged {
				command = []string{"restore", "--source=HEAD", "--worktree", "--"}
			}
			if _, err := r.run(ctx, append(command, back.restore...)...); err != nil {
				return written{}, err
			}
		}
		if len(back.trash) > 0 {
			if err := w.trashNew(ctx, back.trash); err != nil {
				return written{}, err
			}
		}
		if len(back.reset) > 0 {
			if _, err := r.run(ctx, append([]string{"reset", "-q", "--"}, back.reset...)...); err != nil {
				return written{}, err
			}
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

// back is how files go back: those git writes again, those that go to the
// Trash, and those whose staged changes go too.
type back struct{ restore, trash, reset []string }

// goingBack refuses all that can be told before a file or the index is changed.
func (r *repository) goingBack(ctx context.Context, st *status, p discardParams) (back, error) {
	paths, committed := slices.Clone(p.Paths), map[string]string{}
	if p.Staged {
		for _, path := range p.Paths {
			if file, _ := st.file(path); file.From != "" && !slices.Contains(paths, file.From) {
				paths = append(paths, file.From)
			}
		}
		if st.repository.Head != "" {
			out, err := r.git(ctx, append([]string{"ls-tree", "-z", "HEAD", "--"}, paths...)...)
			if err != nil {
				return back{}, said("restore", err)
			}
			for entry := range strings.SplitSeq(string(out), "\x00") {
				has, path, _ := strings.Cut(entry, "\t")
				if fields := strings.Fields(has); len(fields) == 3 && fields[1] != "tree" {
					committed[path] = fields[2]
				}
			}
		}
	}
	var found back
	for _, path := range paths {
		file, listed := st.file(path)
		at := joinRoot(r.root, path)
		info, missing := os.Lstat(at)
		written := listed && file.Worktree != "untracked"
		if p.Staged {
			written = committed[path] != ""
		} else if !listed {
			written = missing == nil || !errors.Is(missing, fs.ErrNotExist)
		}
		switch {
		case written:
			found.restore = append(found.restore, path)
		case missing != nil:
		case info.IsDir():
			return back{}, &api.Error{Code: api.CodeConflict, Message: strings.TrimSuffix(path, "/") + " is a Git repository of its own, with its own commits, so discarding changes doesn't delete it."}
		case !listed:
			return back{}, &api.Error{Code: api.CodeConflict, Message: path + " has no changes that Git lists, so nothing was discarded."}
		case file.From != "" && sameFile(at, joinRoot(r.root, file.From)):
			// Only the case of its name differs, and it is written again by the other.
		default:
			found.trash = append(found.trash, at)
		}
	}
	if len(found.restore) > 0 {
		strays, err := r.strays(ctx, st, found.restore, committed)
		if err != nil {
			return back{}, said("restore", err)
		}
		if len(strays) > 0 {
			return back{}, &api.Error{Code: api.CodeConflict, Message: strings.Join(strays, ", ") + " can't go back, because something Git doesn't track is there now. Move that away first."}
		}
	}
	if p.Staged {
		found.reset = paths
		if err := r.allowed(ctx, "reset"); err != nil {
			return back{}, err
		}
	}
	if len(found.restore) > 0 {
		if err := r.allowed(ctx, "restore"); err != nil {
			return back{}, err
		}
	}
	if len(found.trash) > 0 {
		if _, err := trashTool(); err != nil {
			return back{}, err
		}
	}
	return found, nil
}

// trashNew moves files that git doesn't have to the Trash, and lets go of the
// unsaved text of each one that went.
func (w *Workspace) trashNew(ctx context.Context, files []string) error {
	var open []*document
	for _, file := range files {
		open = append(open, w.unsavedOf(file)...)
	}
	if len(open) == 0 {
		return moveToTrash(ctx, files)
	}
	changed, err := w.startChange()
	if err == nil {
		err = moveToTrash(ctx, files)
		defer changed()
	}
	return errors.Join(err, w.dropGone(open))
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
	if _, err := r.run(ctx, args...); err != nil {
		return written{}, err
	}
	cursor, err := r.settle(ctx)
	return written{Cursor: cursor}, err
}

func (r *repository) run(ctx context.Context, args ...string) (string, error) {
	exit, err := r.start(ctx, args...)
	if err != nil {
		return "", err
	}
	if exit.Code != 0 {
		return "", &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("git %s: %s", args[0], strings.TrimSpace(exit.Output))}
	}
	return exit.Output, nil
}

// start runs a git command the owner asked for, with their hooks.
func (r *repository) start(ctx context.Context, args ...string) (supervisor.Exit, error) {
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, args)
	if err != nil {
		return supervisor.Exit{}, err
	}
	if err := g.refuseOwners(); err != nil {
		return supervisor.Exit{}, err
	}
	path, err := userGit()
	if err != nil {
		return supervisor.Exit{}, err
	}
	kept := func(context.Context) error { return nil }
	if g.from != nil && slices.Contains(tracking, commandOf(args)) {
		if g, kept, err = r.tracked(ctx, g); err != nil {
			return supervisor.Exit{}, err
		}
	}
	exit, err := supervisor.Run(ctx, supervisor.Command{Path: path, Args: slices.Concat(gitConfig, g.args), Dir: r.root, Env: append(g.env, gitEnv...)})
	err = errors.Join(err, kept(context.WithoutCancel(ctx)))
	if err == nil && exit.Killed {
		return supervisor.Exit{}, ctx.Err()
	}
	return exit, err
}
