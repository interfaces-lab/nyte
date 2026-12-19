package procinfo

import (
	"bytes"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// userHz is USER_HZ, the clock ticks per second that /proc/<pid>/stat counts
// a process's start time in. It is 100 on every Linux the server runs on.
const userHz = 100

// Argv returns the command-line arguments of pid, the program first.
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

// Own returns the PIDs of every process the current user owns.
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

// Environ returns the environment of pid as KEY=value entries.
func Environ(pid int) ([]string, error) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, nil
	}
	return strings.Split(strings.TrimSuffix(string(raw), "\x00"), "\x00"), nil
}

// Started returns the time pid started.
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
			return time.Unix(seconds, 0).Add(time.Duration(ticks) * (time.Second / userHz)), nil
		}
	}
	return time.Time{}, errUnreadable
}

// Dir returns the current working directory of pid.
func Dir(pid int) (string, error) {
	return os.Readlink("/proc/" + strconv.Itoa(pid) + "/cwd")
}

// Footprint returns the bytes of memory the system charges pid: its resident
// set.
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
