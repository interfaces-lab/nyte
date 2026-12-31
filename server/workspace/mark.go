package workspace

// A Mark is how far the writes in a folder had come, as its watch had seen
// them.
type Mark struct {
	tree   *tree
	writes uint64
}

// Marked answers with how far the writes in a folder had come, as far as its
// watch has seen them. It starts the watch when there is none.
func (w *Workspace) Marked(folder string) (Mark, error) {
	t, release, err := w.tree(folder)
	if err != nil {
		return Mark{}, err
	}
	defer release()
	return Mark{tree: t, writes: t.writes.Load()}, nil
}

// WrittenSince says whether anything was written since mark: in its folder
// on disk, outside .git and what git ignores, or to the text of a document.
// It waits until the watch has seen what was written so far, and says so of
// a watch that has ended.
func (w *Workspace) WrittenSince(mark Mark) bool {
	mark.tree.stream.Flush()
	w.mu.Lock()
	defer w.mu.Unlock()
	return mark.tree.closed || mark.tree.writes.Load() != mark.writes
}
