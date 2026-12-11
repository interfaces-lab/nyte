package store

import "runtime"

func (s *Store) WaitQueued(n int) {
	for {
		s.writeMu.Lock()
		queued := len(s.writeQueue)
		s.writeMu.Unlock()
		if queued >= n {
			return
		}
		runtime.Gosched()
	}
}
