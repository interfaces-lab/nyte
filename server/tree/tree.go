// Package tree finds and ends the processes a command started, wherever
// they moved. A process that leaves the command's process group stays in its
// session, and one that starts a session of its own keeps the tag in its
// environment, so the tree is both: the session's processes and the tagged
// ones.
//
// macOS shows no platform program's environment, such as /bin/sh's or
// /usr/bin/perl's, and no process's while it execs, so one that has just
// started a session of its own can't be told apart. Ending a tree waits up to a second for such a process to
// run something whose environment shows, exit, or grow old enough not to be
// one passing through. A program that clears its environment and starts a
// session of its own is out of reach, as is a platform program that starts
// one and stays.
package tree

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/procinfo"
)

// Var is the environment variable whose value names the tree a process
// belongs to.
const Var = "NYTE_TREE"

const (
	lookEvery = 20 * time.Millisecond
	// passing is how long a process that shows no environment and leads a
	// session of its own is taken to be on its way to running something
	// else.
	passing = time.Second
)

// Tree is the processes in Session, a session ID, or 0 for none, and those
// whose environment sets Var to Tag or to a tag under it: a/b is under a.
type Tree struct {
	Session int
	Tag     string
}

// Env is the entry that tags a command's environment.
func (t Tree) Env() string {
	return Var + "=" + t.Tag
}

// Members lists the tree's processes, other than the one asking.
func (t Tree) Members() ([]int, error) {
	members, _, err := t.scan()

	return members, err
}

// scan lists the tree's processes, and those that may be passing through on
// their way to joining it.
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

		env, err := procinfo.Environ(pid)
		if err == nil && t.Tag != "" && slices.ContainsFunc(env, t.tags) {
			members = append(members, pid)

			continue
		}

		// An environment that shows nothing can't say whose the process is,
		// and neither can one that can't be read, as while the process execs.
		if len(env) == 0 && sid == pid {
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

// End sends the tree SIGTERM, then SIGKILL to what is left after grace, and
// returns once none of it runs and nothing is passing through on its way to
// joining it. What is still running grace after SIGKILL is named in the error.
func (t Tree) End(grace time.Duration) error {
	signal, deadline := syscall.SIGTERM, time.Now().Add(grace)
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

			signal, deadline, signalled = syscall.SIGKILL, time.Now().Add(grace), map[int]bool{}
		}

		// Each process gets each signal once: a second SIGTERM can cut short
		// the clean exit the first one started.
		for _, pid := range members {
			if !signalled[pid] {
				_ = syscall.Kill(pid, signal)
				signalled[pid] = true
			}
		}

		time.Sleep(lookEvery)
	}
}
