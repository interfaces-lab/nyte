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
	logDefault = 50

	patchLimit = 4 << 20

	binaryWithin = 8000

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

type pathParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
}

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

type place uint8

const (
	revision place = iota
	worktree
	index
)

type state struct {
	place place
	rev   string
}

type comparison struct {
	old, new         state
	ignoreWhitespace bool
}

const commitFormat = "--format=%H%x00%P%x00%an%x00%ae%x00%ct%x00%s"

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

		if i++; path == "" && i+1 < len(tokens) {
			path = tokens[i+1]
			i += 2
		}

		counts[path] = [2]string{added, removed}
	}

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

func changeID(c comparison, record string, held *status, path string) string {
	sum := sha256.New()

	fmt.Fprintf(sum, "%s\x00%t", record, c.ignoreWhitespace)

	if at, ok := slices.BinarySearchFunc(held.files, path, func(file File, path string) int { return strings.Compare(file.Path, path) }); ok {
		fmt.Fprintf(sum, "\x00%v", held.files[at].stamp)
	}

	return hex.EncodeToString(sum.Sum(nil)[:8])
}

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

			if exit, ok := errors.AsType[*gitError](err); ok && exit.code == 1 {
				err = nil
			}

			wanted[i].setPatch(string(out))
			failed[i] = err
		})
	}

	group.Wait()

	return errors.Join(failed...)
}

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

func (r *repository) read(ctx context.Context, s state, path string) (*Side, error) {
	var (
		data []byte
		err  error
	)

	if s.place == worktree {
		data, err = readWorktree(r.root, path)
	} else {
		data, err = ask(ctx, r.root, r.env, nil, "cat-file", "blob", s.rev+":"+path)
	}

	if _, ok := errors.AsType[*gitError](err); ok || errors.Is(err, fs.ErrNotExist) {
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

	out, err := ask(ctx, repo.root, repo.env, nil, "log", "-z", commitFormat, "--skip="+strconv.Itoa(int(p.Skip)), "--max-count="+strconv.Itoa(limit+1), cmp.Or(p.Rev, "HEAD"), "--")

	if _, ok := errors.AsType[*gitError](err); ok && p.Rev == "" {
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
	if _, ok := errors.AsType[*gitError](err); ok {
		return blameResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s has no file %q to blame", repo.root, p.Path)}
	}

	if err != nil {
		return blameResult{}, err
	}

	var (
		result blameResult
		named  []string
	)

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
