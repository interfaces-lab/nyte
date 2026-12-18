package resources

// Watchers counts the catalog.watch calls following what the poller reads.
func (r *Resources) Watchers() int { return r.catalogs.Watchers() }
