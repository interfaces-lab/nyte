package ports

import (
	"encoding/binary"
	"errors"
	"net/netip"
	"os"
	"slices"
	"strings"
	"sync"
	"syscall"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

const (
	procUIDOnly          = 4
	procPIDListFDs       = 1
	procPIDFDSocketInfo  = 3
	fdTypeSocket         = 2
	sockInfoTCP          = 2
	tcpListen            = 1
	fdInfoSize           = 8
	pidSize              = 4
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
	procListPIDs  func(kind, info uint32, buffer *int32, size int32) int32
	procPIDInfo   func(pid, flavor int32, arg uint64, buffer *fdInfo, size int32) int32
	procPIDFDInfo func(pid, fd, flavor int32, buffer *byte, size int32) int32
)

var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procListPIDs, system, "proc_listpids")
	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")
	purego.RegisterLibFunc(&procPIDFDInfo, system, "proc_pidfdinfo")

	return nil
})

var errNoProcesses = errors.New("couldn't list the owner's processes")

func scan() (Listening, error) {
	if err := libproc(); err != nil {
		return Listening{}, err
	}

	pids, err := ownProcesses()
	if err != nil {
		return Listening{}, err
	}

	found := Listening{Ports: []Port{}, Complete: true}
	socket := make([]byte, socketInfoSize)

	for _, pid := range pids {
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
				command = commandOf(pid)
			}

			found.Ports = append(found.Ports, Port{
				Port:    int(binary.BigEndian.Uint16(socket[offsetLocalPort:])),
				Address: address.String(),
				PID:     int(pid),
				Command: command,
			})
		}
	}

	return found, nil
}

func ownProcesses() ([]int32, error) {
	uid := uint32(os.Getuid()) //nolint:gosec // G115: a uid is 32 bits.

	size := procListPIDs(procUIDOnly, uid, nil, 0)
	if size <= 0 {
		return nil, errNoProcesses
	}

	pids := make([]int32, 2*size/pidSize)

	size = procListPIDs(procUIDOnly, uid, &pids[0], 2*size)
	if size <= 0 {
		return nil, errNoProcesses
	}

	return slices.DeleteFunc(pids[:size/pidSize], func(pid int32) bool { return pid <= 0 }), nil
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

func commandOf(pid int32) string {
	raw, err := unix.SysctlRaw("kern.procargs2", int(pid))
	if err != nil || len(raw) < 4 {
		return ""
	}

	count := int(binary.LittleEndian.Uint32(raw))
	_, rest, _ := strings.Cut(string(raw[4:]), "\x00")
	rest = strings.TrimLeft(rest, "\x00")
	args := strings.SplitN(rest, "\x00", count+1)

	return strings.Join(args[:min(count, len(args))], " ")
}
