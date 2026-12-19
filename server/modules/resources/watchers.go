package resources

// Watchers returns how many catalog.watch calls are open now, across every
// folder.
func (r *Resources) Watchers() int { return r.catalogs.Watchers() }
