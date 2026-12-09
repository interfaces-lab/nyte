package fsevents

import (
	"errors"
	"fmt"
	"time"
)

var ErrUnsupported = fmt.Errorf("fsevents works only on macOS: %w", errors.ErrUnsupported)

type Event struct {
	Path   string
	Rescan bool
}

type Options struct {
	Paths   []string
	Exclude []string
	Latency time.Duration
}
