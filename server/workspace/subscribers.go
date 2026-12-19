package workspace

// Subscribers counts the open uses of what the workspace follows, by kind:
// "folders" for watched folders, "repositories" for followed repositories,
// and "documents" for open documents. A use ends as soon as its watch ends,
// even though the workspace goes on following what it watched for a while in
// case another watch comes.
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
