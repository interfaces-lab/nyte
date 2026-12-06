// Package procinfo reads the owner's processes: which there are, when each
// started, and what it runs, where and with what in its environment.
package procinfo

import "errors"

var errUnreadable = errors.New("the process can't be read")
