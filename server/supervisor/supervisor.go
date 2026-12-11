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
	outputLimit    = 64 << 10
	killAfter      = 2 * time.Second
	drainFor       = 250 * time.Millisecond
	watchFlag      = "__watch-command"
	exitNotStarted = 127
	aliveFD        = 3
)

// Command describes a process to run under a dedicated watcher session.
type Command struct {
	Path   string
	Args   []string
	Dir    string
	Env    []string
	Output io.Writer

	// Ledger, when set, records the command's tree before it starts, so a
	// server that crashed ends it when it starts again.
	Ledger *tree.Ledger
}

// Exit reports a supervised command's exit status and captured tail output.
type Exit struct {
	Code    int
	Output  string
	Dropped bool
	Killed  bool
}

// Run executes command in a supervised child session and tears down its entire
// process tree before returning, including when ctx is canceled or the parent dies.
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
	var printed io.Writer = output
	if command.Output != nil {
		printed = io.MultiWriter(output, command.Output)
	}

	tag := uuid.NewV7().String()
	if err = command.Ledger.Add(tag); err != nil {
		_ = alive.Close()
		return Exit{}, err
	}

	watcher := exec.CommandContext(context.WithoutCancel(ctx), self, append([]string{watchFlag, tag, command.Dir, command.Path}, command.Args...)...)
	watcher.Stdout = printed
	watcher.Stderr = printed
	watcher.Env = append(os.Environ(), command.Env...)
	watcher.ExtraFiles = []*os.File{alive}
	watcher.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	watcher.WaitDelay = drainFor

	err = watcher.Start()
	_ = alive.Close()
	if err != nil {
		command.Ledger.Remove(tag)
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
	command.Ledger.Remove(tag)
	return exit, nil
}

func init() {
	if len(os.Args) > 4 && os.Args[1] == watchFlag {
		os.Exit(watch(os.Args[2], os.Args[3], os.Args[4], os.Args[5:]))
	}
}

func watch(tag, dir, path string, args []string) int {
	started := tree.Tree{Session: os.Getpid(), Tag: tag}

	command := exec.CommandContext(context.Background(), path, args...)
	command.Dir = dir
	command.Env = append(os.Environ(), started.Env())
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

	syscall.CloseOnExec(aliveFD)

	sigCtx, stopSig := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)
	defer stopSig()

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
		var b [1]byte
		_, _ = os.NewFile(aliveFD, "alive").Read(b[:])
		close(released)
	}()

	interrupted := false
	select {
	case <-exited:
	case <-released:
		interrupted = true
	case <-sigCtx.Done():
		interrupted = true
	}

	if interrupted {
		_ = syscall.Kill(group, syscall.SIGTERM)
		select {
		case <-exited:
		case <-time.After(killAfter):
		}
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

type tail struct {
	mu      sync.Mutex
	kept    []byte
	dropped bool
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if over := len(t.kept) + len(p) - outputLimit; over > 0 {
		t.dropped = true
		if len(p) >= outputLimit {
			t.kept = append(t.kept[:0], p[len(p)-outputLimit:]...)
			return len(p), nil
		}
		keep := len(t.kept) - over
		copy(t.kept, t.kept[over:])
		t.kept = append(t.kept[:keep], p...)
		return len(p), nil
	}
	t.kept = append(t.kept, p...)
	return len(p), nil
}
