package workspace

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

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
