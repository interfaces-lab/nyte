package terminals

type Held struct {
	Terminals int
	Screens   int64
	Logs      int64
}

func (t *Terminals) Held() Held {
	t.mu.Lock()
	open := make([]*terminal, 0, len(t.terminals))
	for _, term := range t.terminals {
		open = append(open, term)
	}
	t.mu.Unlock()

	held := Held{Terminals: len(open)}

	for _, term := range open {
		term.mu.Lock()
		held.Screens += term.screenBytes()
		held.Logs += int64(term.logBytes())
		term.mu.Unlock()
	}

	return held
}
