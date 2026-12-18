package terminals

// Held counts the terminals the server holds, each with its output and its
// screen: the running ones and the exited ones until they are removed.
func (t *Terminals) Held() int {
	t.mu.Lock()
	defer t.mu.Unlock()

	return len(t.terminals)
}
