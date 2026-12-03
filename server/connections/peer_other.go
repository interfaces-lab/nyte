//go:build !darwin && !linux

package connections

import (
	"errors"
	"net"
)

func peerUID(*net.UnixConn) (uint32, error) {
	return 0, errors.New("peer credentials aren't checked on this operating system yet")
}
