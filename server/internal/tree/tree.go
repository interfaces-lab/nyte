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

// Var is the environment variable that carries a process tree's tag.
const Var = "NYTE_TREE"

const (
	// lookEvery is how often End and Kill look for processes still running.
	lookEvery = 20 * time.Millisecond
	// passing is how long after it starts a process may show an empty
	// environment while it execs.
	passing = time.Second
)

// Tree names a tree of processes: those in the session Session, when it isn't
// zero, and those whose environment gives Var as Tag or a tag under it, such
// as Tag/child. Only the owner's processes count, never the caller's own.
type Tree struct {
	Session int
	Tag     string
}

// Env returns the environment entry that makes a process, and what it starts,
// part of t.
func (t Tree) Env() string {
	return Var + "=" + t.Tag
}

// End sends SIGTERM to every process in t, and SIGKILL to those still
// running after grace. It returns nil once none is left, or an error naming
// the processes still running grace after the SIGKILL.
func (t Tree) End(grace time.Duration) error {
	return t.end(syscall.SIGTERM, grace)
}

// Kill sends SIGKILL to every process in t and waits up to grace for them to
// exit. It returns an error naming any still running.
func (t Tree) Kill(grace time.Duration) error {
	return t.end(syscall.SIGKILL, grace)
}

// end sends signal to each process in t once, and to processes that join t
// while it waits, then looks again every lookEvery. After grace it moves on
// from SIGTERM to SIGKILL, and from SIGKILL to giving up.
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

// scan lists the owner's processes in t. unsure lists those that might be in
// t but can't be told yet: session leaders younger than passing whose
// environment reads empty. end waits for them but doesn't signal them.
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
			// A process that has just started a session of its own can show
			// an empty environment for a moment while it execs. A program on
			// the system volume that shows none has none, like the XPC
			// services launchd starts all the time. One of ours would have
			// kept the tag.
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

// tags reports whether entry, from a process's environment, gives t's tag or
// a tag under it.
func (t Tree) tags(entry string) bool {
	value, ok := strings.CutPrefix(entry, Var+"=")
	return ok && (value == t.Tag || strings.HasPrefix(value, t.Tag+"/"))
}
