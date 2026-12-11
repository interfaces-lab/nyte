package workspace

import (
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type Pruned struct {
	Objects int
	Indexes int
	Bytes   int64
}

func (w *Workspace) Prune(ctx context.Context, keep func(context.Context) ([]string, error), cutoff time.Time) (Pruned, error) {
	var pruned Pruned
	w.mu.Lock()
	repos := slices.Collect(maps.Values(w.repos))
	var roots []string
	for copied := range w.copies {
		roots = append(roots, copied.base)
	}
	w.mu.Unlock()
	for _, repo := range repos {
		repo.taking.Lock()
		roots = append(roots, repo.taken)
		repo.taking.Unlock()
	}
	kept, err := keep(ctx)
	if err != nil {
		return pruned, err
	}
	roots = append(roots, kept...)
	var failed []error
	indexes := filepath.Join(w.dir, "indexes")
	if listed, idxErr := os.ReadDir(indexes); idxErr != nil && !errors.Is(idxErr, fs.ErrNotExist) {
		failed = append(failed, idxErr)
	} else if idxErr == nil {
		w.mu.Lock()
		live := make(map[string]struct{}, len(w.repos))
		for _, repo := range w.repos {
			live[filepath.Base(repo.index)] = struct{}{}
		}
		for _, entry := range listed {
			info, infoErr := entry.Info()
			if _, used := live[entry.Name()]; !used && infoErr == nil && info.ModTime().Before(cutoff) && os.RemoveAll(filepath.Join(indexes, entry.Name())) == nil {
				pruned.Indexes++
				pruned.Bytes += info.Size()
			}
		}
		w.mu.Unlock()
	}
	collections, err := os.ReadDir(filepath.Join(w.dir, "objects"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return pruned, err
	}
	for _, collection := range collections {
		if collection.IsDir() {
			failed = append(failed, w.pruneObjects(ctx, filepath.Join(w.dir, "objects", collection.Name()), roots, cutoff, &pruned))
		}
	}
	return pruned, errors.Join(failed...)
}

func (w *Workspace) pruneObjects(ctx context.Context, dir string, roots []string, cutoff time.Time, pruned *Pruned) error {
	stale, size := map[string]string{}, 0
	fans, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, fan := range fans {
		if !fan.IsDir() || len(fan.Name()) != 2 {
			continue
		}
		files, readErr := os.ReadDir(filepath.Join(dir, fan.Name()))
		if readErr != nil {
			return readErr
		}
		for _, file := range files {
			info, infoErr := file.Info()
			if infoErr != nil || !info.ModTime().Before(cutoff) {
				continue
			}
			p := filepath.Join(dir, fan.Name(), file.Name())
			switch name := fan.Name() + file.Name(); {
			case strings.HasPrefix(file.Name(), "tmp_obj_"):
				_ = os.Remove(p)
			case len(name) == 40 || len(name) == 64:
				stale[name], size = p, len(name)
			}
		}
	}
	if len(stale) == 0 {
		return nil
	}
	scratch, err := os.MkdirTemp(w.dir, "prune-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(scratch)
	format := "sha1"
	if size == 64 {
		format = "sha256"
	}
	if _, err = ask(ctx, scratch, nil, nil, "init", "-q", "--bare", "--object-format="+format, scratch); err != nil {
		return err
	}
	var named []byte
	for _, root := range roots {
		if len(root) == size {
			named = append(append(named, root...), '\n')
		}
	}
	out, err := ask(ctx, scratch, []string{"GIT_DIR=" + scratch, "GIT_OBJECT_DIRECTORY=" + dir}, named, "rev-list", "--objects", "--missing=allow-any", "--ignore-missing", "--stdin")
	if err != nil {
		return err
	}
	reached := map[string]struct{}{}
	for line := range strings.Lines(string(out)) {
		name, _, _ := strings.Cut(strings.TrimSuffix(line, "\n"), " ")
		reached[name] = struct{}{}
	}
	w.pruning.Lock()
	defer w.pruning.Unlock()
	for name, p := range stale {
		if _, kept := reached[name]; kept {
			continue
		}
		if info, statErr := os.Lstat(p); statErr == nil && info.ModTime().Before(cutoff) && os.Remove(p) == nil {
			pruned.Objects++
			pruned.Bytes += info.Size()
		}
	}
	return nil
}
