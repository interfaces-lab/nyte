// Package procinfo reads what the system knows about the owner's processes,
// on macOS and Linux. A process that has exited, or that the owner can't
// read, fails with an error.
package procinfo

import (
	"errors"
	"os"
	"path/filepath"
)

var errUnreadable = errors.New("the process can't be read")

// executable and executableErr are the server's executable, with its links
// resolved, as it was when the server started.
var executable, executableErr = func() (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}

	return filepath.EvalSymlinks(self)
}()

// Executable returns the path of the server's executable, with its links
// resolved once, when the server started. The server starts its watchers,
// its engine and a new server from this path. So when a link is swapped
// to a newer build under a running server, the server keeps its own build
// until it restarts, and never mixes the two.
func Executable() (string, error) { return executable, executableErr }
