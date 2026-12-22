package tailscale

func (t *Node) Connected() (int, <-chan struct{}) {
	t.pairs.mu.Lock()
	defer t.pairs.mu.Unlock()

	return len(t.pairs.live), t.pairs.woken
}
