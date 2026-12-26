package workspace

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// A stray is a file that git ignores or doesn't track, at a path git knows from
// its index, a commit or a rename: a private local.env where there was a
// template. Nyte never writes over a stray, stages it for that path or records
// it. Whatever writes files or an index asks here:
//
//   - takeIn puts files into an index, the owner's or a snapshot's.
//   - strayAt says whether one is where a file would be written, and strays
//     asks that for a list of paths.
//   - sparing has git itself refuse where it chooses the files.

// takeIn puts what changed under asked into an index, without looking into
// submodules, as git add does. It takes a file only for a change git lists in
// the work tree. What is staged and has none, such as a deletion, is in the
// index already, and a file at its path is a stray. It says whether there was
// anything under each path.
func (r *repository) takeIn(ctx context.Context, env []string, files []File, asked []string) ([]bool, error) {
	var add, gone strings.Builder
	found := make([]bool, len(asked))
	for i, path := range asked {
		path = filepath.Clean(path)
		within := map[string]struct{}{path: {}}
		covers := func(file string) bool { return path == "." || under(strings.TrimSuffix(file, "/"), within) }
		for _, file := range files {
			if covers(file.Path) {
				found[i] = true
				if file.Worktree != "" || file.Conflict != "" {
					add.WriteString(strings.TrimSuffix(file.Path, "/") + "\x00")
				}
			}
			if file.movedByHand() && covers(file.From) {
				found[i] = true
				gone.WriteString(file.From + "\x00")
			}
		}
	}
	for _, step := range []struct {
		paths string
		flags []string
	}{
		{gone.String(), []string{"--force-remove"}},
		{add.String(), []string{"--add", "--remove", "--replace"}},
	} {
		if step.paths == "" {
			continue
		}
		if _, err := r.ask(ctx, env, []byte(step.paths), slices.Concat([]string{"update-index"}, step.flags, []string{"-z", "--stdin"})...); err != nil {
			return nil, err
		}
	}
	return found, nil
}

// strays are those of paths that a file can't be written to without writing
// over a stray. committed has the object of each path in the last commit: a
// file with that content loses nothing.
func (r *repository) strays(ctx context.Context, st *status, paths []string, committed map[string]string) ([]string, error) {
	asked := slices.Clone(paths)
	for _, path := range paths {
		if above := r.fileAbove(path); above != "" {
			asked = append(asked, above)
		}
	}
	out, err := r.git(ctx, append([]string{"ls-files", "-z", "--"}, asked...)...)
	if err != nil {
		return nil, err
	}
	has := map[string]bool{}
	for path := range strings.SplitSeq(string(out), "\x00") {
		has[path] = true
	}
	stays := func(at string) bool {
		return !has[at] && !slices.ContainsFunc(st.files, func(f File) bool {
			// The file was only moved to its name in another case.
			return f.From == at && strings.EqualFold(f.Path, at) && sameFile(joinRoot(r.root, f.Path), joinRoot(r.root, at))
		})
	}
	var found []string
	for _, path := range paths {
		if !r.strayAt(path, stays) {
			continue
		}
		if info, err := os.Lstat(joinRoot(r.root, path)); err == nil && info.Mode().IsRegular() && committed[path] != "" {
			id, err := r.git(ctx, "hash-object", "--", path)
			if err != nil {
				return nil, err
			}
			if strings.TrimSpace(string(id)) == committed[path] {
				continue
			}
		}
		found = append(found, path)
	}
	return found, nil
}

// strayAt is whether something that stays is at a path, in a folder there, or
// where one of the path's folders would be.
func (r *repository) strayAt(path string, stays func(string) bool) bool {
	if above := r.fileAbove(path); above != "" {
		return stays(above)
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

// fileAbove is the file that is where one of a path's folders would be, if any.
func (r *repository) fileAbove(path string) string {
	for at := range path {
		if path[at] == '/' {
			if info, err := os.Lstat(joinRoot(r.root, path[:at])); err != nil {
				return ""
			} else if !info.IsDir() {
				return path[:at]
			}
		}
	}
	return ""
}

func sameFile(a, b string) bool {
	one, err := os.Lstat(a)
	if err != nil {
		return false
	}
	other, err := os.Lstat(b)
	return err == nil && os.SameFile(one, other)
}

// sparing has git switch refuse to write over an ignored file, which it
// otherwise does without a word.
func sparing(args []string) []string {
	if commandOf(args) != "switch" {
		return args
	}
	return slices.Insert(slices.Clone(args), commandAt(args)+1, "--no-overwrite-ignore")
}
