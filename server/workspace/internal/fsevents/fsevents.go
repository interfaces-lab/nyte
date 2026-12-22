package fsevents

import (
	"errors"
	"fmt"
)

var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

// Made means the system saw something made or moved in at Path. The
// system keeps saying so for a while, so a later change to a file made a
// moment ago may say Made too.
type Event struct {
	Path   string
	Rescan bool
	Made   bool
}

type Options struct {
	Paths, Exclude []string
}
