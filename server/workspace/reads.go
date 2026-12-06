package workspace

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	// logDefault is how many commits git.log lists when the caller gives no
	// limit: a screenful of history with room to scroll.
	logDefault = 50

	// patchLimit is the most bytes a patch, or a side of git.file, may have.
	// Past it a client can't draw the file usefully anyway.
	patchLimit = 4 << 20

	// binaryWithin is how far into a file git looks for a NUL byte to call
	// it binary.
	binaryWithin = 8000

	// untrackedPatches is how many patches of untracked files are made at
	// once, each by its own git.
	untrackedPatches = 4
)

type compareParams struct {
	api.Object

	Folder           string `json:"folder"`
	Old              string `json:"old"`
	New              string `json:"new"`
	IgnoreWhitespace bool   `json:"ignore_whitespace,omitzero"`
}

type patchesParams struct {
	api.Object

	Folder           string   `json:"folder"`
	Old              string   `json:"old"`
	New              string   `json:"new"`
	Paths            []string `json:"paths"`
	IgnoreWhitespace bool     `json:"ignore_whitespace,omitzero"`
}

type fileParams struct {
	api.Object

	Folder string `json:"folder"`
	Old    string `json:"old"`
	New    string `json:"new"`
	Path   string `json:"path"`
}

// Changed is one file that differs between two states. Patch is set only by
// git.patches. Limit is set when the patch, or an untracked file, was too
// large, and then there is no patch; an untracked file has no count then
// either. A conflicted file has no patch and no counts: it is drawn from its
// content, which holds the conflict markers.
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

type changesResult struct {
	api.Object

	Files []Changed `json:"files"`
}

type patchesResult struct {
	api.Object

	Patches []Changed `json:"patches"`
}

// Side is one side of a file. Text is cut at the limit when Truncated says
// so, and absent for a binary file.
type Side struct {
	Text      string `json:"text,omitzero"`
	Binary    bool   `json:"binary,omitzero"`
	Truncated bool   `json:"truncated,omitzero"`
}

type fileResult struct {
	api.Object

	Old *Side `json:"old,omitzero"`
	New *Side `json:"new,omitzero"`
}

type folderParams struct {
	api.Object

	Folder string `json:"folder"`
}

type Branch struct {
	Name     string `json:"name"`
	Commit   string `json:"commit"`
	Upstream string `json:"upstream,omitzero"`
}

type refsResult struct {
	api.Object

	Head     string   `json:"head,omitzero"`
	Branch   string   `json:"branch,omitzero"`
	Branches []Branch `json:"branches"`
	Remotes  []string `json:"remotes"`
}

type logParams struct {
	api.Object

	Folder string `json:"folder"`
	Rev    string `json:"rev,omitzero"`
	Skip   uint   `json:"skip,omitzero"`
	Limit  uint   `json:"limit,omitzero"`
}

// Commit is a commit as a list shows it. Time is when it was committed, in
// seconds since 1970.
type Commit struct {
	ID      string   `json:"id"`
	Parents []string `json:"parents"`
	Author  string   `json:"author"`
	Email   string   `json:"email"`
	Time    int64    `json:"time"`
	Subject string   `json:"subject"`
}

type logResult struct {
	api.Object

	Commits []Commit `json:"commits"`
	More    bool     `json:"more"`
}

// pathParams names one path in a folder.
type pathParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
}

// Range is a run of lines one commit last changed. Start counts from 1. A
// range without a commit is lines not committed yet.
type Range struct {
	Start  int    `json:"start"`
	Count  int    `json:"count"`
	Commit string `json:"commit,omitzero"`
}

type blameResult struct {
	api.Object

	Ranges  []Range  `json:"ranges"`
	Commits []Commit `json:"commits"`
}

// place is where one side of a comparison is read from.
type place uint8

const (
	revision place = iota
	worktree
	index
)

// state is one side of a comparison, as a caller named it.
type state struct {
	place place
	rev   string
}

// comparison is two states of a repository's files and how to compare them.
// It is also the key a list of changes is kept under.
type comparison struct {
	old, new         state
	ignoreWhitespace bool
}

// commitFormat is how git log prints a commit for describeCommits.
const commitFormat = "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s"

// changeStates are the statuses git diff --raw prints. U is an unmerged
// path, which git lists again as modified.
var changeStates = map[byte]string{'A': "added", 'C': "added", 'D': "deleted", 'M': "modified", 'R': "renamed", 'T': "type_changed", 'U': "unmerged"}

func (w *Workspace) changes(ctx context.Context, _ api.Owner, p compareParams) (changesResult, error) {
	repo, c, err := w.compared(ctx, p)
	if err != nil {
		return changesResult{}, err
	}

	files, err := repo.changes(ctx, c)

	return changesResult{Files: files}, err
}

func (w *Workspace) patches(ctx context.Context, _ api.Owner, p patchesParams) (patchesResult, error) {
	repo, c, err := w.compared(ctx, compareParams{Folder: p.Folder, Old: p.Old, New: p.New, IgnoreWhitespace: p.IgnoreWhitespace})
	if err != nil {
		return patchesResult{}, err
	}

	listed, err := repo.changes(ctx, c)
	if err != nil {
		return patchesResult{}, err
	}

	var wanted []Changed

	for _, file := range listed {
		if slices.Contains(p.Paths, file.Path) || file.From != "" && slices.Contains(p.Paths, file.From) {
			wanted = append(wanted, file)
		}
	}

	return patchesResult{Patches: wanted}, repo.patch(ctx, c, wanted)
}

func (w *Workspace) file(ctx context.Context, _ api.Owner, p fileParams) (fileResult, error) {
	repo, c, err := w.compared(ctx, compareParams{Folder: p.Folder, Old: p.Old, New: p.New})
	if err != nil {
		return fileResult{}, err
	}

	listed, err := repo.changes(ctx, c)
	if err != nil {
		return fileResult{}, err
	}

	// A renamed file's old side is where it came from.
	from := p.Path

	if at := slices.IndexFunc(listed, func(file Changed) bool { return file.Path == p.Path && file.From != "" }); at >= 0 {
		from = listed[at].From
	}

	if c.old.rev, err = repo.base(ctx, c.old); err != nil {
		return fileResult{}, err
	}

	var result fileResult

	if result.Old, err = repo.read(ctx, c.old, from); err != nil {
		return fileResult{}, err
	}

	result.New, err = repo.read(ctx, c.new, p.Path)

	return result, err
}

// compared reads what a caller asked to compare in a folder's repository.
// worktree is only ever new, and index is new against a revision or old
// against worktree: git diff compares nothing else. A name that git would
// read as an option is refused.
func (w *Workspace) compared(ctx context.Context, p compareParams) (*repository, comparison, error) {
	c := comparison{old: parseState(p.Old), new: parseState(p.New), ignoreWhitespace: p.IgnoreWhitespace}

	switch {
	case p.Old == "" || p.New == "" || strings.HasPrefix(p.Old, "-") || strings.HasPrefix(p.New, "-"):
		return nil, comparison{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q and %q should each be worktree, index or a revision", p.Old, p.New)}
	case c.old.place == worktree || (c.new.place != worktree && c.old.place != revision):
		return nil, comparison{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s can't be compared with %s: worktree is only ever new, and index is new against a revision or old against worktree", p.Old, p.New)}
	}

	repo, err := w.repository(ctx, p.Folder)

	return repo, c, err
}

func parseState(name string) state {
	switch name {
	case "worktree":
		return state{place: worktree}
	case "index":
		return state{place: index}
	}

	return state{place: revision, rev: name}
}

// base reads A...B, which names the merge base of A and B, HEAD where a side
// is empty. Any other state is the revision it names.
func (r *repository) base(ctx context.Context, s state) (string, error) {
	a, b, ok := strings.Cut(s.rev, "...")
	if !ok {
		return s.rev, nil
	}

	out, err := ask(ctx, r.root, r.env, nil, "merge-base", "--end-of-options", cmp.Or(a, "HEAD"), cmp.Or(b, "HEAD"))
	if err != nil {
		return "", unresolved(err)
	}

	return strings.TrimSpace(string(out)), nil
}

// diffArgs are what git diff is given to compare two states, ending in the
// -- that keeps revisions from being read as paths.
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
	case c.old.place == index:
	case c.new.place == worktree:
		args = append(args, old)
	case c.new.place == index:
		args = append(args, "--cached", old)
	default:
		args = append(args, old, c.new.rev)
	}

	return append(args, "--"), nil
}

// changes lists what differs between two states, as git diff --raw and
// --numstat say, with the untracked files when the new side is the work
// tree. A list is kept until the next file event that matters. The events
// for what was written before the call are taken in first, so a list kept
// from before a write isn't given for after it.
func (r *repository) changes(ctx context.Context, c comparison) ([]Changed, error) {
	r.stream.Flush()

	r.mu.Lock()
	generation := r.generation

	if r.comparedAt != generation {
		r.compared, r.comparedAt = map[comparison][]Changed{}, generation
	}

	kept, ok := r.compared[c]
	r.mu.Unlock()

	if ok {
		return kept, nil
	}

	args, err := r.diffArgs(ctx, c)
	if err != nil {
		return nil, err
	}

	out, err := ask(ctx, r.root, r.env, nil, append([]string{"-c", "diff.autoRefreshIndex=false", "diff", "--raw", "--numstat", "-z", "--no-abbrev", "-M", "-l1000", "--no-ext-diff", "--no-textconv", "-O/dev/null"}, args...)...)
	if err != nil {
		return nil, unresolved(err)
	}

	held := &status{}

	if c.new.place == worktree {
		if held, _, err = r.current(ctx); err != nil {
			return nil, err
		}
	}

	listed := parseChanges(string(out), c, held)

	for _, file := range held.files {
		switch {
		case file.Conflict != "":
			listed = append(listed, Changed{Path: file.Path, Status: "conflicted", ID: changeID(c, "conflicted\x00"+file.Path, held, file.Path)})
		case file.Worktree == "untracked" && !strings.HasSuffix(file.Path, "/"):
			listed = append(listed, describeUntracked(r.root, file, changeID(c, "untracked\x00"+file.Path, held, file.Path)))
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

// parseChanges reads what git diff --raw --numstat -z printed: a record for
// each file, then the counts of each file with a change to count, by path.
func parseChanges(out string, c comparison, held *status) []Changed {
	if out == "" {
		return nil
	}

	var listed []Changed

	tokens := strings.Split(strings.TrimSuffix(out, "\x00"), "\x00")
	i := 0

	for ; i+1 < len(tokens) && strings.HasPrefix(tokens[i], ":"); i += 2 {
		letter := tokens[i][strings.LastIndexByte(tokens[i], ' ')+1]
		record := tokens[i] + "\x00" + tokens[i+1]
		file := Changed{Path: tokens[i+1], Status: changeStates[letter]}

		if letter == 'R' || letter == 'C' {
			i++
			record += "\x00" + tokens[i+1]
			file.Path = tokens[i+1]
		}

		if letter == 'R' {
			file.From = tokens[i]
		}

		file.ID = changeID(c, record, held, file.Path)
		listed = append(listed, file)
	}

	counts := map[string][2]string{}

	for i < len(tokens) {
		added, rest, _ := strings.Cut(tokens[i], "\t")
		removed, path, _ := strings.Cut(rest, "\t")

		// A rename's or a copy's counts name both of its paths after them.
		if i++; path == "" && i+1 < len(tokens) {
			path = tokens[i+1]
			i += 2
		}

		counts[path] = [2]string{added, removed}
	}

	// git lists an unmerged path as unmerged, and again as modified when it
	// has a side to compare. The caller lists it once, as conflicted, from
	// the status. A file whose stat changed and not its content is listed
	// as modified, because git doesn't refresh the user's index, and has no
	// counts; it hasn't changed.
	listed = slices.DeleteFunc(listed, func(file Changed) bool {
		at, ok := slices.BinarySearchFunc(held.files, file.Path, func(held File, path string) int { return strings.Compare(held.Path, path) })
		_, counted := counts[file.Path]

		return file.Status == "unmerged" || ok && held.files[at].Conflict != "" || file.Status == "modified" && !counted
	})

	for n, file := range listed {
		added, removed := counts[file.Path][0], counts[file.Path][1]

		if added == "-" {
			listed[n].Binary = true

			continue
		}

		listed[n].Added, _ = strconv.Atoi(added)
		listed[n].Removed, _ = strconv.Atoi(removed)
	}

	return listed
}

// changeID names what a change holds, so it changes whenever its patch
// would: the record git printed and the file's stamp in held, the status
// when the new side is the work tree, because git names no object for a
// work tree file it didn't read.
func changeID(c comparison, record string, held *status, path string) string {
	sum := sha256.New()

	fmt.Fprintf(sum, "%s\x00%t", record, c.ignoreWhitespace)

	if at, ok := slices.BinarySearchFunc(held.files, path, func(file File, path string) int { return strings.Compare(file.Path, path) }); ok {
		fmt.Fprintf(sum, "\x00%v", held.files[at].stamp)
	}

	return hex.EncodeToString(sum.Sum(nil)[:8])
}

// describeUntracked counts an untracked file as git diff counts a new
// file. One too large, or that can't be read, has no count.
func describeUntracked(root string, file File, id string) Changed {
	described := Changed{Path: file.Path, Status: "added", Untracked: true, ID: id}

	if file.stamp.size > patchLimit {
		described.Limit = patchLimit

		return described
	}

	data, err := readWorktree(root, file.Path)

	switch {
	case err != nil:
	case binary(data):
		described.Binary = true
	default:
		described.Added = bytes.Count(data, []byte("\n"))

		if len(data) > 0 && data[len(data)-1] != '\n' {
			described.Added++
		}
	}

	return described
}

// patch fills in the patch of each change as git diff prints it: one git
// for the tracked files, with both paths of a rename, and one for each
// untracked file, which git diff knows only against nothing.
func (r *repository) patch(ctx context.Context, c comparison, wanted []Changed) error {
	var (
		paths   []string
		tracked []int
	)

	for i, file := range wanted {
		if file.Untracked || file.Status == "conflicted" {
			continue
		}

		paths, tracked = append(paths, file.Path), append(tracked, i)

		if file.From != "" {
			paths = append(paths, file.From)
		}
	}

	if len(tracked) > 0 {
		args, err := r.diffArgs(ctx, c)
		if err != nil {
			return err
		}

		out, err := ask(ctx, r.root, r.env, nil, slices.Concat(patchFlags, args, paths)...)
		if err != nil {
			return unresolved(err)
		}

		// git prints the files in the order it lists them, which is the
		// order of the list.
		texts := splitPatches(string(out))
		if len(texts) != len(tracked) {
			return fmt.Errorf("git diff printed %d patches for %d files", len(texts), len(tracked))
		}

		for n, i := range tracked {
			wanted[i].setPatch(texts[n])
		}
	}

	var group sync.WaitGroup

	failed := make([]error, len(wanted))
	slots := make(chan struct{}, untrackedPatches)
	flags := slices.Clone(patchFlags)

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

			out, err := ask(ctx, r.root, r.env, nil, slices.Concat(flags, []string{"--no-index", "--", "/dev/null", file.Path})...)

			// With --no-index, 1 says the files differ.
			if exit, ok := errors.AsType[*gitFailed](err); ok && exit.code == 1 {
				err = nil
			}

			wanted[i].setPatch(string(out))
			failed[i] = err
		})
	}

	group.Wait()

	return errors.Join(failed...)
}

// splitPatches cuts what git diff printed into the patch of each file, at
// each line that begins one. No line of a patch's body begins with "diff ".
// A file that changed its type is printed as a deletion and an addition
// under the same first line, and those two stay one patch.
func splitPatches(out string) []string {
	var texts []string

	for out != "" {
		end := len(out)

		if at := strings.Index(out, "\ndiff "); at >= 0 {
			end = at + 1
		}

		header, _, _ := strings.Cut(out, "\n")

		if last := len(texts) - 1; last >= 0 && strings.HasPrefix(texts[last], header+"\n") {
			texts[last] += out[:end]
		} else {
			texts = append(texts, out[:end])
		}

		out = out[end:]
	}

	return texts
}

func (c *Changed) setPatch(text string) {
	if len(text) > patchLimit {
		c.Limit = patchLimit

		return
	}

	c.Patch = strings.ToValidUTF8(text, string(utf8.RuneError))
}

// read reads one side of a file: a revision's or the index's through git,
// the work tree's from the disk. It is nil when that side has no such file.
func (r *repository) read(ctx context.Context, s state, path string) (*Side, error) {
	var (
		data []byte
		err  error
	)

	if s.place == worktree {
		data, err = readWorktree(r.root, path)
	} else {
		// The index is the empty revision before the colon.
		data, err = ask(ctx, r.root, r.env, nil, "cat-file", "blob", s.rev+":"+path)
	}

	if _, ok := errors.AsType[*gitFailed](err); ok || errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}

	if err != nil {
		return nil, err
	}

	if binary(data) {
		return &Side{Binary: true}, nil
	}

	return &Side{Text: strings.ToValidUTF8(string(data[:min(len(data), patchLimit)]), string(utf8.RuneError)), Truncated: len(data) > patchLimit}, nil
}

// readWorktree reads a file in the work tree as git sees it: a symbolic link
// is its target. Anything but a file or a link isn't there.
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
	case info.Mode().IsRegular():
		return root.ReadFile(path)
	}

	return nil, fs.ErrNotExist
}

// binary says whether git would call content binary: a NUL byte near its
// start.
func binary(data []byte) bool {
	return bytes.IndexByte(data[:min(len(data), binaryWithin)], 0) >= 0
}

func (w *Workspace) refs(ctx context.Context, _ api.Owner, p folderParams) (refsResult, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return refsResult{}, err
	}

	held, _, err := repo.current(ctx)
	if err != nil {
		return refsResult{}, err
	}

	out, err := ask(ctx, repo.root, repo.env, nil, "for-each-ref", "--format=%(refname:lstrip=2)%00%(objectname)%00%(upstream:short)", "refs/heads")
	if err != nil {
		return refsResult{}, err
	}

	result := refsResult{Head: held.repository.Head, Branch: held.repository.Branch}

	for line := range strings.Lines(string(out)) {
		fields := strings.SplitN(strings.TrimSuffix(line, "\n"), "\x00", 3)
		result.Branches = append(result.Branches, Branch{Name: fields[0], Commit: fields[1], Upstream: fields[2]})
	}

	result.Remotes, err = repo.remotes(ctx)

	return result, err
}

func (r *repository) remotes(ctx context.Context) ([]string, error) {
	out, err := ask(ctx, r.root, r.env, nil, "remote")

	return strings.Fields(string(out)), err
}

func (w *Workspace) log(ctx context.Context, _ api.Owner, p logParams) (logResult, error) {
	if strings.HasPrefix(p.Rev, "-") {
		return logResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q names no revision", p.Rev)}
	}

	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return logResult{}, err
	}

	limit := int(cmp.Or(p.Limit, logDefault))

	// One more than asked for says whether there are older ones.
	out, err := ask(ctx, repo.root, repo.env, nil, "log", "-z", commitFormat, "--skip="+strconv.Itoa(int(p.Skip)), "--max-count="+strconv.Itoa(limit+1), cmp.Or(p.Rev, "HEAD"), "--")

	// A branch with no commit yet has no history, which is not an error.
	if _, ok := errors.AsType[*gitFailed](err); ok && p.Rev == "" {
		return logResult{}, nil
	}

	if err != nil {
		return logResult{}, unresolved(err)
	}

	listed := describeCommits(out)

	return logResult{Commits: listed[:min(len(listed), limit)], More: len(listed) > limit}, nil
}

func (w *Workspace) blame(ctx context.Context, _ api.Owner, p pathParams) (blameResult, error) {
	repo, err := w.repository(ctx, p.Folder)
	if err != nil {
		return blameResult{}, err
	}

	out, err := ask(ctx, repo.root, repo.env, nil, "blame", "--porcelain", "--", p.Path)
	if _, ok := errors.AsType[*gitFailed](err); ok {
		return blameResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s has no file %q to blame", repo.root, p.Path)}
	}

	if err != nil {
		return blameResult{}, err
	}

	var (
		result blameResult
		named  []string
	)

	// The first line of each group of lines from one commit is the commit,
	// the line's number in it and in the file, and how many lines follow.
	for line := range strings.Lines(string(out)) {
		fields := strings.Fields(line)
		if strings.HasPrefix(line, "\t") || len(fields) != 4 || len(fields[0]) < 40 || strings.Trim(fields[0], "0123456789abcdef") != "" {
			continue
		}

		start, _ := strconv.Atoi(fields[2])
		count, _ := strconv.Atoi(fields[3])
		commit := fields[0]

		switch {
		case strings.Trim(commit, "0") == "":
			commit = ""
		case !slices.Contains(named, commit):
			named = append(named, commit)
		}

		if last := len(result.Ranges) - 1; last >= 0 && result.Ranges[last].Commit == commit && result.Ranges[last].Start+result.Ranges[last].Count == start {
			result.Ranges[last].Count += count

			continue
		}

		result.Ranges = append(result.Ranges, Range{Start: start, Count: count, Commit: commit})
	}

	if len(named) == 0 {
		return result, nil
	}

	out, err = ask(ctx, repo.root, repo.env, nil, append([]string{"log", "--no-walk=unsorted", "-z", commitFormat}, named...)...)
	result.Commits = describeCommits(out)

	return result, err
}

// describeCommits reads what git log -z printed in commitFormat.
func describeCommits(out []byte) []Commit {
	if len(out) == 0 {
		return nil
	}

	fields := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	commits := make([]Commit, 0, len(fields)/6)

	for ; len(fields) >= 6; fields = fields[6:] {
		committed, _ := strconv.ParseInt(fields[4], 10, 64)
		commits = append(commits, Commit{ID: fields[0], Parents: strings.Fields(fields[1]), Author: fields[2], Email: fields[3], Time: committed, Subject: fields[5]})
	}

	return commits
}
