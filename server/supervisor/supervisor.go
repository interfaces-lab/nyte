// Package supervisor runs commands as child processes and makes sure they
// end.
//
// A command never runs as a direct child of the server. Between them sits a
// watcher: a second copy of this program that starts the command in its own
// process group and holds one end of a pipe to the server. When that pipe
// closes, the watcher ends the whole group. The server closes it to stop a
// command, and the kernel closes it when the server dies, however it dies, so
// a command can't outlive the server that started it.
//
// A process the command started is ended with it wherever it moved: one in
// another process group is still in the watcher's session, and one that
// starts a session of its own is still tagged, as package tree says.
package supervisor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/tree"
)

const (
	outputLimit = 64 << 10
	killAfter   = 2 * time.Second
	drainFor    = 250 * time.Millisecond

	// watchFlag is the first argument of a process started to be a watcher.
	watchFlag = "__watch-command"

	// exitNotStarted is the watcher's exit code when the command couldn't be
	// started, as a shell reports a command it can't find.
	exitNotStarted = 127

	// aliveFD is where a watcher finds the pipe from its server: the first
	// file after stdin, stdout and stderr.
	aliveFD = 3
)

// Command is what to run. Env is added to the server's own environment, and
// wins where both set a variable. Output, when set, is given everything the
// command prints as it prints it, besides the end of it that Exit keeps.
type Command struct {
	Path   string
	Args   []string
	Dir    string
	Env    []string
	Output io.Writer
}

// Exit is how a command ended. Output holds the end of what it printed;
// Dropped says an earlier part was cut. Killed says Run ended it because its
// context was canceled. Code is the command's exit code, or 128 plus the
// signal's number when a signal ended it, as a shell reports it.
type Exit struct {
	Code    int
	Output  string
	Dropped bool
	Killed  bool
}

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
	var printed io.Writer = output

	if command.Output != nil {
		printed = io.MultiWriter(output, command.Output)
	}

	watcher.Stdout = printed
	watcher.Stderr = printed
	// The watcher hands its own environment on to the command.
	watcher.Env = append(os.Environ(), command.Env...)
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

	output.mu.Lock()
	exit := Exit{
		Code:    watcher.ProcessState.ExitCode(),
		Output:  strings.ToValidUTF8(string(output.kept), "\uFFFD"),
		Dropped: output.dropped,
		Killed:  killed,
	}
	output.mu.Unlock()

	if exit.Code < 0 {
		return exit, errors.New("the command's watcher was killed, so the command may still be running")
	}

	return exit, nil
}

// A program that imports this package becomes a watcher, before its main
// runs, when it is started to be one. Run starts the program again to watch,
// so a program that didn't answer here would run itself as the command.
func init() {
	if len(os.Args) > 3 && os.Args[1] == watchFlag {
		os.Exit(watch(os.Args[2], os.Args[3], os.Args[4:]))
	}
}

// watch runs the command and ends its process group when the server lets go
// of the pipe, when the watcher is signalled, or when the command exits.
func watch(dir, path string, args []string) int {
	// The watcher leads a session of its own, which everything the command
	// starts stays in unless it starts another.
	started := tree.Tree{Session: os.Getpid(), Tag: uuid.NewV7().String()}

	command := exec.CommandContext(context.Background(), path, args...)
	command.Dir = dir
	command.Env = append(os.Environ(), started.Env())
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

	// The command doesn't inherit the pipe, and no signal can arrive between
	// the command starting and the watcher listening for it.
	syscall.CloseOnExec(aliveFD)

	signalled := make(chan os.Signal, 1)
	signal.Notify(signalled, syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)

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

	if err := started.End(killAfter); err != nil {
		fmt.Fprintln(os.Stderr, "Some of what the command started couldn't be ended:", err)
	}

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

type tail struct {
	mu      sync.Mutex
	kept    []byte
	dropped bool
}

func (t *tail) Write(output []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.kept = append(t.kept, output...)

	if over := len(t.kept) - outputLimit; over > 0 {
		copy(t.kept, t.kept[over:])
		t.kept = t.kept[:outputLimit]
		t.dropped = true
	}

	return len(output), nil
}
