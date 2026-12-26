package procinfo

import (
	"bytes"
	"io/fs"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// userHz is USER_HZ, the clock ticks per second that /proc/<pid>/stat counts
// a process's start time in. It is 100 on every Linux the server runs on.
const userHz = 100

func Argv(pid int) ([]string, error) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, errUnreadable
	}
	return strings.Split(strings.TrimRight(string(raw), "\x00"), "\x00"), nil
}

func Own() ([]int, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}

	uid := os.Getuid()
	var own []int
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if status, ok := info.Sys().(*syscall.Stat_t); ok && int(status.Uid) == uid {
			own = append(own, pid)
		}
	}
	return own, nil
}

type EnvReader struct{}

func (*EnvReader) read(pid int) ([]byte, error) {
	return os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
}

func Started(pid int) (time.Time, error) {
	stat, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return time.Time{}, err
	}
	_, rest, found := bytes.CutLast(stat, []byte(")"))
	if !found {
		return time.Time{}, errUnreadable
	}
	fields := strings.Fields(string(rest))
	if len(fields) < 20 {
		return time.Time{}, errUnreadable
	}
	ticks, err := strconv.ParseInt(fields[19], 10, 64)
	if err != nil {
		return time.Time{}, err
	}
	booted, err := Booted()
	if err != nil {
		return time.Time{}, err
	}
	return booted.Add(time.Duration(ticks) * (time.Second / userHz)), nil
}

func Booted() (time.Time, error) {
	system, err := os.ReadFile("/proc/stat")
	if err != nil {
		return time.Time{}, err
	}
	for line := range strings.SplitSeq(string(system), "\n") {
		if boot, ok := strings.CutPrefix(line, "btime "); ok {
			seconds, err := strconv.ParseInt(boot, 10, 64)
			if err != nil {
				return time.Time{}, err
			}
			return time.Unix(seconds, 0), nil
		}
	}
	return time.Time{}, errUnreadable
}

func Dir(pid int) (string, error) {
	return os.Readlink("/proc/" + strconv.Itoa(pid) + "/cwd")
}

func Footprint(pid int) (int64, error) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/statm")
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 2 {
		return 0, errUnreadable
	}
	pages, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil {
		return 0, err
	}

	return pages * int64(os.Getpagesize()), nil
}

// HasOpen says whether the process has the file open.
func HasOpen(pid int, file fs.FileInfo) (bool, error) {
	descriptors := "/proc/" + strconv.Itoa(pid) + "/fd/"
	entries, err := os.ReadDir(descriptors)
	if err != nil {
		return false, err
	}

	for _, entry := range entries {
		if open, err := os.Stat(descriptors + entry.Name()); err == nil && os.SameFile(open, file) {
			return true, nil
		}
	}

	return false, nil
}
