package workspace

import (
	"slices"
	"time"
)

func NewIdle(opts Options, idle time.Duration) *Workspace {
	w := New(opts)
	w.idle = idle
	return w
}

func (w *Workspace) Followed() (repos, trees []string) {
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
