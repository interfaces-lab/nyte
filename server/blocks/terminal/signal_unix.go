//go:build unix

package terminal

import "syscall"

func (t *Terminal) Signal(sig syscall.Signal) error {
	return syscall.Kill(-t.cmd.Process.Pid, sig)
}
