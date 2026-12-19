// Package supervisor runs a command so that nothing it starts outlives it. A
// watcher process, the server's own executable started again, runs the
// command in a session of its own and ends the command's whole process tree
// when the command exits, when the caller cancels, or when the server dies.
// The broker runs shell commands through it, the workspace runs git, and the
// CLI runs the engine.
package supervisor

import (
	"bytes"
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
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const (
	// OutputHead is how many bytes Run keeps from the start of a command's
	// output.
	OutputHead = 8 << 10

	// OutputTail is how many bytes Run keeps from the end of a command's
	// output.
	OutputTail = 24 << 10

	// killAfter is how long a command gets to exit after SIGTERM before
	// SIGKILL.
	killAfter = 2 * time.Second
	// drainFor is how long Run waits, after the watcher exits, for its
	// output to close, which a process left behind can hold open.
	drainFor = 250 * time.Millisecond
	// watchFlag is the first argument that makes the executable a watcher.
	watchFlag = "__watch-command"
	// exitNotStarted is the exit code of a command that couldn't start, as
	// a shell gives one it can't find.
	exitNotStarted = 127
	// aliveFD is the watcher's end of a pipe Run holds open. Reading it ends
	// when Run lets go of the pipe or the server dies.
	aliveFD = 3
)

// Command is a command for Run to run.
type Command struct {
	// Path, Args, Dir and Env are the program, its arguments, the folder it
	// runs in, and the variables it gets beside the server's own.
	Path string
	Args []string
	Dir  string
	Env  []string

	// Output, when set, also gets what the command prints, as it prints it.
	Output io.Writer

	// Ledger, when set, records the command's tree before it starts, so a
	// server that crashed ends it when it starts again.
	Ledger *tree.Ledger
}

// Exit reports how a command ended and what it printed.
type Exit struct {
	// Code is the command's exit code, or 128 plus the number of the signal
	// that ended it.
	Code int

	// Output is what the command printed, stdout and stderr together, kept
	// by a Clip of OutputHead and OutputTail bytes.
	Output string

	// Killed reports whether the command was ended because ctx ended.
	Killed bool
}

// Run runs command and waits for it to exit, then ends every process the
// command started. When ctx ends first, Run ends them all at once and
// reports Killed. When ctx has already ended, Run starts nothing. Run fails
// only when the ledger can't record the command, or the watcher can't be
// started or is killed. A command that fails, or can't be found, ends with a
// nonzero Code.
//
// The watcher is the running executable started again. This package's init
// turns that process into the watcher before main runs.
func Run(ctx context.Context, command Command) (Exit, error) {
	if ctx.Err() != nil {
		return Exit{Killed: true}, nil
	}

	self, err := procinfo.Executable()
	if err != nil {
		return Exit{}, err
	}
	alive, hold, err := os.Pipe()
	if err != nil {
		return Exit{}, err
	}
	release := sync.OnceFunc(func() { _ = hold.Close() })
	defer release()

	output := &Clip{Head: OutputHead, Tail: OutputTail}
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
		release()
		err = <-exited
	}

	if _, ran := errors.AsType[*exec.ExitError](err); ran || errors.Is(err, exec.ErrWaitDelay) {
		err = nil
	}
	if err != nil {
		return Exit{}, err
	}

	exit := Exit{Code: watcher.ProcessState.ExitCode(), Output: output.String(), Killed: killed}
	if exit.Code < 0 {
		return exit, errors.New("the command's watcher was killed, so the command may still be running")
	}
	command.Ledger.Remove(tag)
	return exit, nil
}

// init runs the watcher, and exits with the command's code, when Run started
// this process as one.
func init() {
	if len(os.Args) > 4 && os.Args[1] == watchFlag {
		os.Exit(watch(os.Args[2], os.Args[3], os.Args[4], os.Args[5:]))
	}
}

// watch is the watcher. It runs path with args in dir, in a process group of
// its own and tagged with tag. Once the command exits, Run lets go, or a
// signal comes, it ends the group and every process in the tree. It returns
// the command's exit code, or 128 plus the signal that ended it.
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

// Clip is a writer that keeps the first Head and the last Tail bytes written
// to it, so a command that prints without end can't fill memory. It is safe
// for concurrent use.
type Clip struct {
	Head, Tail int

	mu   sync.Mutex
	head []byte
	tail []byte
	cut  int
	// before is the last byte cut, which says whether the tail starts a line.
	before byte
}

// Write keeps what Head and Tail allow of p. It always returns len(p) and
// nil.
func (c *Clip) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	n := len(p)
	if room := c.Head - len(c.head); room > 0 {
		took := min(room, len(p))
		c.head = append(c.head, p[:took]...)
		p = p[took:]
	}
	c.tail = append(c.tail, p...)
	if over := len(c.tail) - c.Tail; over > 0 {
		c.cut += over
		c.before = c.tail[over-1]
		c.tail = c.tail[over:]
	}
	return n, nil
}

// String returns what c kept, as valid UTF-8. When c cut bytes, a line
// between the head and the tail says how many, and a line broken by the cut
// is left out whole when the head or the tail holds a line break to end it.
func (c *Clip) String() string {
	c.mu.Lock()
	defer c.mu.Unlock()

	head, tail, cut := c.head, c.tail, c.cut
	if cut == 0 {
		return strings.ToValidUTF8(string(head)+string(tail), "\uFFFD")
	}
	if end := bytes.LastIndexByte(head, '\n'); end >= 0 {
		cut += len(head) - end - 1
		head = head[:end]
	}
	if start := bytes.IndexByte(tail, '\n'); c.before != '\n' && start >= 0 && start < len(tail)-1 {
		cut += start + 1
		tail = tail[start+1:]
	}
	// A character the cut went through is left out whole.
	for i := len(head) - 1; i >= 0 && i >= len(head)-utf8.UTFMax; i-- {
		if utf8.RuneStart(head[i]) {
			if !utf8.FullRune(head[i:]) {
				cut += len(head) - i
				head = head[:i]
			}
			break
		}
	}
	for i := 0; i < utf8.UTFMax-1 && len(tail) > 0 && !utf8.RuneStart(tail[0]); i++ {
		cut++
		tail = tail[1:]
	}
	return strings.ToValidUTF8(fmt.Sprintf("%s\n[… %d bytes cut …]\n%s", head, cut, tail), "\uFFFD")
}
