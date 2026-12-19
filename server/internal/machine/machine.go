// Package machine says what the computer the server runs on is called.
package machine

import (
	"os"
	"strings"
)

// hostName returns the kernel's host name up to its first dot, or "" when the
// system won't say. On a Mac it follows the network, such as 10-17-74-106 on
// a campus Wi-Fi, so it names the machine only where the system has nothing
// better.
func hostName() string {
	host, _ := os.Hostname()
	host, _, _ = strings.Cut(host, ".")
	return host
}
