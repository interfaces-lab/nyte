package workspace

import (
	"context"
	"path/filepath"
	"strings"
)

// Changed lists, as absolute paths in path order, the files under folder that differ between two snapshots.
func (w *Workspace) Changed(ctx context.Context, folder, before, after string) ([]string, error) {
	return withRepo(ctx, w, folder, func(r *repository) ([]string, error) {
		out, err := r.git(ctx, "diff-tree", "-r", "-z", "--name-only", "--no-renames", "--end-of-options", before, after)
		if err != nil {
			return nil, err
		}
		under := "."
		if resolved, err := filepath.EvalSymlinks(folder); err == nil {
			under, _ = relPath(r.root, resolved)
		}
		var changed []string
		for path := range strings.SplitSeq(strings.TrimSuffix(string(out), "\x00"), "\x00") {
			switch inside, ok := strings.CutPrefix(path, under+"/"); {
			case path == "":
			case under == ".":
				changed = append(changed, filepath.Join(folder, filepath.FromSlash(path)))
			case ok:
				changed = append(changed, filepath.Join(folder, filepath.FromSlash(inside)))
			}
		}
		return changed, nil
	})
}
