package desks

// Watchers counts the desks.watch calls following what the poller reads.
func (d *Desks) Watchers() int { return d.watching.Watchers() }
