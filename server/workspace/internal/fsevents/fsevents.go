package fsevents

import (
	"errors"
	"fmt"
)

var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

// Event is a change the system reported at Path; Made may repeat for a later change to a file made a moment ago.
type Event struct {
	Path   string
	Rescan bool
	Made   bool
}

type Options struct {
	Paths, Exclude []string
}
