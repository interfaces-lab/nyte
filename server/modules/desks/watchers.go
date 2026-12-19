package desks

// Watchers reports how many desks.watch calls are open.
func (d *Desks) Watchers() int { return d.watching.Watchers() }
