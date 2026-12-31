package workspace

// A Mark is how far the writes in a folder had come, as its watch had seen them.
type Mark struct {
	tree   *tree
	writes uint64
}

// Marked answers with how far the writes in a folder had come, and starts the watch when there is none.
func (w *Workspace) Marked(folder string) (Mark, error) {
	t, release, err := w.tree(folder)
	if err != nil {
		return Mark{}, err
	}
	defer release()
	return Mark{tree: t, writes: t.writes.Load()}, nil
}

// WrittenSince says whether anything was written since mark, waiting until the watch has seen what was written so far.
func (w *Workspace) WrittenSince(mark Mark) bool {
	mark.tree.stream.Flush()
	w.mu.Lock()
	defer w.mu.Unlock()
	return mark.tree.closed || mark.tree.writes.Load() != mark.writes
}
