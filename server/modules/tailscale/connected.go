package tailscale

// Connected returns how many paired devices have a control connection open
// now, and a channel that closes when the paired devices, the pairing window
// or the connections change.
func (t *Node) Connected() (int, <-chan struct{}) {
	t.pairs.mu.Lock()
	defer t.pairs.mu.Unlock()

	return len(t.pairs.live), t.pairs.woken
}
