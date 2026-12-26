package tree

import (
	"bytes"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

const Var = "NYTE_TREE"

const (
	lookEvery = 20 * time.Millisecond
	passing   = time.Second
)

var readers = sync.Pool{New: func() any { return new(procinfo.EnvReader) }}

type Tree struct {
	Session int
	Tag     string
	// Others are the PIDs in use before the tree's first process started, in
	// order. Reading the environment of every process is what makes a scan slow.
	Others []int
}

func (t Tree) Env() string {
	return Var + "=" + t.Tag
}

func (t Tree) End(grace time.Duration) error {
	return t.end(syscall.SIGTERM, grace)
}

func (t Tree) Kill(grace time.Duration) error {
	return t.end(syscall.SIGKILL, grace)
}

func (t Tree) end(signal syscall.Signal, grace time.Duration) error {
	deadline := time.Now().Add(grace)
	signalled := map[int]bool{}

	reader := readers.Get().(*procinfo.EnvReader)
	defer readers.Put(reader)

	for {
		members, unsure, err := t.scan(reader)
		if err != nil {
			return err
		}
		if len(members) == 0 && len(unsure) == 0 {
			return nil
		}

		if time.Now().After(deadline) {
			if signal == syscall.SIGKILL {
				if len(members) == 0 {
					return nil
				}
				return fmt.Errorf("processes %v are still running", members)
			}
			signal, deadline = syscall.SIGKILL, time.Now().Add(grace)
			clear(signalled)
		}

		for _, pid := range members {
			if !signalled[pid] {
				_ = syscall.Kill(pid, signal)
				signalled[pid] = true
			}
		}

		time.Sleep(lookEvery)
	}
}

func (t Tree) scan(reader *procinfo.EnvReader) (members, unsure []int, err error) {
	own, err := procinfo.Own()
	if err != nil {
		return nil, nil, err
	}

	self := os.Getpid()
	for _, pid := range own {
		if _, other := slices.BinarySearch(t.Others, pid); other || pid == self {
			continue
		}
		sid, err := unix.Getsid(pid)
		if err != nil {
			continue
		}
		if t.Session != 0 && sid == t.Session {
			members = append(members, pid)
			continue
		}
		if t.Tag == "" {
			continue
		}

		tagged, readable := reader.Any(pid, t.tags)
		if tagged {
			members = append(members, pid)
			continue
		}
		if readable || sid != pid {
			continue
		}
		if young(pid) {
			unsure = append(unsure, pid)
		}
	}
	return members, unsure, nil
}

// Running says which of the tags a process still carries. It reads every
// process once, however many tags there are, and waits for those too young to
// tell.
func Running(tags []string) (map[string]bool, error) {
	reader := readers.Get().(*procinfo.EnvReader)
	defer readers.Put(reader)
	pids, err := procinfo.Own()
	if err != nil {
		return nil, err
	}
	running := make(map[string]bool, len(tags))
	mark := func(entry []byte) bool {
		for _, tag := range tags {
			running[tag] = running[tag] || Tree{Tag: tag}.tags(entry)
		}
		return false
	}
	self := os.Getpid()
	for _, pid := range pids {
		for pid != self {
			if _, readable := reader.Any(pid, mark); readable || !young(pid) {
				break
			}
			time.Sleep(lookEvery)
		}
	}
	return running, nil
}

// young says a process whose environment can't be read may show it in a moment.
func young(pid int) bool {
	if started, err := procinfo.Started(pid); err != nil || time.Since(started) >= passing {
		return false
	}
	argv, _ := procinfo.Argv(pid)
	return len(argv) == 0 || !strings.HasPrefix(argv[0], "/System/")
}

func (t Tree) tags(entry []byte) bool {
	value, ok := bytes.CutPrefix(entry, []byte(Var+"="))
	if !ok {
		return false
	}

	rest, ok := bytes.CutPrefix(value, []byte(t.Tag))

	return ok && (len(rest) == 0 || rest[0] == '/')
}
