// Package fsevents reports the paths that change under folders, through the
// FSEvents service of macOS. It loads the system's frameworks when it first
// starts a stream, so the server still builds without cgo.
//
// An event says that a path changed, not how, and a path may arrive more than
// once. When the system can't name each path, a Rescan event names the folder
// to read again.
package fsevents

import (
	"errors"
	"fmt"
	"time"
)

// ErrUnsupported is what Watch returns on a system without FSEvents.
var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

// Event is one path that changed.
type Event struct {
	// Path is absolute, and starts with the folder from Options.Paths it is
	// under, as the caller wrote it, even when the system resolved a symbolic
	// link in it.
	Path string
	// Rescan says the path's whole subtree must be read again: the system
	// coalesced or dropped events under it.
	Rescan bool
}

// Options says what a stream watches.
type Options struct {
	// Paths are the folders to watch, each with everything under it.
	Paths []string
	// Exclude are folders the system should not report on (FSEvents takes at
	// most 8).
	Exclude []string
	// Latency is how long the system gathers events before it delivers them.
	// The first event after a quiet spell is delivered at once.
	Latency time.Duration
}
