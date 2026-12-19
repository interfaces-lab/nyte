package ports

// Watchers counts the ports.watch calls following what the poller reads.
func (p *Ports) Watchers() int { return p.watching.Watchers() }
