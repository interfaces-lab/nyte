package chats

// Working reports how many runs an engine is working on now, along with a
// channel that closes when that set changes.
func (c *Chats) Working() (int, <-chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()

	return len(c.working), c.workingChanged
}

// wakeWorking signals watchers of Working; the caller holds c.mu.
func (c *Chats) wakeWorking() {
	if c.workingChanged == nil {
		return
	}
	close(c.workingChanged)
	c.workingChanged = make(chan struct{})
}
