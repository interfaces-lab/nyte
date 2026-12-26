// Package turn has callers that name the same thing take turns.
package turn

import (
	"context"
	"sync"
)

// Each holds one lock for each key. The zero value is ready to use.
type Each struct {
	mu   sync.Mutex
	held map[string]chan struct{}
}

// Take returns once nobody else has the key, or with ctx's error when ctx ends
// first. Call done to let the next one have it.
func (e *Each) Take(ctx context.Context, key string) (done func(), err error) {
	for {
		e.mu.Lock()
		busy, taken := e.held[key]
		if !taken {
			free := make(chan struct{})
			if e.held == nil {
				e.held = map[string]chan struct{}{}
			}
			e.held[key] = free
			e.mu.Unlock()
			return func() {
				e.mu.Lock()
				delete(e.held, key)
				e.mu.Unlock()
				close(free)
			}, nil
		}
		e.mu.Unlock()
		select {
		case <-busy:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}
