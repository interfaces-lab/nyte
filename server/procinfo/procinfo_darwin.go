package procinfo

import (
	"encoding/binary"
	"errors"
	"strings"
	"sync"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

// The layout of struct proc_vnodepathinfo in <sys/proc_info.h>: the working
// directory's vnode_info_path first, its path after the 152 bytes of
// vnode_info, MAXPATHLEN long.
const (
	procPIDVnodePathInfo = 9
	vnodePathInfoSize    = 2 * (152 + unix.PathMax)
	offsetCwdPath        = 152
)

var procPIDInfo func(pid, flavor int32, arg uint64, buffer *byte, size int32) int32

var libproc = sync.OnceValue(func() error {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW|purego.RTLD_GLOBAL)
	if err != nil {
		return err
	}

	purego.RegisterLibFunc(&procPIDInfo, system, "proc_pidinfo")

	return nil
})

var errUnreadable = errors.New("the process can't be read")

// Argv reads kern.procargs2: the count, the executable's path, padding,
// then the arguments, each ending in a NUL.
func Argv(pid int) ([]string, error) {
	raw, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return nil, err
	}

	if len(raw) < 4 {
		return nil, errUnreadable
	}

	count := int(binary.LittleEndian.Uint32(raw))
	_, rest, _ := strings.Cut(string(raw[4:]), "\x00")
	args := strings.SplitN(strings.TrimLeft(rest, "\x00"), "\x00", count+1)

	if len(args) < count {
		return nil, errUnreadable
	}

	return args[:count], nil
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
