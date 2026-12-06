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

// The layouts of two structs in <sys/proc_info.h>. proc_bsdinfo is 136 bytes,
// with the start time's seconds and microseconds at 120 and 128.
// proc_vnodepathinfo has the working directory's vnode_info_path first, its
// path after the 152 bytes of vnode_info, MAXPATHLEN long.
const (
	procUIDOnly          = 4
	pidSize              = 4
	procPIDTBSDInfo      = 3
	bsdInfoSize          = 136
	offsetStart          = 120
	procPIDVnodePathInfo = 9
	vnodePathInfoSize    = 2 * (152 + unix.PathMax)
	offsetCwdPath        = 152
)

var (
	procPIDInfo  func(pid, flavor int32, arg uint64, buffer *byte, size int32) int32
	procListPIDs func(kind, info uint32, buffer *int32, size int32) int32
)

var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")
	purego.RegisterLibFunc(&procListPIDs, system, "proc_listpids")

	return nil
})

func Own() ([]int, error) {
	if err := libproc(); err != nil {
		return nil, err
	}

	uid := uint32(os.Getuid()) //nolint:gosec // G115: a uid is 32 bits.

	// The count can grow between asking for it and reading the list, so
	// there is room for twice as many.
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

func Argv(pid int) ([]string, error) {
	argv, _, err := procargs(pid)

	return argv, err
}

// Environ reads the process's environment. macOS shows it for the owner's
// processes other than its own platform programs, such as /bin/sleep, whose
// environment reads empty.
func Environ(pid int) ([]string, error) {
	_, env, err := procargs(pid)

	return env, err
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

// procargs reads kern.procargs2: the count, the executable's path, padding,
// the arguments, then the environment, each entry ending in a NUL.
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
