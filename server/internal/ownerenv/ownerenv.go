// Package ownerenv is the wait for the owner's own environment.
package ownerenv

import "context"

var read chan struct{}

// Read runs load, which changes this process's environment, and lets Wait return once it is done.
func Read(load func()) {
	done := make(chan struct{})
	read = done
	go func() {
		defer close(done)
		load()
	}()
}

// Wait returns once the environment is the owner's, or with ctx's error when ctx ends first.
func Wait(ctx context.Context) error {
	if read == nil {
		return nil
	}
	select {
	case <-read:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
