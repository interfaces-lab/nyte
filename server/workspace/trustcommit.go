package workspace

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type (
	checkCommitParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Stage  []string `json:"stage,omitzero"`
		Push   bool     `json:"push,omitzero"`
	}
	checkedCommit struct {
		api.Object
		Folder string   `json:"folder,omitzero"`
		Commit []string `json:"commit"`
		Push   []string `json:"push"`
		State  string   `json:"state"`
	}
	untrustedKey struct{}
)

// asUntrusted has git run as in a folder that isn't trusted, which it may be.
// What it says is then the same before and after the folder is trusted.
func asUntrusted(ctx context.Context) context.Context {
	return context.WithValue(ctx, untrustedKey{}, true)
}

func (w *Workspace) checkCommit(ctx context.Context, _ api.Owner, p checkCommitParams) (checkedCommit, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (checkedCommit, error) {
		r.stream.Flush()
		st, _, err := r.current(ctx)
		if err != nil {
			return checkedCommit{}, err
		}
		if err := st.unresolved(); err != nil {
			return checkedCommit{}, err
		}
		checked := checkedCommit{Commit: []string{}, Push: []string{}}
		state, err := r.commitState(ctx, p.Stage)
		if err != nil {
			return checkedCommit{}, err
		}
		checked.State = state.String()
		g, err := guardFor(w.guarded(ctx), r.root, nil, []string{"commit"})
		if err != nil || g.from == nil {
			return checked, err
		}
		if own, err := GitOf(ctx, r.root); err != nil || own.Dir != r.gitDir {
			// Trusting the folder wouldn't trust this repository.
			return checked, err
		}
		checked.Folder, checked.Commit = r.root, append(checked.Commit, g.from.commits(p.Stage)...)
		if !p.Push || st.repository.Branch == "" {
			return checked, nil
		}
		if g.from.connects {
			return checkedCommit{}, uncovered("its own SSH, HTTP or credential settings")
		}
		push, _, err := r.destination(ctx, st.repository)
		if err != nil {
			return checkedCommit{}, err
		}
		near, err := r.near(ctx, push.Remote)
		if err != nil {
			return checkedCommit{}, err
		}
		if near != "" {
			return checkedCommit{}, uncovered("the hooks of " + near)
		}
		checked.Push = append(checked.Push, g.from.hooks("push")...)
		return checked, nil
	})
}

// hooks are the hooks of commands that are off, as withheld names them.
func (s *settings) hooks(commands ...string) []string {
	names := slices.Clone(s.named)
	for _, file := range s.files {
		if slices.ContainsFunc(commands, func(command string) bool { return slices.Contains(hooked[command], file) }) {
			names = append(names, file)
		}
	}
	for i, name := range names {
		names[i] = "hook " + name
	}
	return names
}

// commits is all that is off of what a commit would use, and with it staging.
// Without files to stage only a hook has the commit wait for trust, but the
// filters run as soon as there is trust.
func (s *settings) commits(stage []string) []string {
	hooks := s.hooks("commit")
	if len(stage) > 0 {
		hooks = s.hooks("add", "commit")
	} else if len(hooks) == 0 {
		return nil
	}
	var off []string
	for _, name := range s.filters {
		off = append(off, "filter "+name)
	}
	off = append(off, hooks...)
	if len(off) > 0 {
		for _, name := range s.signs {
			off = append(off, "program "+name)
		}
	}
	return off
}

// commitState is what a commit would be made of: the branch and its commit, the
// files that go into it as they are, those staged beside them, and what of the
// repository's own would run.
type commitState struct {
	branch, head, staged, names, runs string
	files                             []File
}

func (s commitState) String() string {
	sum := sha256.New()
	fmt.Fprintf(sum, "%q %q %q %q %q\n", s.branch, s.head, s.staged, s.names, s.runs)
	for _, file := range s.files {
		fmt.Fprintf(sum, "%q %q %q %q %v\n", file.Path, file.Index, file.Worktree, file.Conflict, file.stamp)
	}
	return hex.EncodeToString(sum.Sum(nil))
}

func (r *repository) commitState(ctx context.Context, stage []string) (commitState, error) {
	ctx = asUntrusted(ctx)
	g, err := guardFor(r.w.guarded(ctx), r.root, nil, []string{"commit"})
	if err != nil {
		return commitState{}, err
	}
	// Staging a file can pair it with another as a rename.
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--no-renames")
	if err != nil {
		return commitState{}, said("status", err)
	}
	if err := r.alone(ctx); err != nil {
		return commitState{}, err
	}
	var at Repository
	var staged strings.Builder
	var state commitState
	for _, file := range r.parseStatus(string(out), &at) {
		if covered(stage, file) {
			if strings.HasSuffix(file.Path, "/") {
				return commitState{}, uncovered("the repository in " + file.Path)
			}
			// Git's status leaves it out for a file with no change since it was staged.
			file.stamp.changed = changedAt(joinRoot(r.root, file.Path))
			state.files = append(state.files, file)
		} else if file.Index != "" {
			fmt.Fprintf(&staged, "%q %q %q\n", file.Path, file.Index, file.stamp.entries)
		}
	}
	state.branch, state.head, state.staged = at.Branch, at.Head, staged.String()
	state.names = fmt.Sprintf("%q", g.from.commits(stage))
	state.runs, err = r.runs(ctx, g.from)
	return state, err
}

// alone refuses a repository with another in it that is checked out. In a folder
// that is trusted git runs itself in there, by that one's config.
func (r *repository) alone(ctx context.Context) error {
	out, err := r.git(ctx, "ls-files", "--stage", "-z")
	if err != nil {
		return said("ls-files", err)
	}
	for entry := range strings.SplitSeq(string(out), "\x00") {
		if has, path, _ := strings.Cut(entry, "\t"); strings.HasPrefix(has, "160000 ") {
			if _, err := os.Lstat(filepath.Join(joinRoot(r.root, path), ".git")); err == nil {
				return uncovered("the submodule " + path)
			}
		}
	}
	return nil
}

// still refuses a commit that wouldn't be what it was when s was read. It is
// asked again once the files are staged, right before git commits.
func (r *repository) still(ctx context.Context, s commitState, stage []string) error {
	now, err := r.commitState(ctx, stage)
	if err != nil {
		return err
	}
	same := now.branch == s.branch && now.head == s.head && now.staged == s.staged && now.names == s.names && now.runs == s.runs
	had := map[string]bool{}
	for _, file := range s.files {
		had[file.Path] = true
		same = same && file.stamp.changed == changedAt(joinRoot(r.root, file.Path))
	}
	for _, file := range now.files {
		same = same && had[file.Path]
	}
	if !same {
		return errChangedSince
	}
	return nil
}

var errChangedSince = &api.Error{Code: api.CodeConflict, Message: "The files, the branch or what Git would run changed since, so nothing was committed."}

func changedAt(path string) int64 {
	var info unix.Stat_t
	if unix.Lstat(path, &info) != nil {
		return 0
	}
	return info.Ctim.Nano()
}

func covered(stage []string, file File) bool {
	return slices.ContainsFunc(stage, func(asked string) bool {
		within := map[string]struct{}{cmp.Or(strings.TrimSuffix(asked, "/"), "."): {}}
		return asked == "." || under(strings.TrimSuffix(file.Path, "/"), within)
	})
}

// unresolved refuses a commit while a file is conflicted.
func (s *status) unresolved() error {
	var conflicted []string
	for _, file := range s.files {
		if file.Conflict != "" {
			conflicted = append(conflicted, file.Path)
		}
	}
	if len(conflicted) == 0 {
		return nil
	}
	return &api.Error{Code: api.CodeConflict, Message: "Resolve and stage these conflicted files before committing: " + strings.Join(conflicted, ", ")}
}
