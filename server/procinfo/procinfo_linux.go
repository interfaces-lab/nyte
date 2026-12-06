package procinfo

import (
	"errors"
	"os"
	"strconv"
	"strings"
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

func Dir(pid int) (string, error) {
	return os.Readlink("/proc/" + strconv.Itoa(pid) + "/cwd")
}
