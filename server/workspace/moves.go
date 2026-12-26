package workspace

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	// bundledRefs name what a package's bundle holds. They are in no
	// repository of the owner's.
	bundledRefs = "refs/nyte/move/"
	// keptRefs hold what came in a package, by the package's ID, in the
	// repository it came to.
	keptRefs = "refs/nyte/moves/"
	// arrivedRef is, in a work tree a package was opened in, the state it
	// arrived with. git removes it with the work tree.
	arrivedRef = "refs/worktree/nyte/arrived"

	stillTries = 3
	matching   = 8
)

var (
	quietGit  = []string{"-c", "core.hooksPath=" + os.DevNull, "-c", "gc.auto=0", "-c", "maintenance.auto=false"}
	moveNames = []string{"GIT_AUTHOR_NAME=Nyte", "GIT_AUTHOR_EMAIL=nyte@localhost", "GIT_COMMITTER_NAME=Nyte", "GIT_COMMITTER_EMAIL=nyte@localhost"}
	// A file whose content Git LFS can't fetch stays the pointer it is in the
	// repository, where git would otherwise give up on the whole checkout.
	lfsPointers = "GIT_LFS_SKIP_DOWNLOAD_ERRORS=1"
	// The owner asked for these commands, so a partial clone may fetch what it lacks.
	lazyFetch = "GIT_NO_LAZY_FETCH=0"
)

// Left is a path that stays behind when its folder's work is packed.
type Left struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

// Work is what a bundle holds of a folder's work.
type Work struct {
	// Tip is the commit HEAD was on. Snapshot is a commit of the work tree as
	// it was, on Tip and on a commit of the index.
	Tip      string `json:"tip"`
	Snapshot string `json:"snapshot"`
	Branch   string `json:"branch,omitzero"`
	Remote   string `json:"remote,omitzero"`
	// Inside is the folder, relative to the top of its checkout.
	Inside string `json:"inside"`
	// Arrived is the snapshot the folder's checkout was opened with, when a
	// package was opened in it. Base is otherwise the last commit the remote has.
	Arrived string `json:"arrived,omitzero"`
	Base    string `json:"base,omitzero"`
	// Intended are the paths git add --intent-to-add marked.
	Intended []string `json:"intended,omitzero"`
	Files    int      `json:"files"`
	Commits  int      `json:"commits"`
	Left     []Left   `json:"left,omitzero"`
}

func conflictf(format string, args ...any) error {
	return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf(format, args...)}
}

// plumb runs git in dir without hooks, and gives what git refuses as a conflict.
func plumb(ctx context.Context, dir string, env []string, input []byte, args ...string) (string, error) {
	out, err := ask(ctx, dir, append(slices.Clone(env), lazyFetch), input, slices.Concat(quietGit, args)...)
	return strings.TrimSuffix(string(out), "\n"), said(args[0], err)
}

// resolve reads the object a revision names, or nothing when it names none.
func resolve(ctx context.Context, dir string, env []string, rev string) (string, error) {
	out, err := ask(ctx, dir, env, nil, "rev-parse", "--verify", "--quiet", "--end-of-options", rev)
	if _, ok := errors.AsType[*gitError](err); ok {
		return "", nil
	}
	return strings.TrimSpace(string(out)), err
}

func listed(out string) []string {
	return strings.FieldsFunc(out, func(r rune) bool { return r == 0 })
}

// Pack writes a folder's work to bundle: HEAD, the commits the remote lacks and
// what isn't committed. It changes nothing in the repository. A bundle of more
// than limit bytes is refused.
func (w *Workspace) Pack(ctx context.Context, folder, bundle string, limit int64) (Work, error) {
	return withRepo(ctx, w, folder, func(r *repository) (Work, error) {
		resolved, err := filepath.EvalSymlinks(folder)
		if err != nil {
			return Work{}, err
		}
		inside, err := filepath.Rel(r.root, resolved)
		if err != nil {
			return Work{}, err
		}
		scratch, err := os.MkdirTemp(w.dir, "move-")
		if err != nil {
			return Work{}, err
		}
		defer os.RemoveAll(scratch)

		p := packing{repository: r, scratch: scratch, env: append(r.ownObjects(), "GIT_LITERAL_PATHSPECS=1")}
		if err := p.read(ctx); err != nil {
			return Work{}, err
		}
		w.pruning.RLock()
		defer w.pruning.RUnlock()
		work, err := p.work(ctx)
		if err != nil {
			return Work{}, err
		}
		work.Inside = inside
		err = p.bundle(ctx, work, bundle, limit)
		return work, err
	})
}

type packing struct {
	*repository
	scratch string
	env     []string

	status       *status
	staged, tree string
	left         []Left
	boundary     []string
}

// read takes the index and the work tree of one moment. Another git command can
// run in between, and then they are read again.
func (p *packing) read(ctx context.Context) error {
	for range stillTries {
		p.stream.Flush()
		st, _, err := p.current(ctx)
		if err != nil {
			return said("status", err)
		}
		switch {
		case st.repository.Head == "":
			return conflictf("%s has no commit yet, so there is nothing for another machine to build on", p.root)
		case st.repository.Operation != "":
			return conflictf("a %s is in progress in %s; finish or abort it first", st.repository.Operation, p.root)
		case slices.ContainsFunc(st.files, func(f File) bool { return f.Conflict != "" }):
			return conflictf("%s has conflicts; resolve and stage them first", p.root)
		}
		if p.staged, err = p.index(ctx); err != nil {
			return err
		}
		if p.tree, err = p.snapshot(ctx); err != nil {
			return said("add", err)
		}
		after, err := p.index(ctx)
		if err != nil {
			return err
		}
		if p.status, _, err = p.current(ctx); err != nil {
			return said("status", err)
		}
		if after == p.staged && p.status.repository.Head == st.repository.Head {
			return nil
		}
	}
	return conflictf("%s keeps changing; try again once nothing else works in it", p.root)
}

// index writes the tree of the index from a copy of it.
func (p *packing) index(ctx context.Context) (string, error) {
	copied := filepath.Join(p.scratch, "index")
	if err := copyIndex(filepath.Join(p.gitDir, "index"), copied); err != nil {
		return "", err
	}
	return plumb(ctx, p.root, append(slices.Clone(p.env), "GIT_INDEX_FILE="+copied), nil, slices.Concat(snapshotConfig, []string{"write-tree"})...)
}

// amend writes the tree with entries, as git update-index --index-info reads
// them, in place of its own, and with files as they are on disk.
func (p *packing) amend(ctx context.Context, tree string, entries, files []string) (string, error) {
	if len(entries) == 0 && len(files) == 0 {
		return tree, nil
	}
	env := append(slices.Clone(p.env), "GIT_INDEX_FILE="+filepath.Join(p.scratch, "amended"))
	if _, err := plumb(ctx, p.root, env, nil, "read-tree", tree); err != nil {
		return "", err
	}
	if len(entries) > 0 {
		if _, err := plumb(ctx, p.root, env, []byte(strings.Join(entries, "\x00")+"\x00"), "update-index", "-z", "--index-info"); err != nil {
			return "", err
		}
	}
	if len(files) > 0 {
		if _, err := plumb(ctx, p.root, env, []byte(strings.Join(files, "\x00")+"\x00"), "update-index", "--add", "-z", "--stdin"); err != nil {
			return "", err
		}
	}
	return plumb(ctx, p.root, env, nil, "write-tree")
}

func (p *packing) work(ctx context.Context) (Work, error) {
	head := p.status.repository
	work := Work{Tip: head.Head, Branch: head.Branch}
	for _, file := range p.status.files {
		if reason := file.leftOut(); reason != "" {
			p.left = append(p.left, Left{Path: file.Path, Reason: reason})
		} else if file.Worktree == "added" {
			work.Intended = append(work.Intended, file.Path)
		}
	}
	if err := p.submodules(ctx); err != nil {
		return Work{}, err
	}
	var err error
	if work.Arrived, err = resolve(ctx, p.root, nil, arrivedRef+"^{commit}"); err != nil {
		return Work{}, err
	}
	if work.Arrived != "" {
		if err := p.stillThere(ctx, work.Arrived); err != nil {
			return Work{}, err
		}
	}

	name, address, err := p.origin(ctx, head.Branch)
	if err != nil {
		return Work{}, err
	}
	work.Remote = address
	committing := append(slices.Clone(p.env), moveNames...)
	index, err := plumb(ctx, p.root, committing, nil, "commit-tree", "--no-gpg-sign", p.staged, "-p", work.Tip, "-m", "index of "+work.Tip)
	if err != nil {
		return Work{}, err
	}
	if work.Snapshot, err = plumb(ctx, p.root, committing, nil, "commit-tree", "--no-gpg-sign", p.tree, "-p", work.Tip, "-p", index, "-m", "work tree on "+work.Tip); err != nil {
		return Work{}, err
	}

	lacks := []string{}
	if name != "" {
		lacks = []string{"--not", "--remotes=" + name}
	}
	counted, err := plumb(ctx, p.root, p.env, nil, slices.Concat([]string{"rev-list", "--count", work.Tip}, lacks)...)
	if err != nil {
		return Work{}, err
	}
	if work.Commits, err = strconv.Atoi(counted); err != nil {
		return Work{}, err
	}
	held := []string{work.Snapshot}
	if work.Arrived != "" {
		held = append(held, work.Arrived)
	}
	walked, err := plumb(ctx, p.root, p.env, nil, slices.Concat([]string{"rev-list", "--boundary"}, held, lacks)...)
	if err != nil {
		return Work{}, err
	}
	for line := range strings.Lines(walked) {
		if commit, ok := strings.CutPrefix(strings.TrimSpace(line), "-"); ok && name != "" {
			p.boundary = append(p.boundary, commit)
		}
	}
	if work.Arrived == "" && len(p.boundary) > 0 {
		// Commits with no history in common have no merge base, which git says with exit code 1.
		out, err := ask(ctx, p.root, p.env, nil, slices.Concat([]string{"merge-base", work.Tip}, p.boundary)...)
		if _, none := errors.AsType[*gitError](err); err != nil && !none {
			return Work{}, err
		}
		work.Base = strings.TrimSpace(string(out))
	}

	if err := p.pointers(ctx, work); err != nil {
		return Work{}, err
	}
	slices.SortFunc(p.left, func(a, b Left) int { return cmp.Compare(a.Path, b.Path) })
	work.Left = slices.CompactFunc(p.left, func(a, b Left) bool { return a.Path == b.Path })
	for _, file := range p.status.files {
		if !slices.ContainsFunc(work.Left, func(l Left) bool { return l.Path == file.Path }) {
			work.Files++
		}
	}
	return work, nil
}

// submodules lists the submodules with changes and puts them back in the tree
// as the index has them. Their commits are in repositories of their own, so a
// checkout elsewhere has no use for the one a submodule is on here.
func (p *packing) submodules(ctx context.Context) error {
	out, err := plumb(ctx, p.root, p.env, nil, "diff-index", "--raw", "-z", "--no-renames", "--ignore-submodules=none", "HEAD")
	if err != nil {
		return err
	}
	var changed, entries []string
	records := listed(out)
	for i := 0; i+1 < len(records); i += 2 {
		if fields := strings.Fields(records[i]); len(fields) > 1 && fields[1] == "160000" {
			changed = append(changed, records[i+1])
		}
	}
	if len(changed) == 0 {
		return nil
	}
	index, err := plumb(ctx, p.root, p.env, nil, append([]string{"ls-files", "--stage", "-z", "--"}, changed...)...)
	if err != nil {
		return err
	}
	entries = listed(index)
	for _, path := range changed {
		p.left = append(p.left, Left{Path: path, Reason: "is a submodule, whose commits and changes are in a repository of its own"})
	}
	p.tree, err = p.amend(ctx, p.tree, entries, nil)
	return err
}

// stillThere keeps files the tree lacks but the work tree has from passing for
// deleted. What arrived untracked can be ignored here, or have grown past what
// a snapshot takes.
func (p *packing) stillThere(ctx context.Context, arrived string) error {
	out, err := plumb(ctx, p.root, p.env, nil, "diff-tree", "-r", "-z", "--no-renames", "--diff-filter=D", "--name-only", arrived, p.tree)
	if err != nil {
		return err
	}
	var files, kept []string
	for _, path := range listed(out) {
		info, err := os.Lstat(joinRoot(p.root, path))
		switch {
		case err != nil || info.IsDir():
		case info.Size() > snapshotFileLimit:
			kept = append(kept, path)
			p.left = append(p.left, Left{Path: path, Reason: "is untracked and larger than 8 MB"})
		default:
			files = append(files, path)
		}
	}
	var entries []string
	if len(kept) > 0 {
		had, err := plumb(ctx, p.root, p.env, nil, append([]string{"ls-tree", "-r", "-z", arrived, "--"}, kept...)...)
		if err != nil {
			return err
		}
		entries = listed(had)
	}
	p.tree, err = p.amend(ctx, p.tree, entries, files)
	return err
}

// pointers lists the changed files that Git LFS keeps: the repository has only
// pointers to their content.
func (p *packing) pointers(ctx context.Context, work Work) error {
	base := cmp.Or(work.Base, work.Arrived)
	list := []string{"diff-tree", "-r", "-z", "--no-renames", "--diff-filter=d", "--name-only", base, p.tree}
	if base == "" {
		list = []string{"ls-tree", "-r", "-z", "--name-only", p.tree}
	}
	changed, err := plumb(ctx, p.root, p.env, nil, list...)
	if err != nil || changed == "" {
		return err
	}
	filters, err := plumb(ctx, p.root, nil, []byte(changed), "check-attr", "-z", "--stdin", "filter")
	if err != nil {
		return err
	}
	fields := strings.Split(filters, "\x00")
	for i := 0; i+2 < len(fields); i += 3 {
		if fields[i+2] == "lfs" {
			p.left = append(p.left, Left{Path: fields[i], Reason: "is kept in Git LFS, so only the pointer to its content goes along"})
		}
	}
	return nil
}

// origin is the remote other machines share the repository through: origin,
// else the branch's own, else the only one. address has no credentials in it.
func (r *repository) origin(ctx context.Context, branch string) (name, address string, err error) {
	remotes, err := r.remotes(ctx)
	if err != nil {
		return "", "", err
	}
	if slices.Contains(remotes, "origin") {
		name = "origin"
	} else if len(remotes) > 0 {
		if branch != "" {
			// git exits with 1 for a branch that has no remote.
			out, _ := r.git(ctx, "config", "--get", "branch."+branch+".remote")
			name = strings.TrimSpace(string(out))
		}
		if !slices.Contains(remotes, name) {
			name = ""
		}
		if name == "" && len(remotes) == 1 {
			name = remotes[0]
		}
	}
	if name == "" {
		return "", "", nil
	}
	out, err := r.git(ctx, "remote", "get-url", name)
	return name, publicAddress(strings.TrimSpace(string(out))), said("remote", err)
}

// Remote is the address of the remote Pack builds on, or nothing without one.
func (w *Workspace) Remote(ctx context.Context, folder string) (string, error) {
	return withRepo(ctx, w, folder, func(r *repository) (string, error) {
		st, _, err := r.current(ctx)
		if err != nil {
			return "", err
		}
		_, address, err := r.origin(ctx, st.repository.Branch)
		return address, err
	})
}

// bundle writes what the remote lacks from a repository made for it, so that
// the owner's gets no refs.
func (p *packing) bundle(ctx context.Context, work Work, to string, limit int64) error {
	bare := filepath.Join(p.scratch, "git")
	format := "sha1"
	if len(work.Tip) == 64 {
		format = "sha256"
	}
	if _, err := plumb(ctx, p.scratch, nil, nil, "init", "-q", "--bare", "--template=", "--object-format="+format, bare); err != nil {
		return err
	}
	if shallow, err := os.ReadFile(filepath.Join(p.commonDir, "shallow")); err == nil {
		if err := os.WriteFile(filepath.Join(bare, "shallow"), shallow, 0o600); err != nil {
			return err
		}
	}
	env := []string{"GIT_DIR=" + bare, "GIT_ALTERNATE_OBJECT_DIRECTORIES=" + p.snapshots + string(os.PathListSeparator) + p.objects}
	args := []string{"bundle", "create", "-q", "-"}
	for name, commit := range map[string]string{"snapshot": work.Snapshot, "arrived": work.Arrived} {
		if commit == "" {
			continue
		}
		if _, err := plumb(ctx, bare, env, nil, "update-ref", bundledRefs+name, commit); err != nil {
			return err
		}
		args = append(args, bundledRefs+name)
	}
	for _, commit := range p.boundary {
		args = append(args, "^"+commit)
	}

	file, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600) //nolint:gosec // G304: the caller names the file to write.
	if err != nil {
		return err
	}
	defer file.Close()
	writing, stop := context.WithCancel(ctx)
	defer stop()
	cmd, stderr, err := gitCommand(writing, bare, env, nil, slices.Concat(quietGit, args))
	if err != nil {
		return err
	}
	printed, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	size, copied := io.Copy(file, io.LimitReader(printed, limit+1))
	if size > limit {
		stop()
		_ = cmd.Wait()
		return ErrTooLarge
	}
	return said("bundle", exitError(ctx, errors.Join(copied, cmd.Wait(), file.Close()), stderr))
}

// ErrTooLarge refuses work that is too much for a package.
var ErrTooLarge = &api.Error{Code: api.CodeConflict, Message: "This work takes more than 100 MB. Push the branch first, so that only what the remote lacks has to go along."}

// receive brings what a bundle holds into the repository, under refs named
// after its package. The remotes are asked once for commits it builds on.
func (r *repository) receive(ctx context.Context, bundle, id string, work Work) error {
	verify := func() error {
		_, err := ask(ctx, r.root, nil, nil, slices.Concat(quietGit, []string{"bundle", "verify", bundle})...)
		return err
	}
	err := verify()
	if failed, ok := errors.AsType[*gitError](err); ok && strings.Contains(failed.said, "prerequisite") {
		fetched, fetchErr := remoteGit(ctx, r.root, nil, slices.Concat(quietGit, []string{"fetch", "--quiet", "--all", "--no-recurse-submodules"})...)
		if fetchErr != nil {
			return fetchErr
		}
		err = verify()
		if failed, ok = errors.AsType[*gitError](err); ok && strings.Contains(failed.said, "prerequisite") {
			why := ""
			if fetched.Code != 0 {
				why = " git fetch: " + userInfo.ReplaceAllString(gitReason(fetched.Output), "://")
			}
			return conflictf("%s doesn't have the commits this work builds on, and neither do its remotes. Push the branch first, then try again.%s", r.root, why)
		}
	}
	if err != nil {
		return said("bundle", err)
	}

	out, err := plumb(ctx, r.root, nil, nil, "bundle", "unbundle", bundle)
	if err != nil {
		return err
	}
	has := map[string]string{}
	for line := range strings.Lines(out) {
		commit, ref, _ := strings.Cut(strings.TrimSpace(line), " ")
		has[strings.TrimPrefix(ref, bundledRefs)] = commit
	}
	tip, err := resolve(ctx, r.root, nil, work.Snapshot+"^1")
	if err != nil {
		return err
	}
	if has["snapshot"] != work.Snapshot || has["arrived"] != work.Arrived || tip != work.Tip {
		return conflictf("the package's bundle holds other commits than its manifest says")
	}
	for name, commit := range has {
		if _, err := plumb(ctx, r.root, nil, nil, "update-ref", keptRefs+id+"/"+name, commit); err != nil {
			return err
		}
	}
	return nil
}

// Unpacked is a work tree a package was opened in.
type Unpacked struct {
	Folder string
	// Undo removes the work tree and its branch. It does nothing for one an
	// earlier call made.
	Undo func()
}

// Unpack puts a package's work in a new work tree of the repository a folder is
// in, on a new branch at the commit the work was on, with the index and the
// files as they were. name is what the work tree is for, as Worktree takes it.
func (w *Workspace) Unpack(ctx context.Context, folder, bundle, id string, work Work, name, branch string) (Unpacked, error) {
	return withRepo(ctx, w, folder, func(r *repository) (Unpacked, error) {
		root := w.worktreeRoot(r, name)
		opened := Unpacked{Folder: filepath.Join(root, work.Inside), Undo: func() {}}
		if _, err := os.Lstat(root); err == nil {
			arrived, err := resolve(ctx, root, nil, arrivedRef)
			if err != nil {
				return Unpacked{}, err
			}
			if arrived != work.Snapshot {
				return Unpacked{}, conflictf("%s is there already", root)
			}
			return opened, nil
		}
		if err := r.unused(ctx, branch); err != nil {
			return Unpacked{}, err
		}

		ends := context.WithoutCancel(ctx)
		opened.Undo = func() {
			_, _ = plumb(ends, r.root, nil, nil, "worktree", "remove", "--force", "--force", root)
			_ = os.RemoveAll(root)
			_ = os.Remove(filepath.Dir(root))
			// Only while it is where this call made it.
			_, _ = plumb(ends, r.root, nil, nil, "update-ref", "-d", "refs/heads/"+branch, work.Tip)
			_ = dropRefs(ends, r.root, id)
		}
		if err := r.fill(ctx, bundle, id, work, root, branch); err != nil {
			opened.Undo()
			return Unpacked{}, err
		}
		// A ref that stays goes with its package.
		_ = dropRefs(ends, r.root, id)
		return opened, nil
	})
}

func (r *repository) fill(ctx context.Context, bundle, id string, work Work, root, branch string) error {
	if err := r.receive(ctx, bundle, id, work); err != nil {
		return err
	}
	if _, err := plumb(ctx, r.root, nil, nil, "worktree", "add", "-q", "--no-checkout", "-b", branch, "--", root, work.Tip); err != nil {
		return err
	}
	env := []string{"GIT_LITERAL_PATHSPECS=1", lfsPointers}
	if _, err := plumb(ctx, root, env, nil, "read-tree", "-u", "--reset", work.Snapshot); err != nil {
		return err
	}
	// The files are written. -i has the index alone go to what was staged, and
	// -m keep what it knows of each file that is the same there.
	if _, err := plumb(ctx, root, env, nil, "read-tree", "-i", "-m", work.Snapshot+"^2"); err != nil {
		return err
	}
	if len(work.Intended) > 0 {
		if _, err := plumb(ctx, root, env, []byte(strings.Join(work.Intended, "\x00")), "add", "-f", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"); err != nil {
			return err
		}
	}
	// It exits with 1 when a file differs from the index, as the unstaged ones do.
	if _, err := ask(ctx, root, env, nil, slices.Concat(quietGit, []string{"update-index", "-q", "--refresh"})...); err != nil {
		if exit, ok := errors.AsType[*gitError](err); !ok || exit.code != 1 {
			return said("update-index", err)
		}
	}
	if err := os.MkdirAll(filepath.Join(root, work.Inside), 0o755); err != nil { //nolint:gosec // G301: a folder of the owner's checkout, as git makes them.
		return err
	}
	_, err := plumb(ctx, root, nil, nil, "update-ref", arrivedRef, work.Snapshot)
	return err
}

// unused refuses a name that makes no branch or that a branch has.
func (r *repository) unused(ctx context.Context, branch string) error {
	if _, err := plumb(ctx, r.root, nil, nil, "check-ref-format", "--branch", branch); err != nil {
		return conflictf("%q can't be the name of a branch", branch)
	}
	at, err := resolve(ctx, r.root, nil, "refs/heads/"+branch)
	if err == nil && at != "" {
		return conflictf("there is a branch %s already; name another", branch)
	}
	return err
}

// change is what a package brings back: what differs between two trees.
type change struct {
	base, now string
	// before is what base builds on: the commit under a snapshot, or base.
	before string
	files  []string
}

// arrived reads what a package brings back, from the refs an earlier call made
// or else from its bundle.
func (r *repository) arrived(ctx context.Context, bundle, id string, work Work) (change, error) {
	kept := keptRefs + id + "/"
	base, err := resolve(ctx, r.root, nil, kept+"arrived")
	if err != nil {
		return change{}, err
	}
	now, err := resolve(ctx, r.root, nil, kept+"snapshot")
	if err != nil {
		return change{}, err
	}
	if base == "" || now != work.Snapshot {
		if err := r.receive(ctx, bundle, id, work); err != nil {
			return change{}, err
		}
		if base = cmp.Or(work.Arrived, work.Base); base == "" {
			out, err := ask(ctx, r.root, nil, nil, "merge-base", "HEAD", work.Tip)
			if _, none := errors.AsType[*gitError](err); err != nil && !none {
				return change{}, err
			}
			if base = strings.TrimSpace(string(out)); base == "" {
				return change{}, conflictf("this work has no commit in common with %s, so what changed can't be told", r.root)
			}
		}
		if _, err := plumb(ctx, r.root, nil, nil, "update-ref", kept+"arrived", base); err != nil {
			return change{}, err
		}
	}
	found := change{base: base, now: work.Snapshot, before: base}
	if work.Arrived != "" {
		found.before = base + "^1"
	}
	out, err := plumb(ctx, r.root, nil, nil, "diff-tree", "-r", "-z", "--no-renames", "--name-only", found.base, found.now)
	found.files = listed(out)
	return found, err
}

// merge merges two trees that come from base. Files both changed in the same
// place are conflicts, and the tree then has git's markers in them.
func (r *repository) merge(ctx context.Context, env []string, base, ours, theirs string) (tree string, conflicts []string, err error) {
	out, err := ask(ctx, r.root, append(slices.Clone(env), lazyFetch), nil, slices.Concat(quietGit, []string{"merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", "--merge-base=" + base, ours, theirs})...)
	fields := listed(string(out))
	if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 && len(fields) > 1 {
		slices.Sort(fields[1:])
		return fields[0], slices.Compact(fields[1:]), nil
	}
	if err != nil || len(fields) == 0 {
		return "", nil, cmp.Or(said("merge-tree", err), conflictf("git merge-tree answered nothing"))
	}
	return fields[0], nil, nil
}

// Landed is a branch with what a package brings back.
type Landed struct {
	Branch string
	Files  int
	// Mixed is whether the branch has what went along too, because the change
	// builds on it.
	Mixed bool
}

// Land makes a branch with what a package brings back, on the commits made
// where it comes from. It touches no work tree and no index.
func (w *Workspace) Land(ctx context.Context, folder, bundle, id string, work Work, branch, message string) (Landed, error) {
	return withRepo(ctx, w, folder, func(r *repository) (Landed, error) {
		found, err := r.arrived(ctx, bundle, id, work)
		if err != nil {
			return Landed{}, err
		}
		if len(found.files) == 0 {
			return Landed{}, conflictf("nothing was changed there, so there is nothing to bring back")
		}
		tree, conflicts, err := r.merge(ctx, nil, found.base, found.before, found.now)
		if err != nil {
			return Landed{}, err
		}
		landed := Landed{Branch: branch, Files: len(found.files), Mixed: len(conflicts) > 0}

		ref, mark := "refs/heads/"+branch, keptRefs+id+"/landed"
		if made, err := resolve(ctx, r.root, nil, mark); err != nil {
			return Landed{}, err
		} else if made != "" {
			if at, err := resolve(ctx, r.root, nil, ref); err != nil || at == made {
				return landed, err
			}
		}
		if err := r.unused(ctx, branch); err != nil {
			return Landed{}, err
		}
		if landed.Mixed {
			if tree, err = resolve(ctx, r.root, nil, found.now+"^{tree}"); err != nil {
				return Landed{}, err
			}
		}
		tip := work.Tip
		had, err := resolve(ctx, r.root, nil, tip+"^{tree}")
		if err != nil {
			return Landed{}, err
		}
		if tree != had {
			if tip, err = plumb(ctx, r.root, nil, nil, "commit-tree", "--no-gpg-sign", tree, "-p", tip, "-m", message); err != nil {
				return Landed{}, err
			}
		}
		_, err = plumb(ctx, r.root, nil, []byte("start\ncreate "+ref+" "+tip+"\nupdate "+mark+" "+tip+"\ncommit\n"), "update-ref", "--stdin")
		return landed, err
	})
}

// Applied is what became of a change put into a work tree.
type Applied struct {
	// Files are the files the change is in, or with Conflicts those that are in
	// its way, and then nothing was changed.
	Files     []string
	Conflicts bool
}

// Apply puts what a package brings back into a work tree, on top of what is
// there, and leaves the index as it is. It changes every file or none.
func (w *Workspace) Apply(ctx context.Context, folder, bundle, id string, work Work) (Applied, error) {
	var applied Applied
	_, err := withWrites(ctx, w, folder, func(r *repository, _ *status) (written, error) {
		found, err := r.arrived(ctx, bundle, id, work)
		if err != nil {
			return written{}, err
		}
		here, err := r.snapshot(ctx)
		if err != nil {
			return written{}, said("add", err)
		}
		w.pruning.RLock()
		defer w.pruning.RUnlock()

		merged, conflicts, err := r.merge(ctx, r.ownObjects(), found.base, here, found.now)
		if err != nil {
			return written{}, err
		}
		if len(conflicts) == 0 {
			if conflicts, err = r.inTheWay(ctx, here, merged); err != nil {
				return written{}, err
			}
		}
		if len(conflicts) > 0 {
			applied = Applied{Files: conflicts, Conflicts: true}
			return written{}, nil
		}
		applied.Files = found.files

		diff := slices.Concat(quietGit, []string{"diff-tree", "-r", "-p", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all", "--src-prefix=a/", "--dst-prefix=b/", here, merged})
		patch, err := ask(ctx, r.root, r.ownObjects(), nil, diff...)
		if err != nil || len(patch) == 0 {
			return written{}, said("diff-tree", err)
		}
		// git apply writes one file after another once all of them fit, so it isn't cut off.
		ends := context.WithoutCancel(ctx)
		if _, err := plumb(ends, r.root, []string{lfsPointers}, patch, "apply", "--whitespace=nowarn", "--no-ignore-whitespace", "-"); err != nil {
			return written{}, err
		}
		cursor, err := r.settle(ends)
		return written{Cursor: cursor}, err
	})
	return applied, err
}

// inTheWay lists the files a change from one tree to another would make where
// something is that the first tree doesn't have, as a snapshot leaves out what
// git ignores and large untracked files.
func (r *repository) inTheWay(ctx context.Context, from, to string) ([]string, error) {
	out, err := plumb(ctx, r.root, r.ownObjects(), nil, "diff-tree", "-r", "-z", "--no-renames", "--name-status", "--diff-filter=AD", "--ignore-submodules=all", from, to)
	if err != nil {
		return nil, err
	}
	removed := map[string]struct{}{}
	var added, blocked []string
	records := listed(out)
	for i := 0; i+1 < len(records); i += 2 {
		if records[i] == "D" {
			removed[records[i+1]] = struct{}{}
		} else {
			added = append(added, records[i+1])
		}
	}
	stays := func(path string) bool {
		_, goes := removed[path]
		return !goes
	}
	for _, path := range added {
		if r.occupied(path, stays) {
			blocked = append(blocked, path)
		}
	}
	return blocked, nil
}

func (r *repository) occupied(path string, stays func(string) bool) bool {
	for at := range path {
		if path[at] == '/' {
			if info, err := os.Lstat(joinRoot(r.root, path[:at])); err != nil {
				return false
			} else if !info.IsDir() {
				return stays(path[:at])
			}
		}
	}
	found := false
	_ = filepath.WalkDir(joinRoot(r.root, path), func(at string, entry fs.DirEntry, err error) error {
		inside, _ := relPath(r.root, at)
		if err == nil && !entry.IsDir() && stays(inside) {
			found = true
			return filepath.SkipAll
		}
		return nil
	})
	return found
}

// DropMove removes the refs a package has in a repository, given by the folder
// git keeps it in. A repository that is gone has none.
func (w *Workspace) DropMove(ctx context.Context, repository, id string) error {
	if _, err := os.Stat(repository); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return dropRefs(ctx, repository, id)
}

func dropRefs(ctx context.Context, dir, id string) error {
	refs, err := plumb(ctx, dir, nil, nil, "for-each-ref", "--format=delete %(refname)", keptRefs+id+"/")
	if err != nil || refs == "" {
		return err
	}
	_, err = plumb(ctx, dir, nil, []byte(refs+"\n"), "update-ref", "--stdin")
	return err
}

// MatchRemote answers with the folders whose repository has a remote that is
// the same repository as remote. Those whose origin it is come first, and of
// them those that are the top of their checkout.
func MatchRemote(ctx context.Context, folders []string, remote string) ([]string, error) {
	wanted := repositoryName(remote)
	ranks := make([]int, len(folders))
	slots := make(chan struct{}, matching)
	var wg sync.WaitGroup
	for at, folder := range folders {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			ranks[at] = matchRank(ctx, folder, wanted)
		})
	}
	wg.Wait()
	matched := []string{}
	for rank := 4; rank > 0; rank-- {
		for at, folder := range folders {
			if ranks[at] == rank {
				matched = append(matched, folder)
			}
		}
	}
	return matched, ctx.Err()
}

func matchRank(ctx context.Context, folder, wanted string) int {
	g, err := GitOf(ctx, folder)
	if err != nil || g.Top == "" {
		return 0
	}
	out, err := ask(ctx, folder, nil, nil, "remote", "-v")
	if err != nil {
		return 0
	}
	rank := 0
	for line := range strings.Lines(string(out)) {
		name, rest, _ := strings.Cut(line, "\t")
		address, _, fetches := strings.Cut(rest, " (fetch)")
		if !fetches || repositoryName(address) != wanted {
			continue
		}
		rank = max(rank, 1)
		if name == "origin" {
			rank = 3
		}
	}
	if rank > 0 && sameFolder(folder, g.Top) {
		rank++
	}
	return rank
}

// publicAddress takes the credentials out of a remote's address. The user of
// an ssh address stays: ssh needs it, and it is no secret.
func publicAddress(address string) string {
	scheme, rest, isURL := strings.Cut(address, "://")
	authority, path, _ := strings.Cut(rest, "/")
	at := strings.LastIndex(authority, "@")
	if !isURL || at < 0 {
		return address
	}
	user, _, _ := strings.Cut(authority[:at], ":")
	host := authority[at+1:]
	if strings.Contains(scheme, "ssh") {
		host = user + "@" + host
	}
	return scheme + "://" + host + "/" + path
}

// repositoryName is the same for every address of one repository: over ssh, in
// either way of writing it, over https, and with or without a user and .git.
func repositoryName(address string) string {
	address = strings.TrimSpace(address)
	scheme, rest, isURL := strings.Cut(address, "://")
	var host, path string
	if isURL {
		host, path, _ = strings.Cut(rest, "/")
	} else if before, after, found := strings.Cut(address, ":"); found && !strings.Contains(before, "/") {
		host, path = before, after
	}
	if host == "" {
		return strings.TrimSuffix(filepath.Clean(strings.TrimPrefix(address, "file://")), ".git")
	}
	host = host[strings.LastIndex(host, "@")+1:]
	if port := map[string]string{"ssh": ":22", "https": ":443", "http": ":80", "git": ":9418"}[scheme]; port != "" {
		host = strings.TrimSuffix(host, port)
	}
	return strings.ToLower(host + "/" + strings.Trim(strings.TrimSuffix(strings.Trim(path, "/"), ".git"), "/"))
}

func sameFolder(a, b string) bool {
	one, err := os.Stat(a)
	if err != nil {
		return false
	}
	other, err := os.Stat(b)
	return err == nil && os.SameFile(one, other)
}
