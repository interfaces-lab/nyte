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

	watchFlag = "__watch-command"

	exitNotStarted = 127

	aliveFD = 3
)

type Command struct {
	Path   string
	Args   []string
	Dir    string
	Env    []string
	Output io.Writer
}

type Exit struct {
	Code    int
	Output  string
	Dropped bool
	Killed  bool
}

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

	watcher := exec.CommandContext(context.WithoutCancel(ctx), self, append([]string{watchFlag, command.Dir, command.Path}, command.Args...)...)
	var printed io.Writer = output

	if command.Output != nil {
		printed = io.MultiWriter(output, command.Output)
	}

	watcher.Stdout = printed
	watcher.Stderr = printed
	watcher.Env = append(os.Environ(), command.Env...)
	watcher.ExtraFiles = []*os.File{alive}
	watcher.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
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

func init() {
	if len(os.Args) > 3 && os.Args[1] == watchFlag {
		os.Exit(watch(os.Args[2], os.Args[3], os.Args[4:]))
	}
}

func watch(dir, path string, args []string) int {
	started := tree.Tree{Session: os.Getpid(), Tag: uuid.NewV7().String()}

	command := exec.CommandContext(context.Background(), path, args...)
	command.Dir = dir
	command.Env = append(os.Environ(), started.Env())
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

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
