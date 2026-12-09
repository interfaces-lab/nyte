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

const Var = "NYTE_TREE"

const (
	lookEvery = 20 * time.Millisecond
	passing   = time.Second
)

type Tree struct {
	Session int
	Tag     string
}

func (t Tree) Env() string {
	return Var + "=" + t.Tag
}

func (t Tree) Members() ([]int, error) {
	members, _, err := t.scan()

	return members, err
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

		env, err := procinfo.Environ(pid)
		if err == nil && t.Tag != "" && slices.ContainsFunc(env, t.tags) {
			members = append(members, pid)

			continue
		}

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

		for _, pid := range members {
			if !signalled[pid] {
				_ = syscall.Kill(pid, signal)
				signalled[pid] = true
			}
		}

		time.Sleep(lookEvery)
	}
}
