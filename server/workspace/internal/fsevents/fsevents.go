// Package fsevents watches folders through macOS's FSEvents. It reports the
// paths that changed in batches, and tells its caller to look at a whole
// folder again when the system dropped events. It works only on macOS.
package fsevents

import (
	"errors"
	"fmt"
)

// ErrUnsupported is the error Watch returns where FSEvents doesn't exist.
var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

// Event is a change under a watched folder. Rescan means the system lost
// track of what changed under Path, so the caller should look at all of it
// again. Made means the system saw something made or moved in at Path. The
// system keeps saying so for a while, so a later change to a file made a
// moment ago may say Made too.
type Event struct {
	Path   string
	Rescan bool
	Made   bool
}

// Options name the folders to watch, and the folders under them whose changes
// to leave out.
type Options struct {
	Paths, Exclude []string
}
