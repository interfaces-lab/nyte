// Package ownerenv is the wait for the owner's own environment. An app opened
// from the Dock gives the server a bare PATH, and the rest is read from the
// login shell, which can take seconds. The server answers meanwhile what its
// store alone can, and anything that starts a program, or looks one up on the
// PATH, waits here first.
package ownerenv

import "context"

var read chan struct{}

// Read runs load, which changes this process's environment, and lets Wait
// return once it is done. Call it once, before anything that may Wait.
func Read(load func()) {
	done := make(chan struct{})
	read = done
	go func() {
		defer close(done)
		load()
	}()
}

// Wait returns once the environment is the owner's, or with ctx's error when
// ctx ends first. In a process that never called Read, it returns at once.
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
