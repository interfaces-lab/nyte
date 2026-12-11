package workspace

import (
	"context"
	"maps"
	"os"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

type status struct {
	repository Repository
	files      []File
}

// stamp tells one state of a changed file from another. The change time is
// in it because a write sets it and nothing can set it back, so an edit that
// keeps the size and the modification time still changes the stamp.
type stamp struct {
	objects                 string
	size, modified, changed int64
}

var (
	indexStates      = [256]string{'M': "modified", 'T': "type_changed", 'A': "added", 'D': "deleted", 'R': "renamed", 'C': "renamed"}
	worktreeStates   = [256]string{'M': "modified", 'T': "type_changed", 'A': "added", 'D': "deleted"}
	conflicts        = map[string]string{"UU": "both_modified", "AA": "both_added", "DD": "both_deleted", "AU": "added_by_us", "UA": "added_by_them", "DU": "deleted_by_us", "UD": "deleted_by_them"}
	operationMarkers = []struct{ file, op string }{{"MERGE_HEAD", "merge"}, {"rebase-merge", "rebase"}, {"rebase-apply", "rebase"}, {"CHERRY_PICK_HEAD", "cherry-pick"}, {"REVERT_HEAD", "revert"}, {"BISECT_LOG", "bisect"}}
)

func (s *status) file(path string) (File, bool) {
	if at, ok := slices.BinarySearchFunc(s.files, path, func(f File, p string) int { return strings.Compare(f.Path, p) }); ok {
		return s.files[at], true
	}
	return File{}, false
}

func (s *status) equal(other *status) bool {
	a, b := s.repository, other.repository
	if (a.Upstream == nil) != (b.Upstream == nil) || a.Upstream != nil && *a.Upstream != *b.Upstream {
		return false
	}
	a.Upstream, b.Upstream = nil, nil
	return a == b && slices.Equal(s.files, other.files)
}

func (r *repository) readAll(ctx context.Context) (*status, error) {
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return nil, err
	}
	read := &status{repository: Repository{Root: r.root}}
	for _, m := range operationMarkers {
		if _, statErr := os.Lstat(joinRoot(r.gitDir, m.file)); statErr == nil {
			read.repository.Operation = m.op
			break
		}
	}
	read.files = r.parseStatus(string(out), &read.repository)
	return read, nil
}

func (r *repository) readPaths(ctx context.Context, held *status, paths map[string]struct{}) (*status, error) {
	out, err := r.git(ctx, append([]string{"status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--"}, slices.Collect(maps.Keys(paths))...)...)
	if err != nil {
		return nil, err
	}
	parsed := r.parseStatus(string(out), &Repository{})
	read := make(map[string]File, len(parsed))
	for _, file := range parsed {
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
		file.Worktree, file.stamp.size, file.stamp.modified, file.stamp.changed = now.Worktree, now.stamp.size, now.stamp.modified, now.stamp.changed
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

func under(p string, paths map[string]struct{}) bool {
	for {
		if _, ok := paths[p]; ok {
			return true
		}
		at := strings.LastIndexByte(p, '/')
		if at < 0 {
			return false
		}
		p = p[:at]
	}
}

func skipSpaces(s string, n int) int {
	i := 0
	for range n {
		sp := strings.IndexByte(s[i:], ' ')
		if sp < 0 {
			return -1
		}
		i += sp + 1
	}
	return i
}

func (r *repository) parseStatus(out string, described *Repository) []File {
	files := make([]File, 0, strings.Count(out, "\x00"))
	for len(out) > 0 {
		var record string
		record, out, _ = strings.Cut(out, "\x00")
		if len(record) < 2 || record[1] != ' ' {
			continue
		}
		kind, rest := record[0], record[2:]
		var file File
		switch kind {
		case '#':
			switch name, value, _ := strings.Cut(rest, " "); name {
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
			continue
		case '1', '2':
			hStart := skipSpaces(rest, 5)
			hLen := skipSpaces(rest[hStart:], 2) - 1
			pStart := hStart + hLen + 1
			if kind == '2' {
				pStart += strings.IndexByte(rest[pStart:], ' ') + 1
				file.From, out, _ = strings.Cut(out, "\x00")
			}
			file.Path, file.Index, file.Worktree, file.stamp.objects = rest[pStart:], indexStates[rest[0]], worktreeStates[rest[1]], rest[hStart:hStart+hLen]
		case 'u':
			hStart := skipSpaces(rest, 6)
			hLen := skipSpaces(rest[hStart:], 3) - 1
			file = File{Path: rest[hStart+hLen+1:], Conflict: conflicts[rest[:2]], stamp: stamp{objects: rest[hStart : hStart+hLen]}}
		case '?':
			file = File{Path: rest, Worktree: "untracked"}
		default:
			continue
		}
		if (file.Worktree != "" && file.Worktree != "deleted") || file.Conflict != "" {
			var info unix.Stat_t
			if unix.Lstat(joinRoot(r.root, file.Path), &info) == nil {
				file.stamp.size, file.stamp.modified, file.stamp.changed = info.Size, info.Mtim.Nano(), info.Ctim.Nano()
			}
		}
		files = append(files, file)
	}
	slices.SortStableFunc(files, func(a, b File) int { return strings.Compare(a.Path, b.Path) })
	merged := files[:0]
	for i := range files {
		file := files[i]
		if last := len(merged) - 1; last >= 0 && merged[last].Path == file.Path {
			merged[last].Worktree, merged[last].stamp.size, merged[last].stamp.modified, merged[last].stamp.changed = file.Worktree, file.stamp.size, file.stamp.modified, file.stamp.changed
			merged[last].Status = merged[last].fold()
			continue
		}
		file.Status = file.fold()
		merged = append(merged, file)
	}
	return merged
}

func (f *File) fold() string {
	switch {
	case f.Conflict != "":
		return "conflicted"
	case f.Worktree == "deleted" || (f.Index == "deleted" && f.Worktree != "untracked"):
		return "deleted"
	case f.Index == "added" || f.Worktree == "added":
		return "added"
	case f.Index == "renamed":
		return "renamed"
	case f.Index == "deleted" && f.Worktree == "untracked":
		return "modified"
	case f.Worktree == "untracked":
		return "untracked"
	}
	return "modified"
}
