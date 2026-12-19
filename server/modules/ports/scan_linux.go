package ports

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/netip"
	"os"
	"strconv"
	"strings"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

// socket is a listening socket read from the kernel's TCP tables.
type socket struct {
	port    int
	address netip.Addr
}

// scan lists the listening TCP sockets in the owner's processes: it reads
// the kernel's TCP tables, then finds which process holds each socket
// through /proc. The list is in no order and may repeat a socket.
func scan() (Listening, error) {
	uid := []byte(strconv.Itoa(os.Getuid()))
	sockets := map[string]socket{}
	for _, table := range []string{"/proc/net/tcp", "/proc/net/tcp6"} {
		if err := readTable(table, uid, sockets); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return Listening{}, err
		}
	}
	if len(sockets) == 0 {
		return Listening{Ports: []Port{}, Complete: true}, nil
	}

	found := Listening{Ports: []Port{}, Complete: true}
	pids, err := procinfo.Own()
	if err != nil {
		return Listening{}, err
	}

	for _, pid := range pids {
		fdDir := "/proc/" + strconv.Itoa(pid) + "/fd"
		dir, err := os.Open(fdDir) //nolint:gosec // G304: procfs fd directory for an owned pid.
		if err != nil {
			found.Complete = found.Complete && errors.Is(err, fs.ErrNotExist)
			continue
		}
		names, err := dir.Readdirnames(-1)
		_ = dir.Close()
		if err != nil {
			found.Complete = found.Complete && errors.Is(err, fs.ErrNotExist)
			continue
		}

		var (
			command  string
			lookedUp bool
		)
		for _, name := range names {
			target, err := os.Readlink(fdDir + "/" + name)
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

			if !lookedUp {
				lookedUp = true
				if argv, err := procinfo.Argv(pid); err == nil {
					command = strings.Join(argv, " ")
				}
			}
			found.Ports = append(found.Ports, Port{Port: held.port, Address: held.address.String(), PID: pid, Command: command})
		}
	}
	return found, nil
}

// readTable adds to sockets, by inode, the listening sockets that uid owns in
// the TCP table at path, such as /proc/net/tcp. State 0A is TCP_LISTEN.
func readTable(path string, uid []byte, sockets map[string]socket) error {
	file, err := os.Open(path) //nolint:gosec // G304: one of the kernel's TCP tables.
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()

	lines := bufio.NewScanner(file)
	lines.Scan()
	var raw [16]byte
	for lines.Scan() {
		fields := bytes.Fields(lines.Bytes())
		if len(fields) < 10 || !bytes.Equal(fields[3], []byte("0A")) || !bytes.Equal(fields[7], uid) {
			continue
		}
		hexAddress, hexPort, ok := bytes.Cut(fields[1], []byte(":"))
		if !ok || (len(hexAddress) != 8 && len(hexAddress) != 32) {
			continue
		}
		n, err := hex.Decode(raw[:], hexAddress)
		if err != nil {
			continue
		}
		port, err := strconv.ParseUint(string(hexPort), 16, 16)
		if err != nil {
			continue
		}

		var address [16]byte
		for word := 0; word < n; word += 4 {
			binary.BigEndian.PutUint32(address[word:], binary.NativeEndian.Uint32(raw[word:]))
		}
		parsed := netip.AddrFrom16(address)
		if n == 4 {
			parsed = netip.AddrFrom4([4]byte(address[:4]))
		}
		sockets[string(fields[9])] = socket{port: int(port), address: parsed}
	}
	return lines.Err()
}
