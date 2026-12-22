package ports

func (p *Ports) Watchers() int { return p.watching.Watchers() }
