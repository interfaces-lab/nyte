package procinfo

import (
	"encoding/binary"
	"os"
	"strings"
	"sync"
	"time"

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
)

var (
	procPIDInfo   func(pid, flavor int32, arg uint64, buffer *byte, size int32) int32
	procListPIDs  func(kind, info uint32, buffer *int32, size int32) int32
	procPIDRusage func(pid, flavor int32, buffer *byte) int32
)

// libproc loads the libproc functions from libSystem the first time a
// function here needs them, without cgo.
var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")
	purego.RegisterLibFunc(&procListPIDs, system, "proc_listpids")
	purego.RegisterLibFunc(&procPIDRusage, system, "proc_pid_rusage")

	return nil
})

// Own returns the PIDs of every process the current user owns.
func Own() ([]int, error) {
	if err := libproc(); err != nil {
		return nil, err
	}

	uid := uint32(os.Getuid()) //nolint:gosec // G115: a uid is 32 bits.

	size := procListPIDs(procUIDOnly, uid, nil, 0)
	if size <= 0 {
		return nil, errUnreadable
	}

	pids := make([]int32, 2*size/pidSize)

	size = procListPIDs(procUIDOnly, uid, &pids[0], 2*size)
	if size <= 0 {
		return nil, errUnreadable
	}

	own := make([]int, 0, size/pidSize)

	for _, pid := range pids[:size/pidSize] {
		if pid > 0 {
			own = append(own, int(pid))
		}
	}

	return own, nil
}

// Argv returns the command-line arguments of pid, the program first.
func Argv(pid int) ([]string, error) {
	argv, _, err := procargs(pid)

	return argv, err
}

// Environ returns the environment of pid as KEY=value entries.
func Environ(pid int) ([]string, error) {
	_, env, err := procargs(pid)

	return env, err
}

// Started returns the time pid started.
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

// procargs reads pid's kern.procargs2: the argument count, the executable's
// path, then the arguments and the environment, each ending in a NUL byte.
func procargs(pid int) (argv, env []string, err error) {
	raw, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return nil, nil, err
	}

	if len(raw) < 4 {
		return nil, nil, errUnreadable
	}

	count := int(binary.LittleEndian.Uint32(raw))
	_, rest, _ := strings.Cut(string(raw[4:]), "\x00")
	entries := strings.Split(strings.TrimLeft(rest, "\x00"), "\x00")

	if len(entries) < count {
		return nil, nil, errUnreadable
	}

	for _, entry := range entries[count:] {
		if entry == "" {
			break
		}

		env = append(env, entry)
	}

	return entries[:count], env, nil
}

// Dir returns the current working directory of pid.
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

// Footprint returns the bytes of memory the system charges pid: its physical
// footprint, what Activity Monitor shows as its memory.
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
