// Package tree ends the processes a command started, even those that left
// its process group, by the session they run in or the tag in their
// environment.
package tree

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

// Var is the environment variable carrying a process tree's tag.
const Var = "NYTE_TREE"

const (
	lookEvery = 20 * time.Millisecond
	passing   = time.Second
)

// Tree names a tree of processes: those in the session Session, when it isn't
// zero, and those whose environment gives Var as Tag or a tag under it, such
// as Tag/child.
type Tree struct {
	Session int
	Tag     string
}

// Env returns the environment entry that makes a process, and what it starts,
// part of t.
func (t Tree) Env() string {
	return Var + "=" + t.Tag
}

// End signals every process in t with SIGTERM, escalates to SIGKILL after grace,
// and waits until all matching processes have exited.
func (t Tree) End(grace time.Duration) error {
	return t.end(syscall.SIGTERM, grace)
}

// Kill signals every process in t with SIGKILL and waits up to grace for all
// of them to exit.
func (t Tree) Kill(grace time.Duration) error {
	return t.end(syscall.SIGKILL, grace)
}

func (t Tree) end(signal syscall.Signal, grace time.Duration) error {
	deadline := time.Now().Add(grace)
	signalled := map[int]bool{}

	for {
		members, unsure, err := t.scan()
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

func (t Tree) scan() (members, unsure []int, err error) {
	own, err := procinfo.Own()
	if err != nil {
		return nil, nil, err
	}

	self := os.Getpid()
	for _, pid := range own {
		if pid == self {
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

		env, err := procinfo.Environ(pid)
		if err == nil && slices.ContainsFunc(env, t.tags) {
			members = append(members, pid)
			continue
		}
		if len(env) == 0 && sid == pid {
			// Newly detached session leaders can briefly expose an empty environ during exec.
			// A program of the system's own volume that shows none has none, like the XPC
			// services launchd starts all the time: one of ours would have kept the tag.
			if argv, _ := procinfo.Argv(pid); len(argv) > 0 && strings.HasPrefix(argv[0], "/System/") {
				continue
			}
			if started, err := procinfo.Started(pid); err == nil && time.Since(started) < passing {
				unsure = append(unsure, pid)
			}
		}
	}
	return members, unsure, nil
}

func (t Tree) tags(entry string) bool {
	value, ok := strings.CutPrefix(entry, Var+"=")
	return ok && (value == t.Tag || strings.HasPrefix(value, t.Tag+"/"))
}
