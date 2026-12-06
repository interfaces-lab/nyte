package ports

import (
	"bufio"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// tcpListen is TCP_LISTEN in the st column of /proc/net/tcp.
const tcpListen = "0A"

type socket struct {
	port    int
	address netip.Addr
}

// scan finds the owner's listening sockets in /proc/net/tcp and tcp6, then
// the owner's processes that hold them by their inodes. A process that exits
// while it is read is passed over; one that is still there but can't be read
// makes the list partial.
func scan() (Listening, error) {
	uid := strconv.Itoa(os.Getuid())
	sockets := map[string]socket{}

	for _, table := range []string{"/proc/net/tcp", "/proc/net/tcp6"} {
		if err := readTable(table, uid, sockets); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return Listening{}, err
		}
	}

	found := Listening{Ports: []Port{}, Complete: true}

	if len(sockets) == 0 {
		return found, nil
	}

	processes, err := os.ReadDir("/proc")
	if err != nil {
		return Listening{}, err
	}

	for _, process := range processes {
		pid, err := strconv.Atoi(process.Name())
		if err != nil {
			continue
		}

		var status syscall.Stat_t

		if syscall.Stat("/proc/"+process.Name(), &status) != nil || int(status.Uid) != os.Getuid() {
			continue
		}

		fdDir := "/proc/" + process.Name() + "/fd"

		fds, err := os.ReadDir(fdDir)
		if err != nil {
			found.Complete = found.Complete && errors.Is(err, fs.ErrNotExist)

			continue
		}

		var command string

		for _, fd := range fds {
			target, err := os.Readlink(filepath.Join(fdDir, fd.Name()))
			if err != nil {
				continue
			}

			inode, ok := strings.CutPrefix(target, "socket:[")
			if !ok {
				continue
			}

			held, ok := sockets[strings.TrimSuffix(inode, "]")]
			if !ok {
				continue
			}

			if command == "" {
				command = commandOf(process.Name())
			}

			found.Ports = append(found.Ports, Port{Port: held.port, Address: held.address.String(), PID: pid, Command: command})
		}
	}

	return found, nil
}

// readTable adds the listening sockets uid owns in one of the kernel's TCP
// tables, by inode. A line is: sl local_address rem_address st queues timer
// retransmits uid timeout inode. An address is hex: IPv4 is one 32-bit word
// and IPv6 four, each in the machine's byte order, then the port.
func readTable(path, uid string, sockets map[string]socket) error {
	file, err := os.Open(path) //nolint:gosec // G304: one of the kernel's TCP tables.
	if err != nil {
		return err
	}

	defer func() { _ = file.Close() }()

	lines := bufio.NewScanner(file)
	lines.Scan()

	for lines.Scan() {
		fields := strings.Fields(lines.Text())
		if len(fields) < 10 || fields[3] != tcpListen || fields[7] != uid {
			continue
		}

		hexAddress, hexPort, _ := strings.Cut(fields[1], ":")

		raw, err := hex.DecodeString(hexAddress)
		if err != nil || (len(raw) != 4 && len(raw) != 16) {
			continue
		}

		port, err := strconv.ParseUint(hexPort, 16, 16)
		if err != nil {
			continue
		}

		var address [16]byte

		for word := 0; word < len(raw); word += 4 {
			binary.BigEndian.PutUint32(address[word:], binary.NativeEndian.Uint32(raw[word:]))
		}

		parsed := netip.AddrFrom16(address)
		if len(raw) == 4 {
			parsed = netip.AddrFrom4([4]byte(address[:4]))
		}

		sockets[fields[9]] = socket{port: int(port), address: parsed}
	}

	return lines.Err()
}

func commandOf(pid string) string {
	raw, err := os.ReadFile("/proc/" + pid + "/cmdline") //nolint:gosec // G304: the kernel's record of a process's arguments.
	if err != nil {
		return ""
	}

	return strings.Join(strings.Split(strings.TrimRight(string(raw), "\x00"), "\x00"), " ")
}
