//go:build unix

package supervisor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

// aliveFD is where a watcher finds the pipe from its server: the first file
// after stdin, stdout and stderr.
const aliveFD = 3

// Run runs the command under a watcher and waits for it. Canceling ctx ends
// the command and everything in its process group.
func Run(ctx context.Context, command Command) (Exit, error) {
	if ctx.Err() != nil {
		return Exit{Killed: true}, nil
	}

	self, err := os.Executable()
	if err != nil {
		return Exit{}, err
	}

	alive, hold, err := os.Pipe()
	if err != nil {
		return Exit{}, err
	}

	letGo := sync.OnceFunc(func() { _ = hold.Close() })
	defer letGo()

	output := &tail{}

	// The watcher isn't tied to ctx: exec would only kill the watcher itself,
	// which is the one process that must outlive a cancel to clean up.
	watcher := exec.CommandContext(context.WithoutCancel(ctx), self, append([]string{watchFlag, command.Dir, command.Path}, command.Args...)...)
	watcher.Stdout = output
	watcher.Stderr = output
	watcher.ExtraFiles = []*os.File{alive}
	// A session of its own keeps a Ctrl+C in the server's terminal from
	// reaching the watcher or the command.
	watcher.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	// Wait stops reading output drainFor after the watcher exits, so a process
	// that escaped the group can't keep Run waiting on the pipe.
	watcher.WaitDelay = drainFor

	err = watcher.Start()
	_ = alive.Close()

	if err != nil {
		return Exit{}, err
	}

	exited := make(chan error, 1)

	go func() { exited <- watcher.Wait() }()

	killed := false

	select {
	case err = <-exited:
	case <-ctx.Done():
		killed = true

		letGo()

		err = <-exited
	}

	if _, ran := errors.AsType[*exec.ExitError](err); ran || errors.Is(err, exec.ErrWaitDelay) {
		err = nil
	}

	if err != nil {
		return Exit{}, err
	}

	exit := Exit{Code: watcher.ProcessState.ExitCode(), Killed: killed}
	exit.Output, exit.Dropped = output.read()

	if exit.Code < 0 {
		return exit, errors.New("the command's watcher was killed, so the command may still be running")
	}

	return exit, nil
}

// Watcher turns this process into a command's watcher when args ask for one.
// A program that calls Run must call Watcher first thing in main and exit
// with the code it returns, because Run starts the program again to watch.
func Watcher(args []string) (code int, ok bool) {
	if len(args) < 3 || args[0] != watchFlag {
		return 0, false
	}

	return watch(args[1], args[2], args[3:]), true
}

// watch runs the command and ends its process group when the server lets go
// of the pipe, when the watcher is signalled, or when the command exits.
func watch(dir, path string, args []string) int {
	command := exec.CommandContext(context.Background(), path, args...)
	command.Dir = dir
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

	if err := command.Start(); err != nil {
		fmt.Fprintln(os.Stderr, err)

		return exitNotStarted
	}

	group := -command.Process.Pid
	exited := make(chan struct{})

	go func() {
		_ = command.Wait()

		close(exited)
	}()

	// The pipe carries no data. Reading it returns when every holder of the
	// other end has closed it, and the server is the only holder.
	released := make(chan struct{})

	go func() {
		_, _ = io.Copy(io.Discard, os.NewFile(aliveFD, "alive"))

		close(released)
	}()

	signalled := make(chan os.Signal, 1)
	signal.Notify(signalled, syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)

	select {
	case <-exited:
	case <-released:
		endGently(group, exited)
	case <-signalled:
		endGently(group, exited)
	}

	// The group is killed even after a clean exit: anything the command left
	// in the background would otherwise outlive the call that started it.
	_ = syscall.Kill(group, syscall.SIGKILL)

	<-exited

	if status, ok := command.ProcessState.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return 128 + int(status.Signal())
	}

	return command.ProcessState.ExitCode()
}

// endGently asks the group to exit and gives it killAfter to do so.
func endGently(group int, exited <-chan struct{}) {
	_ = syscall.Kill(group, syscall.SIGTERM)

	select {
	case <-exited:
	case <-time.After(killAfter):
	}
}
