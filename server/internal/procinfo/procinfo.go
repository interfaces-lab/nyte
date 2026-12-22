package procinfo

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
)

var errUnreadable = errors.New("the process can't be read")

var executable, executableErr = func() (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}

	return filepath.EvalSymlinks(self)
}()

func Executable() (string, error) { return executable, executableErr }

type EnvReader struct {
	buf []byte
}

func (r *EnvReader) Any(pid int, match func(entry []byte) bool) (matched, readable bool) {
	env, err := r.read(pid)
	if err != nil {
		return false, false
	}

	for entry := range bytes.SplitSeq(env, []byte{0}) {
		if len(entry) == 0 {
			break
		}

		readable = true

		if match(entry) {
			return true, true
		}
	}

	return false, readable
}
