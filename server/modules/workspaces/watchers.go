package workspaces

func (w *Workspaces) Watchers() int { return w.watching.Watchers() }
