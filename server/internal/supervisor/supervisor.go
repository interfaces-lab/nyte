package supervisor

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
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
	OutputHead = 8 << 10

	OutputTail = 24 << 10

	killAfter = 2 * time.Second
	// drainFor is how long Run waits, once what the command started has ended,
	// for its output to close.
	drainFor       = 250 * time.Millisecond
	exitNotStarted = 127
	// pidsLast is how long a PID that was in use is sure to be the same
	// process. Past it, one the command started can have it.
	pidsLast = time.Minute
)

type Command struct {
	Path string
	Args []string
	Dir  string
	Env  []string

	Output io.Writer

	Ledger *tree.Ledger
}

type Exit struct {
	Code int

	Output string

	Killed bool
}

func Run(ctx context.Context, command Command) (Exit, error) {
	if ctx.Err() != nil {
		return Exit{Killed: true}, nil
	}

	output := &Clip{Head: OutputHead, Tail: OutputTail}
	var printed io.Writer = output
	if command.Output != nil {
		printed = io.MultiWriter(output, command.Output)
	}
	reads, writes, err := os.Pipe()
	if err != nil {
		return Exit{}, err
	}
	defer reads.Close()

	others, _ := procinfo.Own()
	slices.Sort(others)
	started := tree.Tree{Tag: uuid.NewV7().String(), Others: others}
	if err := command.Ledger.Add(started.Tag); err != nil {
		_ = writes.Close()
		return Exit{}, err
	}
	defer command.Ledger.Remove(started.Tag)
	defer guarding.forget(started.Tag)
	if err := guarding.set(started.Tag, 0); err != nil {
		_ = writes.Close()
		return Exit{}, err
	}

	child := exec.CommandContext(context.WithoutCancel(ctx), command.Path, command.Args...)
	child.Dir = command.Dir
	child.Env = append(append(os.Environ(), command.Env...), started.Env())
	child.Stdout = writes
	child.Stderr = writes
	child.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	began := time.Now()
	err = child.Start()
	_ = writes.Close()
	if err != nil {
		return Exit{Code: exitNotStarted, Output: err.Error() + "\n"}, nil
	}
	started.Session = child.Process.Pid
	_ = guarding.set(started.Tag, started.Session)
	_ = command.Ledger.Lead(started.Tag, started.Session)

	copied := make(chan struct{})
	go func() {
		_, _ = io.Copy(printed, reads)
		close(copied)
	}()
	exited := make(chan struct{})
	go func() {
		_ = child.Wait()
		close(exited)
	}()

	killed := false
	select {
	case <-exited:
	case <-ctx.Done():
		killed = true
		_ = syscall.Kill(-started.Session, syscall.SIGTERM)
		select {
		case <-exited:
		case <-time.After(killAfter):
		}
	}
	_ = syscall.Kill(-started.Session, syscall.SIGKILL)
	<-exited
	if time.Since(began) > pidsLast {
		started.Others = nil
	}
	left := started.End(killAfter)

	select {
	case <-copied:
	case <-time.After(drainFor):
		_ = reads.Close()
		<-copied
	}
	if left != nil {
		_, _ = fmt.Fprintln(output, "Some of what the command started couldn't be ended:", left)
	}

	exit := Exit{Code: child.ProcessState.ExitCode(), Output: output.String(), Killed: killed}
	if status, ok := child.ProcessState.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		exit.Code = 128 + int(status.Signal())
	}
	return exit, nil
}

type Clip struct {
	Head, Tail int

	mu     sync.Mutex
	head   []byte
	tail   []byte
	cut    int
	before byte
}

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
