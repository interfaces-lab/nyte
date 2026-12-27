package workspace

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

const (
	logDefault       = 50
	patchLimit       = 4 << 20
	blameLimit       = snapshotFileLimit
	binaryWithin     = 8000
	untrackedPatches = 4
	commitFormat     = "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s"
)

type (
	compareParams struct {
		api.Object
		Folder           abs.Path `json:"folder"`
		Old              string   `json:"old"`
		New              string   `json:"new"`
		IgnoreWhitespace bool     `json:"ignore_whitespace,omitzero"`
	}
	patchesParams struct {
		api.Object
		Folder           abs.Path `json:"folder"`
		Old              string   `json:"old"`
		New              string   `json:"new"`
		Paths            []string `json:"paths"`
		IgnoreWhitespace bool     `json:"ignore_whitespace,omitzero"`
	}
	fileParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Old    string   `json:"old"`
		New    string   `json:"new"`
		Path   string   `json:"path"`
	}
	folderParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
	}
	blobParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		ID     string   `json:"id"`
	}
	logParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Rev    string   `json:"rev,omitzero"`
		Skip   uint     `json:"skip,omitzero"`
		Limit  uint     `json:"limit,omitzero"`
	}
	pathParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path"`
	}
	changesResult struct {
		api.Object
		Files []Changed `json:"files"`
	}
	patchesResult struct {
		api.Object
		Patches []Changed `json:"patches"`
	}
	fileResult struct {
		api.Object
		Old *Side `json:"old,omitzero"`
		New *Side `json:"new,omitzero"`
	}
	blobResult struct {
		api.Object
		Blob Side `json:"blob"`
	}
	refsResult struct {
		api.Object
		Head     string   `json:"head,omitzero"`
		Branch   string   `json:"branch,omitzero"`
		Branches []Branch `json:"branches"`
		Remotes  []string `json:"remotes"`
		Default  string   `json:"default,omitzero" jsonschema:"the branch the remote calls its default, such as origin/main, or a local main or master when no remote names one"`
	}
	logResult struct {
		api.Object
		Commits []Commit `json:"commits"`
		More    bool     `json:"more"`
	}
	blameResult struct {
		api.Object
		Ranges  []Range  `json:"ranges"`
		Commits []Commit `json:"commits"`
	}
	comparison struct {
		old, new         string
		ignoreWhitespace bool
	}
)

type Changed struct {
	Path      string `json:"path"`
	From      string `json:"from,omitzero"`
	Status    string `json:"status"`
	Untracked bool   `json:"untracked,omitzero"`
	ID        string `json:"id"`
	Binary    bool   `json:"binary,omitzero"`
	Added     int    `json:"added"`
	Removed   int    `json:"removed"`
	Patch     string `json:"patch,omitzero"`
	Limit     int    `json:"limit,omitzero"`
}

type Side struct {
	Text      string `json:"text,omitzero"`
	Binary    bool   `json:"binary,omitzero"`
	Truncated bool   `json:"truncated,omitzero"`
}

type Branch struct {
	Name     string `json:"name"`
	Commit   string `json:"commit"`
	Upstream string `json:"upstream,omitzero"`
}

type Commit struct {
	ID      string   `json:"id"`
	Parents []string `json:"parents"`
	Author  string   `json:"author"`
	Email   string   `json:"email"`
	Time    int64    `json:"time"`
	Subject string   `json:"subject"`
}

type Range struct {
	Start  int    `json:"start"`
	Count  int    `json:"count"`
	Commit string `json:"commit,omitzero"`
}

var changeStates = map[byte]string{'A': "added", 'C': "added", 'D': "deleted", 'M': "modified", 'R': "renamed", 'T': "type_changed", 'U': "unmerged"}

func (w *Workspace) changes(ctx context.Context, _ api.Owner, p compareParams) (changesResult, error) {
	return withCompared(ctx, w, p, func(r *repository, c comparison) (changesResult, error) {
		files, err := r.changes(ctx, c)
		return changesResult{Files: files}, err
	})
}

func (w *Workspace) patches(ctx context.Context, _ api.Owner, p patchesParams) (patchesResult, error) {
	return withCompared(ctx, w, compareParams{Folder: p.Folder, Old: p.Old, New: p.New, IgnoreWhitespace: p.IgnoreWhitespace}, func(r *repository, c comparison) (patchesResult, error) {
		patches, err := r.patches(ctx, c, p.Paths)
		return patchesResult{Patches: patches}, err
	})
}

// patches are the files of paths that differ in c, each with its patch.
func (r *repository) patches(ctx context.Context, c comparison, paths []string) ([]Changed, error) {
	listed, err := r.changes(ctx, c)
	if err != nil {
		return nil, err
	}
	st := &status{}
	if c.new == "worktree" {
		if st, _, err = r.current(ctx); err != nil {
			return nil, err
		}
	}
	var wanted []Changed
	var kept []string
	// The paths asked for can be few enough for git to pair files that the
	// whole listing left apart, so only the renames it listed are paired.
	var renamed, unpaired diffed
	for _, file := range listed {
		if !slices.Contains(paths, file.Path) && (file.From == "" || !slices.Contains(paths, file.From)) {
			continue
		}
		i := len(wanted)
		wanted = append(wanted, file)
		if file.Untracked || file.Status == "conflicted" {
			continue
		}
		if known, _ := st.file(file.Path); known.Worktree == "untracked" {
			kept = append(kept, file.Path)
		}
		if file.From != "" {
			renamed.paths, renamed.at = append(renamed.paths, file.Path, file.From), append(renamed.at, i)
		} else {
			unpaired.paths, unpaired.at = append(unpaired.paths, file.Path), append(unpaired.at, i)
		}
	}
	env, args := r.fetching(c), []string(nil)
	if len(renamed.at)+len(unpaired.at) > 0 {
		if args, err = r.diffArgs(ctx, c); err != nil {
			return nil, err
		}
	}
	if len(kept) > 0 {
		indexed, done, err := r.indexing(ctx, c, kept)
		if err != nil {
			return nil, err
		}
		defer done()
		env = indexed
	}
	for _, group := range []diffed{renamed, {unpaired.paths, unpaired.at, []string{"--no-renames"}}} {
		if len(group.at) == 0 {
			continue
		}
		out, diffErr := r.ask(ctx, env, nil, slices.Concat(patchFlags, group.flags, args, group.paths)...)
		if diffErr != nil {
			return nil, unresolved(diffErr)
		}
		var texts []string
		for rest := string(out); rest != ""; {
			end := len(rest)
			if at := strings.Index(rest, "\ndiff "); at >= 0 {
				end = at + 1
			}
			header, _, _ := strings.Cut(rest, "\n")
			if last := len(texts) - 1; last >= 0 && strings.HasPrefix(texts[last], header+"\n") {
				texts[last] += rest[:end]
			} else {
				texts = append(texts, rest[:end])
			}
			rest = rest[end:]
		}
		if len(texts) != len(group.at) {
			return nil, fmt.Errorf("git diff printed %d patches for %d files", len(texts), len(group.at))
		}
		for n, i := range group.at {
			wanted[i].setPatch(texts[n])
		}
	}
	var group sync.WaitGroup
	failed, slots, flags := make([]error, len(wanted)), make(chan struct{}, untrackedPatches), slices.Clone(patchFlags)
	if c.ignoreWhitespace {
		flags = append(flags, "-w")
	}
	for i, file := range wanted {
		if !file.Untracked || file.Limit > 0 {
			continue
		}
		slots <- struct{}{}
		group.Go(func() {
			defer func() { <-slots }()
			out, err := r.git(ctx, slices.Concat(flags, []string{"--no-index", "--", "/dev/null", file.Path})...)
			if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 {
				err = nil
			}
			wanted[i].setPatch(string(out))
			failed[i] = err
		})
	}
	group.Wait()
	return wanted, errors.Join(failed...)
}

type diffed struct {
	paths []string
	at    []int
	flags []string
}

// indexing answers the environment of a git that has paths, which are sorted,
// in its index as c.old has them, though the repository's index doesn't. git takes a file that is
// missing from the index for deleted, even while it is in the folder.
func (r *repository) indexing(ctx context.Context, c comparison, paths []string) ([]string, func(), error) {
	old, err := r.base(ctx, c.old)
	if err != nil {
		return nil, nil, err
	}
	listed, err := r.ask(ctx, r.fetching(c), nil, "ls-tree", "-r", "-z", "--full-tree", old)
	if err != nil {
		return nil, nil, unresolved(err)
	}
	var entries []byte
	for entry := range bytes.SplitSeq(listed, []byte{0}) {
		if _, path, ok := bytes.Cut(entry, []byte{'\t'}); ok {
			if _, wanted := slices.BinarySearch(paths, string(path)); wanted {
				entries = append(append(entries, entry...), 0)
			}
		}
	}
	temporary, err := os.MkdirTemp(filepath.Dir(r.index), "diff-")
	if err != nil {
		return nil, nil, err
	}
	done := func() { _ = os.RemoveAll(temporary) }
	index := filepath.Join(temporary, "index")
	env := append(r.fetching(c), "GIT_INDEX_FILE="+index)
	if err = copyIndex(filepath.Join(r.gitDir, "index"), index); err == nil {
		_, err = r.ask(ctx, env, entries, "update-index", "-z", "--index-info")
	}
	if err != nil {
		done()
		return nil, nil, err
	}
	return env, done, nil
}

func (w *Workspace) file(ctx context.Context, _ api.Owner, p fileParams) (fileResult, error) {
	return withCompared(ctx, w, compareParams{Folder: p.Folder, Old: p.Old, New: p.New}, func(r *repository, c comparison) (fileResult, error) {
		listed, err := r.changes(ctx, c)
		if err != nil {
			return fileResult{}, err
		}
		from := p.Path
		if at := slices.IndexFunc(listed, func(f Changed) bool { return f.Path == p.Path && f.From != "" }); at >= 0 {
			from = listed[at].From
		}
		env := r.fetching(c)
		if c.old, err = r.base(ctx, c.old); err != nil {
			return fileResult{}, err
		}
		var result fileResult
		if result.Old, err = r.read(ctx, env, c.old, from); err != nil {
			return fileResult{}, err
		}
		result.New, err = r.read(ctx, env, c.new, p.Path)
		return result, err
	})
}

func withCompared[T any](ctx context.Context, w *Workspace, p compareParams, fn func(*repository, comparison) (T, error)) (T, error) {
	c := comparison{old: p.Old, new: p.New, ignoreWhitespace: p.IgnoreWhitespace}
	var zero T
	switch {
	case p.Old == "" || p.New == "" || strings.HasPrefix(p.Old, "-") || strings.HasPrefix(p.New, "-"):
		return zero, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q and %q should each be worktree, index or a revision", p.Old, p.New)}
	case c.old == "worktree" || (c.new != "worktree" && c.old == "index"):
		return zero, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s can't be compared with %s: worktree is only ever new, and index is new against a revision or old against worktree", p.Old, p.New)}
	}
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (T, error) { return fn(r, c) })
}

// fetching is the environment of the git commands that read a comparison. A
// partial clone may have to fetch what a branch or commit the owner chose holds.
// It has what HEAD and the index hold, which is compared without being asked for.
func (r *repository) fetching(c comparison) []string {
	if c.old == "HEAD" || c.old == "index" {
		return slices.Clone(r.env)
	}
	return append(slices.Clone(r.env), "GIT_NO_LAZY_FETCH=0")
}

func (r *repository) base(ctx context.Context, rev string) (string, error) {
	a, b, ok := strings.Cut(rev, "...")
	if !ok {
		return rev, nil
	}
	out, err := r.git(ctx, "merge-base", "--end-of-options", cmp.Or(a, "HEAD"), cmp.Or(b, "HEAD"))
	if err != nil {
		return "", unresolved(err)
	}
	return strings.TrimSpace(string(out)), nil
}

func (r *repository) diffArgs(ctx context.Context, c comparison) ([]string, error) {
	old, err := r.base(ctx, c.old)
	if err != nil {
		return nil, err
	}
	var args []string
	if c.ignoreWhitespace {
		args = append(args, "-w")
	}
	switch {
	case c.old == "index":
	case c.new == "worktree":
		args = append(args, old)
	case c.new == "index":
		args = append(args, "--cached", old)
	default:
		args = append(args, old, c.new)
	}
	return append(args, "--"), nil
}

func (r *repository) changes(ctx context.Context, c comparison) ([]Changed, error) {
	r.stream.Flush()
	r.mu.Lock()
	generation := r.generation
	if r.comparedAt != generation {
		r.compared, r.comparedAt = map[comparison][]Changed{}, generation
	}
	cached, ok := r.compared[c]
	r.mu.Unlock()
	if ok {
		return cached, nil
	}
	args, err := r.diffArgs(ctx, c)
	if err != nil {
		return nil, err
	}
	args = append([]string{"-c", "diff.autoRefreshIndex=false", "diff", "--raw", "--numstat", "-z", "--no-abbrev", "-M", "-l1000", "--no-ext-diff", "--no-textconv", "-O/dev/null"}, args...)
	out, err := r.ask(ctx, r.fetching(c), nil, args...)
	if err != nil {
		return nil, unresolved(err)
	}
	st := &status{}
	var kept []string
	if c.new == "worktree" {
		if st, _, err = r.current(ctx); err != nil {
			return nil, err
		}
		if kept = keptOnDisk(string(out), st); len(kept) > 0 {
			env, done, err := r.indexing(ctx, c, kept)
			if err != nil {
				return nil, err
			}
			defer done()
			if out, err = r.ask(ctx, env, nil, args...); err != nil {
				return nil, unresolved(err)
			}
		}
	}
	var listed []Changed
	if len(out) > 0 {
		tokens := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
		end := 0
		for end+1 < len(tokens) && strings.HasPrefix(tokens[end], ":") {
			if l := tokens[end][strings.LastIndexByte(tokens[end], ' ')+1]; l == 'R' || l == 'C' {
				end += 3
			} else {
				end += 2
			}
		}
		counts := map[string][2]int{}
		for i := end; i < len(tokens); {
			added, rest, _ := strings.Cut(tokens[i], "\t")
			removed, p, _ := strings.Cut(rest, "\t")
			if i++; p == "" && i+1 < len(tokens) {
				p, i = tokens[i+1], i+2
			}
			a, d := -1, 0
			if added != "-" {
				a, _ = strconv.Atoi(added)
				d, _ = strconv.Atoi(removed)
			}
			counts[p] = [2]int{a, d}
		}
		for i := 0; i+1 < end; i += 2 {
			letter, record := tokens[i][strings.LastIndexByte(tokens[i], ' ')+1], tokens[i]+"\x00"+tokens[i+1]
			file := Changed{Path: tokens[i+1], Status: changeStates[letter]}
			if letter == 'R' || letter == 'C' {
				i++
				record, file.Path = record+"\x00"+tokens[i+1], tokens[i+1]
				if letter == 'R' {
					file.From = tokens[i]
				}
			}
			known, has := st.file(file.Path)
			s, counted := counts[file.Path]
			if file.Status == "unmerged" || has && known.Conflict != "" || file.Status == "modified" && !counted {
				continue
			}
			file.ID = changeID(c, record, st, file.Path)
			if s[0] < 0 {
				file.Binary = true
			} else {
				file.Added, file.Removed = s[0], s[1]
			}
			listed = append(listed, file)
		}
	}
	for _, file := range st.files {
		_, tracked := slices.BinarySearch(kept, file.Path)
		switch {
		case file.Conflict != "":
			listed = append(listed, Changed{Path: file.Path, Status: "conflicted", ID: changeID(c, "conflicted\x00"+file.Path, st, file.Path)})
		case file.Worktree == "untracked" && !strings.HasSuffix(file.Path, "/") && !tracked:
			d := Changed{Path: file.Path, Status: "added", Untracked: true, ID: changeID(c, "untracked\x00"+file.Path, st, file.Path)}
			if file.stamp.size > patchLimit {
				d.Limit = patchLimit
			} else if data, err := readWorktree(r.root, file.Path); err == nil {
				if binary(data) {
					d.Binary = true
				} else if d.Added = bytes.Count(data, []byte("\n")); len(data) > 0 && data[len(data)-1] != '\n' {
					d.Added++
				}
			}
			listed = append(listed, d)
		}
	}
	slices.SortFunc(listed, func(a, b Changed) int { return strings.Compare(a.Path, b.Path) })
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.comparedAt == generation {
		r.compared[c] = listed
	}
	return listed, nil
}

// keptOnDisk lists the files a raw diff calls deleted that are in the folder,
// untracked.
func keptOnDisk(raw string, st *status) []string {
	var kept []string
	tokens := strings.Split(raw, "\x00")
	for i, record := range tokens[:len(tokens)-1] {
		if !strings.HasPrefix(record, ":") || !strings.HasSuffix(record, " D") {
			continue
		}
		if file, _ := st.file(tokens[i+1]); file.Worktree == "untracked" {
			kept = append(kept, tokens[i+1])
		}
	}
	slices.Sort(kept)
	return kept
}

func changeID(c comparison, record string, st *status, path string) string {
	sum := sha256.New()
	fmt.Fprintf(sum, "%s\x00%t", record, c.ignoreWhitespace)
	if file, ok := st.file(path); ok {
		fmt.Fprintf(sum, "\x00%v", file.stamp)
	}
	return hex.EncodeToString(sum.Sum(nil)[:8])
}

func (c *Changed) setPatch(text string) {
	if len(text) > patchLimit {
		c.Limit = patchLimit
		return
	}
	c.Patch = strings.ToValidUTF8(text, string(utf8.RuneError))
}

func (r *repository) read(ctx context.Context, env []string, rev, path string) (*Side, error) {
	var data []byte
	var err error
	if rev == "worktree" {
		data, err = readWorktree(r.root, path)
	} else {
		if rev == "index" {
			rev = ""
		}
		data, err = r.askAtMost(ctx, env, nil, patchLimit+1, "cat-file", "blob", rev+":"+path)
	}
	if _, ok := errors.AsType[*gitError](err); ok || errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	read := sideOf(data)
	return &read, nil
}

func sideOf(data []byte) Side {
	if binary(data) {
		return Side{Binary: true}
	}
	return Side{Text: strings.ToValidUTF8(string(data[:min(len(data), patchLimit)]), string(utf8.RuneError)), Truncated: len(data) > patchLimit}
}

func (w *Workspace) blob(ctx context.Context, _ api.Owner, p blobParams) (blobResult, error) {
	if len(p.ID) != 40 && len(p.ID) != 64 || strings.Trim(p.ID, "0123456789abcdef") != "" {
		return blobResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q isn't a blob's id; give its 40 or 64 hex digits", p.ID)}
	}
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (blobResult, error) {
		data, err := r.askAtMost(ctx, r.env, nil, patchLimit+1, "cat-file", "blob", p.ID)
		if err != nil {
			return blobResult{}, unresolved(err)
		}
		return blobResult{Blob: sideOf(data)}, nil
	})
}

func readWorktree(dir, path string) ([]byte, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	switch {
	case err != nil:
		return nil, fs.ErrNotExist
	case info.Mode()&fs.ModeSymlink != 0:
		target, err := root.Readlink(path)
		return []byte(target), err
	case !info.Mode().IsRegular():
		return nil, fs.ErrNotExist
	}
	file, err := root.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, patchLimit+1))
}

func binary(data []byte) bool { return bytes.IndexByte(data[:min(len(data), binaryWithin)], 0) >= 0 }

func (w *Workspace) refs(ctx context.Context, _ api.Owner, p folderParams) (refsResult, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (refsResult, error) {
		st, _, err := r.current(ctx)
		if err != nil {
			return refsResult{}, err
		}
		out, err := r.git(ctx, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(symref:lstrip=2)", "refs/heads", "refs/remotes/*/HEAD")
		if err != nil {
			return refsResult{}, err
		}
		result := refsResult{Head: st.repository.Head, Branch: st.repository.Branch}
		for line := range strings.Lines(string(out)) {
			f := strings.SplitN(strings.TrimSuffix(line, "\n"), "\x00", 4)
			name, local := strings.CutPrefix(f[0], "refs/heads/")
			if !local {
				if f[3] != "" && (result.Default == "" || name == "refs/remotes/origin/HEAD") {
					result.Default = f[3]
				}
				continue
			}
			result.Branches = append(result.Branches, Branch{Name: name, Commit: f[1], Upstream: f[2]})
		}
		for _, name := range []string{"main", "master"} {
			if result.Default == "" && slices.ContainsFunc(result.Branches, func(b Branch) bool { return b.Name == name }) {
				result.Default = name
			}
		}
		result.Remotes, err = r.remotes(ctx)
		return result, err
	})
}

func (r *repository) remotes(ctx context.Context) ([]string, error) {
	out, err := r.git(ctx, "remote")
	return strings.Fields(string(out)), err
}

func (w *Workspace) log(ctx context.Context, _ api.Owner, p logParams) (logResult, error) {
	if strings.HasPrefix(p.Rev, "-") {
		return logResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q names no revision", p.Rev)}
	}
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (logResult, error) {
		limit := int(cmp.Or(p.Limit, logDefault))
		out, err := r.git(ctx, "log", "--no-show-signature", "-z", commitFormat, "--skip="+strconv.Itoa(int(p.Skip)), "--max-count="+strconv.Itoa(limit+1), cmp.Or(p.Rev, "HEAD"), "--")
		if _, ok := errors.AsType[*gitError](err); ok && p.Rev == "" {
			return logResult{}, nil
		}
		if err != nil {
			return logResult{}, unresolved(err)
		}
		listed := describeCommits(out)
		return logResult{Commits: listed[:min(len(listed), limit)], More: len(listed) > limit}, nil
	})
}

func (w *Workspace) blame(ctx context.Context, _ api.Owner, p pathParams) (blameResult, error) {
	return withRepo(ctx, w, string(p.Folder), func(r *repository) (blameResult, error) {
		notFound := &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s has no file %q to blame", r.root, p.Path)}
		root, err := os.OpenRoot(r.root)
		if err != nil {
			return blameResult{}, err
		}
		defer root.Close()
		switch info, err := root.Lstat(p.Path); {
		case errors.Is(err, fs.ErrNotExist) || (err == nil && info.IsDir()):
			return blameResult{}, notFound
		case err != nil:
			return blameResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q is not inside %s", p.Path, r.root)}
		case info.Size() > blameLimit:
			return blameResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q is %d bytes, over the %d-byte blame limit", p.Path, info.Size(), blameLimit)}
		}
		bounded := func(input []byte, args ...string) ([]byte, error) {
			out, err := r.askAtMost(ctx, r.env, input, blameLimit+1, args...)
			if err == nil && len(out) > blameLimit {
				return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("blame output for %q exceeds the %d-byte limit", p.Path, blameLimit)}
			}
			return out, err
		}
		out, err := bounded(nil, "blame", "--no-textconv", "--porcelain", "--", p.Path)
		if _, ok := errors.AsType[*gitError](err); ok {
			return blameResult{}, notFound
		}
		if err != nil {
			return blameResult{}, err
		}
		var result blameResult
		var named []string
		seen := map[string]struct{}{}
		for line := range strings.Lines(string(out)) {
			if line[0] == '\t' {
				continue
			}
			commit, rest, ok := strings.Cut(strings.TrimSuffix(line, "\n"), " ")
			if !ok || len(commit) < 40 {
				continue
			}
			_, rest, ok1 := strings.Cut(rest, " ")
			startS, countS, ok2 := strings.Cut(rest, " ")
			if !ok1 || !ok2 {
				continue
			}
			start, err1 := strconv.Atoi(startS)
			count, err2 := strconv.Atoi(countS)
			if err1 != nil || err2 != nil {
				continue
			}
			if strings.Trim(commit, "0") == "" {
				commit = ""
			} else if _, ok := seen[commit]; !ok {
				seen[commit], named = struct{}{}, append(named, commit)
			}
			if last := len(result.Ranges) - 1; last >= 0 && result.Ranges[last].Commit == commit && result.Ranges[last].Start+result.Ranges[last].Count == start {
				result.Ranges[last].Count += count
			} else {
				result.Ranges = append(result.Ranges, Range{Start: start, Count: count, Commit: commit})
			}
		}
		if len(named) == 0 {
			return result, nil
		}
		if out, err = bounded([]byte(strings.Join(named, "\n")+"\n"), "log", "--no-show-signature", "--no-walk=unsorted", "-z", commitFormat, "--stdin"); err != nil {
			return blameResult{}, err
		}
		result.Commits = describeCommits(out)
		return result, nil
	})
}

func describeCommits(out []byte) []Commit {
	if len(out) == 0 {
		return nil
	}
	f := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	commits := make([]Commit, 0, len(f)/6)
	for ; len(f) >= 6; f = f[6:] {
		committed, _ := strconv.ParseInt(f[4], 10, 64)
		commits = append(commits, Commit{ID: f[0], Parents: strings.Fields(f[1]), Author: f[2], Email: f[3], Time: committed, Subject: f[5]})
	}
	return commits
}
