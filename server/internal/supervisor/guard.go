package supervisor

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/tree"
)

const guardFlag = "__guard-commands"

// guard is a process that ends the commands still running when the pipe to it
// closes, which it does however the server dies. commands are the tags of those
// running, each with its session once it has started.
type guard struct {
	mu       sync.Mutex
	process  *exec.Cmd
	pipe     *os.File
	commands map[string]int
}

var guarding = guard{commands: map[string]int{}}

// set tells the guard of a command, and starts another when there is none or
// the last one is gone.
func (g *guard) set(tag string, session int) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.commands[tag] = session
	if g.pipe != nil {
		if _, err := fmt.Fprintf(g.pipe, "%s %d\n", tag, session); err == nil {
			return nil
		}
		_ = g.pipe.Close()
		_ = g.process.Wait()
		g.pipe = nil
	}
	if err := g.start(); err != nil {
		return err
	}
	for tag, session := range g.commands {
		if _, err := fmt.Fprintf(g.pipe, "%s %d\n", tag, session); err != nil {
			return err
		}
	}
	return nil
}

func (g *guard) forget(tag string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.commands, tag)
	if g.pipe != nil {
		_, _ = fmt.Fprintln(g.pipe, tag)
	}
}

func (g *guard) start() error {
	self, err := procinfo.Executable()
	if err != nil {
		return err
	}
	reads, writes, err := os.Pipe()
	if err != nil {
		return err
	}
	defer reads.Close()
	process := &exec.Cmd{Path: self, Args: []string{self, guardFlag}, Stdin: reads, Stderr: os.Stderr, SysProcAttr: &syscall.SysProcAttr{Setsid: true}}
	if err := process.Start(); err != nil {
		_ = writes.Close()
		return err
	}
	g.process, g.pipe = process, writes
	return nil
}

func init() {
	if len(os.Args) != 2 || os.Args[1] != guardFlag {
		return
	}
	running := map[string]tree.Tree{}
	lines := bufio.NewScanner(os.Stdin)
	for lines.Scan() {
		tag, leader, began := strings.Cut(lines.Text(), " ")
		if !began {
			delete(running, tag)
			continue
		}
		session, _ := strconv.Atoi(leader)
		running[tag] = tree.Tree{Tag: tag, Session: session}
	}
	var ending sync.WaitGroup
	for _, left := range running {
		ending.Go(func() { _ = left.End(killAfter) })
	}
	ending.Wait()
	os.Exit(0)
}
