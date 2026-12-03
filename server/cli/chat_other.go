//go:build !unix

package cli

import "syscall"

func openChat(*env, []string) error {
	return &failure{reason: "platform", exit: exitFailed, headline: "Can't open the chat: this operating system isn't supported yet"}
}

func detached() *syscall.SysProcAttr {
	return nil
}
