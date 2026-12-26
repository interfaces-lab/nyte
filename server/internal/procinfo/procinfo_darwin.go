package procinfo

import (
	"bytes"
	"encoding/binary"
	"io/fs"
	"os"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

// The flavours, sizes and offsets of the libproc calls and structures, from
// <libproc.h> and <sys/proc_info.h>.
const (
	procUIDOnly          = 4
	pidSize              = 4
	procPIDTBSDInfo      = 3
	bsdInfoSize          = 136
	offsetStart          = 120
	procPIDVnodePathInfo = 9
	vnodePathInfoSize    = 2 * (152 + unix.PathMax)
	offsetCwdPath        = 152
	rusageInfoV0         = 0
	rusageInfoV0Size     = 96
	offsetPhysFootprint  = 72
	procPIDListFDs       = 1
	fdInfoSize           = 8
	fdTypeVnode          = 1
	procPIDFDVnodeInfo   = 1
	vnodeFDInfoSize      = 24 + 152
	offsetVnodeDevice    = 24
	offsetVnodeInode     = 32
	ctlKern              = 1
	kernProcArgs2        = 49
)

var (
	procPIDInfo   func(pid, flavor int32, arg uint64, buffer *byte, size int32) int32
	procListPIDs  func(kind, info uint32, buffer *int32, size int32) int32
	procPIDFDInfo func(pid, fd, flavor int32, buffer *byte, size int32) int32
	procPIDRusage func(pid, flavor int32, buffer *byte) int32
	sysctl        func(name *int32, names uint32, old *byte, oldSize *uintptr, value unsafe.Pointer, size uintptr) int32
)

var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")
	purego.RegisterLibFunc(&procListPIDs, system, "proc_listpids")
	purego.RegisterLibFunc(&procPIDFDInfo, system, "proc_pidfdinfo")
	purego.RegisterLibFunc(&procPIDRusage, system, "proc_pid_rusage")
	purego.RegisterLibFunc(&sysctl, system, "sysctl")

	return nil
})

func Own() ([]int, error) {
	if err := libproc(); err != nil {
		return nil, err
	}

	uid := uint32(os.Getuid()) //nolint:gosec // G115: a uid is 32 bits.

	pids := make([]int32, 4096)
	size := int32(0)
	for {
		most := int32(len(pids) * pidSize) //nolint:gosec // G115: a user runs far fewer processes.
		if size = procListPIDs(procUIDOnly, uid, &pids[0], most); size <= 0 {
			return nil, errUnreadable
		}
		if size < most {
			break
		}
		pids = make([]int32, 2*len(pids))
	}

	own := make([]int, 0, size/pidSize)

	for _, pid := range pids[:size/pidSize] {
		if pid > 0 {
			own = append(own, int(pid))
		}
	}

	return own, nil
}

func Argv(pid int) ([]string, error) {
	raw, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return nil, err
	}

	argv, _, err := splitArgs(raw)
	if err != nil || len(argv) == 0 {
		return nil, err
	}

	return strings.Split(string(argv[:len(argv)-1]), "\x00"), nil
}

type EnvReader struct {
	buf []byte
}

func (r *EnvReader) read(pid int) ([]byte, error) {
	if err := libproc(); err != nil {
		return nil, err
	}

	if r.buf == nil {
		most, err := unix.SysctlUint32("kern.argmax")
		if err != nil {
			return nil, err
		}

		r.buf = make([]byte, most)
	}

	name := [3]int32{ctlKern, kernProcArgs2, int32(pid)} //nolint:gosec // G115: a pid is 32 bits.

	size := uintptr(len(r.buf))
	if sysctl(&name[0], uint32(len(name)), &r.buf[0], &size, nil, 0) != 0 {
		return nil, errUnreadable
	}

	_, env, err := splitArgs(r.buf[:size])

	return env, err
}

func Booted() (time.Time, error) {
	booted, err := unix.SysctlTimeval("kern.boottime")
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(booted.Unix()), nil
}

func Started(pid int) (time.Time, error) {
	if err := libproc(); err != nil {
		return time.Time{}, err
	}

	info := make([]byte, bsdInfoSize)

	if procPIDInfo(int32(pid), procPIDTBSDInfo, 0, &info[0], bsdInfoSize) != bsdInfoSize { //nolint:gosec // G115: a pid is 32 bits.
		return time.Time{}, errUnreadable
	}

	seconds := binary.LittleEndian.Uint64(info[offsetStart:])
	micros := binary.LittleEndian.Uint64(info[offsetStart+8:])

	return time.Unix(int64(seconds), int64(micros)*int64(time.Microsecond)), nil //nolint:gosec // G115: a start time fits.
}

func splitArgs(raw []byte) (argv, env []byte, err error) {
	if len(raw) < 4 {
		return nil, nil, errUnreadable
	}

	count := int(binary.LittleEndian.Uint32(raw))
	_, rest, _ := bytes.Cut(raw[4:], []byte{0})
	rest = bytes.TrimLeft(rest, "\x00")

	end := 0
	for range count {
		length := bytes.IndexByte(rest[end:], 0)
		if length < 0 {
			return nil, nil, errUnreadable
		}

		end += length + 1
	}

	return rest[:end], rest[end:], nil
}

func Dir(pid int) (string, error) {
	if err := libproc(); err != nil {
		return "", err
	}

	info := make([]byte, vnodePathInfoSize)

	if procPIDInfo(int32(pid), procPIDVnodePathInfo, 0, &info[0], vnodePathInfoSize) != vnodePathInfoSize { //nolint:gosec // G115: a pid is 32 bits.
		return "", errUnreadable
	}

	path, _, _ := strings.Cut(string(info[offsetCwdPath:offsetCwdPath+unix.PathMax]), "\x00")
	if path == "" {
		return "", errUnreadable
	}

	return path, nil
}

func Footprint(pid int) (int64, error) {
	if err := libproc(); err != nil {
		return 0, err
	}

	info := make([]byte, rusageInfoV0Size)
	if procPIDRusage(int32(pid), rusageInfoV0, &info[0]) != 0 { //nolint:gosec // G115: a pid is 32 bits.
		return 0, errUnreadable
	}

	return int64(binary.LittleEndian.Uint64(info[offsetPhysFootprint:])), nil //nolint:gosec // G115: no process holds 8 EiB.
}

// HasOpen says whether the process has the file open.
func HasOpen(pid int, file fs.FileInfo) (bool, error) {
	if err := libproc(); err != nil {
		return false, err
	}
	want, ok := file.Sys().(*syscall.Stat_t)
	if !ok {
		return false, errUnreadable
	}

	open := make([]byte, 1024*fdInfoSize)
	for {
		size := procPIDInfo(int32(pid), procPIDListFDs, 0, &open[0], int32(len(open))) //nolint:gosec // G115: a pid is 32 bits, and a process has far fewer files open.
		if size <= 0 {
			return false, errUnreadable
		}
		if int(size) < len(open) {
			open = open[:size]
			break
		}
		open = make([]byte, 2*len(open))
	}

	info := make([]byte, vnodeFDInfoSize)
	for ; len(open) >= fdInfoSize; open = open[fdInfoSize:] {
		fd := int32(binary.LittleEndian.Uint32(open)) //nolint:gosec // G115: a descriptor is 32 bits.
		if binary.LittleEndian.Uint32(open[4:]) != fdTypeVnode ||
			procPIDFDInfo(int32(pid), fd, procPIDFDVnodeInfo, &info[0], vnodeFDInfoSize) != vnodeFDInfoSize { //nolint:gosec // G115: a pid is 32 bits.
			continue
		}
		device, inode := binary.LittleEndian.Uint32(info[offsetVnodeDevice:]), binary.LittleEndian.Uint64(info[offsetVnodeInode:])
		if device == uint32(want.Dev) && inode == want.Ino { //nolint:gosec // G115: a device is 32 bits.
			return true, nil
		}
	}

	return false, nil
}
