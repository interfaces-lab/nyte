package workspace

import (
	"slices"
	"time"
)

func NewIdle(dir string, review Reviewer, idle time.Duration) *Workspace {
	w := New(dir, review)
	w.idle = idle
	return w
}

func (w *Workspace) RestFor(rest time.Duration) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, repo := range w.repos {
		repo.mu.Lock()
		repo.rested = time.Now().Add(rest)
		repo.mu.Unlock()
	}
}

func (w *Workspace) RetainedRoots() (repos, trees []string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for root := range w.repos {
		repos = append(repos, root)
	}
	for root := range w.trees {
		trees = append(trees, root)
	}
	slices.Sort(repos)
	slices.Sort(trees)
	return repos, trees
}
