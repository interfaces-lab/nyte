package workspace

// Subscribers counts what the workspace follows for its watches, by kind: a
// user of a folder's files, of a repository, or of a document. A watch that
// ended takes its use away at once, though the workspace goes on following
// what it watched for a while in case another comes.
func (w *Workspace) Subscribers() map[string]int {
	w.mu.Lock()
	defer w.mu.Unlock()

	followed := map[string]int{"folders": 0, "repositories": 0, "documents": 0}
	for _, t := range w.trees {
		followed["folders"] += t.users
	}
	for _, repo := range w.repos {
		followed["repositories"] += repo.users
	}
	for _, doc := range w.documents {
		followed["documents"] += doc.followers
	}
	return followed
}
