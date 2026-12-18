package workspaces

// Watchers counts the workspaces.watch calls following what the poller reads.
func (w *Workspaces) Watchers() int { return w.watching.Watchers() }
