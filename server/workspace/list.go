package workspace

import (
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type listParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Paths  []string `json:"paths,omitzero"`
}

type Entries struct {
	api.Object
	Files   []string `json:"files,omitzero"`
	Ignored []string `json:"ignored,omitzero"`
}

func (w *Workspace) list(ctx context.Context, _ api.Owner, p listParams) (Entries, error) {
	folder := string(p.Folder)
	root, err := os.OpenRoot(folder)
	if err != nil {
		return Entries{}, refusal(err, folder)
	}
	defer root.Close()

	entries := map[string]fs.FileMode{}
	for _, dir := range append([]string{"."}, p.Paths...) {
		dir = strings.TrimSuffix(dir, "/")
		read, err := fs.ReadDir(root.FS(), dir)
		if err != nil && dir == "." {
			return Entries{}, refusal(err, folder)
		}
		for _, entry := range read {
			if entry.Name() != ".git" {
				entries[strings.TrimPrefix(dir+"/"+entry.Name(), "./")] = entry.Type()
			}
		}
	}

	names := slices.Sorted(maps.Keys(entries))
	ignored, err := ignoredAmong(ctx, folder, names)
	if err != nil {
		return Entries{}, err
	}
	maps.Copy(ignored, systemDirs(folder))
	var found listing
	for _, name := range names {
		found.list(name, entries[name], ignored)
	}
	slices.Sort(found.files)
	slices.Sort(found.ignored)
	return Entries{Files: found.files, Ignored: found.ignored}, nil
}

// ignoredAmong asks git which of the names under root it ignores. Each is
// written with ./ before it, so that git reads one that begins with a colon
// as a path and not as pathspec magic: git check-ignore takes no
// GIT_LITERAL_PATHSPECS, which would say so of them all, and fails with it.
func ignoredAmong(ctx context.Context, root string, names []string) (map[string]bool, error) {
	out, err := ask(ctx, root, nil, []byte("./"+strings.Join(names, "\x00./")), "check-ignore", "-z", "--stdin")
	if _, ok := errors.AsType[*gitError](err); err != nil && !ok {
		return nil, err
	}
	ignored := map[string]bool{}
	for name := range strings.SplitSeq(string(out), "\x00") {
		name = strings.TrimPrefix(name, "./")
		ignored[name], ignored[name+"/"] = true, true
	}
	delete(ignored, "")
	delete(ignored, "/")
	return ignored, nil
}

// Ignores says whether git ignores a path under a folder, by a rule for it or
// as part of a folder git ignores. Nothing is ignored outside a repository.
func Ignores(ctx context.Context, folder, path string) (bool, error) {
	out, err := ask(ctx, folder, nil, []byte(path), "check-ignore", "-z", "--stdin")
	// git exits with 1 when it ignores none of what it was given.
	if _, ok := errors.AsType[*gitError](err); err != nil && !ok {
		return false, err
	}
	return strings.TrimSuffix(string(out), "\x00") == path, nil
}
