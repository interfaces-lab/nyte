package terminal

import (
	"errors"
	"syscall"
)

func (t *Terminal) Signal(syscall.Signal) error {
	return errors.New("terminal: signals need ConPTY on Windows")
}
