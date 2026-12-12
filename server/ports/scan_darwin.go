package ports

import (
	"encoding/binary"
	"errors"
	"net/netip"
	"strings"
	"sync"
	"syscall"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/procinfo"
)

const (
	procPIDListFDs       = 1
	procPIDFDSocketInfo  = 3
	fdTypeSocket         = 2
	sockInfoTCP          = 2
	tcpListen            = 1
	fdInfoSize           = 8
	socketInfoSize       = 792
	offsetFamily         = 184
	offsetKind           = 256
	offsetLocalPort      = 268
	offsetLocalAddress   = 312
	offsetLocalAddress4  = 324
	offsetTCPState       = 344
	familyInet, familyV6 = 2, 30
)

type fdInfo struct {
	fd   int32
	kind uint32
}

var (
	procPIDInfo   func(pid, flavor int32, arg uint64, buffer *fdInfo, size int32) int32
	procPIDFDInfo func(pid, fd, flavor int32, buffer *byte, size int32) int32
)

var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")
	purego.RegisterLibFunc(&procPIDFDInfo, system, "proc_pidfdinfo")

	return nil
})

func scan() (Listening, error) {
	if err := libproc(); err != nil {
		return Listening{}, err
	}

	pids, err := procinfo.Own()
	if err != nil {
		return Listening{}, err
	}

	found := Listening{Ports: []Port{}, Complete: true}
	socket := make([]byte, socketInfoSize)

	for _, owned := range pids {
		pid := int32(owned) //nolint:gosec // G115: a pid is 32 bits.
		fds := listFDs(pid)
		if fds == nil {
			found.Complete = found.Complete && !running(pid)

			continue
		}

		var command string
		first := len(found.Ports)

		for _, fd := range fds {
			if fd.kind != fdTypeSocket || procPIDFDInfo(pid, fd.fd, procPIDFDSocketInfo, &socket[0], socketInfoSize) != socketInfoSize {
				continue
			}

			if binary.LittleEndian.Uint32(socket[offsetKind:]) != sockInfoTCP || binary.LittleEndian.Uint32(socket[offsetTCPState:]) != tcpListen {
				continue
			}

			var address netip.Addr

			switch binary.LittleEndian.Uint32(socket[offsetFamily:]) {
			case familyInet:
				address = netip.AddrFrom4([4]byte(socket[offsetLocalAddress4:]))
			case familyV6:
				address = netip.AddrFrom16([16]byte(socket[offsetLocalAddress:]))
			default:
				continue
			}

			if len(found.Ports) == first {
				argv, _ := procinfo.Argv(owned)
				command = strings.Join(argv, " ")
			}

			found.Ports = append(found.Ports, Port{
				Port:    int(binary.BigEndian.Uint16(socket[offsetLocalPort:])),
				Address: address.String(),
				PID:     owned,
				Command: command,
			})
		}
	}

	return found, nil
}

func listFDs(pid int32) []fdInfo {
	size := procPIDInfo(pid, procPIDListFDs, 0, nil, 0)
	if size <= 0 {
		return nil
	}

	count := size/fdInfoSize + 16
	fds := make([]fdInfo, count)

	size = procPIDInfo(pid, procPIDListFDs, 0, &fds[0], count*fdInfoSize)
	if size <= 0 {
		return nil
	}

	return fds[:size/fdInfoSize]
}

func running(pid int32) bool {
	err := unix.Kill(int(pid), 0)

	return err == nil || errors.Is(err, syscall.EPERM)
}
