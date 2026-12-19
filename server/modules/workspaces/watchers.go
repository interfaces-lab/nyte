package workspaces

// Watchers returns how many workspaces.watch calls are open now.
func (w *Workspaces) Watchers() int { return w.watching.Watchers() }
