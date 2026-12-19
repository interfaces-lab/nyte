package ports

// Watchers returns how many ports.watch calls are open now.
func (p *Ports) Watchers() int { return p.watching.Watchers() }
