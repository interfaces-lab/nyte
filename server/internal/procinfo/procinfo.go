// Package procinfo reads what the system knows about the owner's processes.
package procinfo

import "errors"

var errUnreadable = errors.New("the process can't be read")
