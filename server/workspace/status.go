package workspace

import (
	"context"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// status is a repository's status as the user's git reported it: the
// repository as a watch event describes it, and the files that differ
// somewhere, sorted by path.
type status struct {
	repository Repository
	files      []File
}

// stamp is what a file's entry in a status was read from, so two entries are
// equal only when nothing about the file changed: the objects git named for
// HEAD and the index, and for a file with a work tree state the size and
// time of its last change.
type stamp struct {
	objects        string
	size, modified int64
}

// readAll reads the whole status.
func (r *repository) readAll(ctx context.Context) (*status, error) {
	out, err := ask(ctx, r.root, r.env, nil, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return nil, err
	}

	read := &status{repository: Repository{Root: r.root, Operation: r.operation()}}
	read.files = r.parseStatus(string(out), &read.repository)

	return read, nil
}

// readPaths reads the status of some paths and merges it into held. A
// change in the work tree changes only the work tree side of a file: an
// entry at or under a path takes its work tree state from what git printed
// and keeps its index state, where it came from and its conflict. It returns
// nil when git printed what that can't explain, an index state on a file
// held has none for, and then the whole status has to be read.
func (r *repository) readPaths(ctx context.Context, held *status, paths map[string]struct{}) (*status, error) {
	args := append([]string{"status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--"}, slices.Collect(maps.Keys(paths))...)

	out, err := ask(ctx, r.root, r.env, nil, args...)
	if err != nil {
		return nil, err
	}

	read := map[string]File{}

	for _, file := range r.parseStatus(string(out), &Repository{}) {
		read[file.Path] = file
	}

	merged := make([]File, 0, len(held.files)+len(read))

	for _, file := range held.files {
		if !under(file.Path, paths) {
			merged = append(merged, file)

			continue
		}

		now, listed := read[file.Path]
		delete(read, file.Path)

		if listed && (now.Index != "" || now.Conflict != "") && file.Index == "" && file.Conflict == "" {
			return nil, nil
		}

		file.Worktree, file.stamp.size, file.stamp.modified = now.Worktree, now.stamp.size, now.stamp.modified
		file.Status = file.fold()

		if file.Worktree != "" || file.Index != "" || file.Conflict != "" {
			merged = append(merged, file)
		}
	}

	for _, file := range read {
		if file.Index != "" || file.Conflict != "" {
			return nil, nil
		}

		merged = append(merged, file)
	}

	slices.SortFunc(merged, func(a, b File) int { return strings.Compare(a.Path, b.Path) })

	return &status{repository: held.repository, files: merged}, nil
}

// under reports whether path is one of paths or under one of them.
func under(path string, paths map[string]struct{}) bool {
	for {
		if _, ok := paths[path]; ok {
			return true
		}

		at := strings.LastIndexByte(path, '/')
		if at < 0 {
			return false
		}

		path = path[:at]
	}
}

// parseStatus reads what git status --porcelain=v2 -z printed: the branch
// headers into described, and the files sorted by path, each stamped.
func (r *repository) parseStatus(out string, described *Repository) []File {
	var files []File

	records := strings.Split(out, "\x00")

	for i := 0; i < len(records); i++ {
		kind, rest, _ := strings.Cut(records[i], " ")

		var (
			file   File
			fields []string
		)

		switch kind {
		case "#":
			readBranch(rest, described)

			continue
		case "1":
			fields = strings.SplitN(rest, " ", 8)
			file = File{Path: fields[7], Index: indexStates[rest[0]], Worktree: worktreeStates[rest[1]], stamp: stamp{objects: fields[5] + fields[6]}}
		case "2":
			fields = strings.SplitN(rest, " ", 9)
			file = File{Path: fields[8], Index: indexStates[rest[0]], Worktree: worktreeStates[rest[1]], From: records[i+1], stamp: stamp{objects: fields[5] + fields[6]}}
			i++
		case "u":
			fields = strings.SplitN(rest, " ", 10)
			file = File{Path: fields[9], Conflict: conflicts[rest[:2]], stamp: stamp{objects: fields[6] + fields[7] + fields[8]}}
		case "?":
			file = File{Path: rest, Worktree: "untracked"}
		default:
			continue
		}

		if file.Worktree != "" || file.Conflict != "" {
			if info, err := os.Lstat(filepath.Join(r.root, file.Path)); err == nil {
				file.stamp.size, file.stamp.modified = info.Size(), info.ModTime().UnixNano()
			}
		}

		files = append(files, file)
	}

	// git lists a path that is deleted from the index and back in the folder
	// twice, tracked first. It is one file, deleted and untracked.
	slices.SortStableFunc(files, func(a, b File) int { return strings.Compare(a.Path, b.Path) })

	merged := files[:0]

	for _, file := range files {
		if last := len(merged) - 1; last >= 0 && merged[last].Path == file.Path {
			merged[last].Worktree, merged[last].stamp.size, merged[last].stamp.modified = file.Worktree, file.stamp.size, file.stamp.modified

			continue
		}

		merged = append(merged, file)
	}

	for i := range merged {
		merged[i].Status = merged[i].fold()
	}

	return merged
}

// fold says in one word how a file differs from HEAD, for a client that
// shows one mark per file. What is in the folder wins over what is staged: a
// file staged as new and then removed reads deleted, and one deleted from
// the index and still in the folder reads modified.
func (f *File) fold() string {
	switch {
	case f.Conflict != "":
		return "conflicted"
	case f.Worktree == "deleted":
		return "deleted"
	case f.Index == "added" || f.Worktree == "added":
		return "added"
	case f.Index == "renamed":
		return "renamed"
	case f.Index == "deleted" && f.Worktree == "untracked":
		return "modified"
	case f.Index == "deleted":
		return "deleted"
	case f.Worktree == "untracked":
		return "untracked"
	}

	return "modified"
}

// readBranch reads one of the branch headers of a status.
func readBranch(header string, described *Repository) {
	name, value, _ := strings.Cut(header, " ")

	switch name {
	case "branch.oid":
		if value != "(initial)" {
			described.Head = value
		}
	case "branch.head":
		if value != "(detached)" {
			described.Branch = value
		}
	case "branch.upstream":
		described.Upstream = &Upstream{Name: value}
	case "branch.ab":
		ahead, behind, _ := strings.Cut(value, " ")
		described.Upstream.Ahead, _ = strconv.Atoi(strings.TrimPrefix(ahead, "+"))
		described.Upstream.Behind, _ = strconv.Atoi(strings.TrimPrefix(behind, "-"))
	}
}

// The states git status prints as X and Y, and the conflicts as XY.
var (
	indexStates    = map[byte]string{'M': "modified", 'T': "type_changed", 'A': "added", 'D': "deleted", 'R': "renamed", 'C': "renamed"}
	worktreeStates = map[byte]string{'M': "modified", 'T': "type_changed", 'A': "added", 'D': "deleted"}
	conflicts      = map[string]string{
		"UU": "both_modified", "AA": "both_added", "DD": "both_deleted",
		"AU": "added_by_us", "UA": "added_by_them", "DU": "deleted_by_us", "UD": "deleted_by_them",
	}
)

// operation is what the git directory says is in progress.
func (r *repository) operation() string {
	for _, marker := range []struct{ file, operation string }{
		{"MERGE_HEAD", "merge"},
		{"rebase-merge", "rebase"},
		{"rebase-apply", "rebase"},
		{"CHERRY_PICK_HEAD", "cherry-pick"},
		{"REVERT_HEAD", "revert"},
		{"BISECT_LOG", "bisect"},
	} {
		if _, err := os.Lstat(filepath.Join(r.gitDir, marker.file)); err == nil {
			return marker.operation
		}
	}

	return ""
}

func (s *status) equal(other *status) bool {
	a, b := s.repository, other.repository

	if (a.Upstream == nil) != (b.Upstream == nil) || a.Upstream != nil && *a.Upstream != *b.Upstream {
		return false
	}

	a.Upstream, b.Upstream = nil, nil

	return a == b && slices.Equal(s.files, other.files)
}
