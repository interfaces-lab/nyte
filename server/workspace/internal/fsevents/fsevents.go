package fsevents

import (
	"errors"
	"fmt"
)

var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

type Event struct {
	Path   string
	Rescan bool
}

type Options struct {
	Paths, Exclude []string
}
