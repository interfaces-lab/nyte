package procinfo

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func Argv(pid int) ([]string, error) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return nil, err
	}

	// A process that hasn't finished starting, or has exited, shows none.
	if len(raw) == 0 {
		return nil, errors.New("the process shows no arguments")
	}

	return strings.Split(strings.TrimRight(string(raw), "\x00"), "\x00"), nil
}

func Own() ([]int, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}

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

		if status, ok := info.Sys().(*syscall.Stat_t); ok && int(status.Uid) == os.Getuid() {
			own = append(own, pid)
		}
	}

	return own, nil
}

func Environ(pid int) ([]string, error) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
	if err != nil {
		return nil, err
	}

	return strings.Split(strings.TrimSuffix(string(raw), "\x00"), "\x00"), nil
}

// userHz is the tick /proc counts start times in, fixed by the kernel's ABI.
const userHz = 100

// Started adds the process's start, in ticks since boot, to the boot time in
// /proc/stat. Its command name, the second field, is in parentheses and can
// hold spaces, so fields are counted from its closing parenthesis.
func Started(pid int) (time.Time, error) {
	stat, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return time.Time{}, err
	}

	end := strings.LastIndexByte(string(stat), ')')
	fields := strings.Fields(string(stat[end+1:]))

	// The start time is field 22; the fields after the name start at 3.
	if end < 0 || len(fields) < 20 {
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

			return time.Unix(seconds, 0).Add(time.Duration(ticks) * time.Second / userHz), nil
		}
	}

	return time.Time{}, errUnreadable
}

func Dir(pid int) (string, error) {
	return os.Readlink("/proc/" + strconv.Itoa(pid) + "/cwd")
}
