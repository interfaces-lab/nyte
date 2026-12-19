package tailscale

// Connected reports how many paired devices have a control connection open now,
// along with a channel that closes when pairing or connection state changes.
func (t *Node) Connected() (int, <-chan struct{}) {
	t.pairs.mu.Lock()
	defer t.pairs.mu.Unlock()

	return len(t.pairs.live), t.pairs.woken
}
