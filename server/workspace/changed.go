package workspace

import (
	"context"
	"path/filepath"
	"strings"
)

// Changed lists the files that differ between two snapshots of a folder's
// repository, as Snapshot takes them: each file under folder that one has and
// the other doesn't, or that they hold different content of, as an absolute
// path, in path order.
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
