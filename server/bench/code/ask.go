//go:build codebench

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

// engineArm sets a task up as a trial of the engine arm finds it, with no
// chat: the copy is trusted and has its declaration, the server is a trial's
// with a trial's caches, and nyte is the shim. It returns what stops it.
func (b bench) engineArm(ctx context.Context, t task) (taught, func(), error) {
	if err := b.clear(); err != nil {
		return taught{}, nil, err
	}
	var owner *client.Client
	stop := func() {}
	end := func() {
		stop()
		_ = b.clear()
	}
	err := makeCopy(ctx, b.repo, t, b.declared, b.copyDir())
	if err == nil {
		owner, stop, err = b.serve(ctx)
	}
	var confirmed taught
	if err == nil {
		confirmed, err = teach(ctx, owner, armEngine, b.homeDir(), b.copyDir())
	}
	if err == nil {
		err = b.installShim(shimWhole)
	}
	if err != nil {
		end()
		return taught{}, nil, err
	}
	return confirmed, end, nil
}

// rowPlace reads the place a row of an answer begins with.
var rowPlace = regexp.MustCompile(`(?m)^([\w@.+/-]+\.\w+):(\d+):\d+ `)

// hold sets a task up and waits, so what is asked by hand at the copy is
// answered as an agent's command would be.
func (b bench) hold(ctx context.Context, t task) error {
	confirmed, end, err := b.engineArm(ctx, t)
	if err != nil {
		return err
	}
	defer end()
	fmt.Printf("%s is held: trusted=%t, the skill listed=%t\n  cd %s\n  export NYTE_HOME=%s PATH=%s:$PATH\nInterrupt to end it. What nyte ran is in %s\n",
		t.name, confirmed.Trusted, confirmed.Listed, b.copyDir(), b.homeDir(), filepath.Join(b.homeDir(), "server", "bin"), b.ranLog())
	<-ctx.Done()
	return nil
}

// asked runs each task's commands of nyte code, with no model, and writes how
// each ended. For a question it says how many of the truth's places the rows
// name. For a change it runs the task's check on what the commands left, so a
// change the engine makes whole passes, and one it can't make fails by the
// shape it lacks. It is what the engine answers on this build, to read a
// task's expectation against.
func (b bench) asked(ctx context.Context, w io.Writer, picked []task) error {
	fmt.Fprintf(w, "What nyte code answers for each task, asked without a model by `codebench -ask`\non the build %s of nyte, in a trusted copy with the declaration %.12s.\nAn exit code is 0 complete, 3 errors found, 4 partial, 5 unavailable, 2 misused, 1 failed.\n", b.build, b.declared)
	for _, t := range picked {
		fmt.Fprintf(w, "\n%s: %s %s %s, expected: %s\n", t.name, t.tier, t.lang, t.kind, t.expect)
		if len(t.ask) == 0 {
			fmt.Fprintln(w, "  nothing is asked")
			continue
		}
		if err := b.askedOf(ctx, w, t); err != nil {
			return err
		}
	}
	return ctx.Err()
}

func (b bench) askedOf(ctx context.Context, w io.Writer, t task) error {
	_, end, err := b.engineArm(ctx, t)
	if err != nil {
		return err
	}
	defer end()
	dir := b.copyDir()
	named := map[string]bool{}
	for _, command := range t.ask {
		within, cancel := context.WithTimeout(ctx, 5*time.Minute)
		// A shell reads the command, as an agent's would, so its quotes hold.
		// One that begins with "sh: " is what an agent writes by hand before
		// the engine has something to act on.
		line, byHand := "nyte code "+command, false
		if written, ok := strings.CutPrefix(command, "sh: "); ok {
			line, byHand = written, true
		}
		cmd := exec.CommandContext(within, "sh", "-c", line) //nolint:gosec // The commands are the tasks' own.
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "NYTE_HOME="+b.homeDir(), "PATH="+filepath.Join(b.homeDir(), "server", "bin")+":"+os.Getenv("PATH"))
		printed, err := cmd.CombinedOutput()
		cancel()
		code := 0
		if exited, ok := errors.AsType[*exec.ExitError](err); ok {
			code = exited.ExitCode()
		} else if err != nil {
			return err
		}
		if byHand {
			fmt.Fprintf(w, "  written by hand first: %s\n", line)
			continue
		}
		lines := strings.Split(strings.TrimSpace(string(printed)), "\n")
		for _, row := range rowPlace.FindAllStringSubmatch(string(printed), -1) {
			named[row[1]+":"+row[2]] = true
		}
		// An answer ends in the line that says how much was checked. A command
		// that couldn't run begins with why.
		said := lines[len(lines)-1]
		if code == 1 || code == 2 {
			said = strings.Join(lines[:min(2, len(lines))], " ")
		}
		fmt.Fprintf(w, "  $ nyte code %s\n    exit %d: %.400s\n", command, code, strings.ReplaceAll(said, dir, "."))
	}
	if t.kind == question {
		found := 0
		for _, want := range t.truth {
			if named[want] {
				found++
			}
		}
		others := 0
		for row := range named {
			if !filepath.IsAbs(row) && !slices.Contains(t.truth, row) {
				others++
			}
		}
		fmt.Fprintf(w, "  the rows name %d of the truth's %d places, and %d other places in the copy\n", found, len(t.truth), others)
		return nil
	}
	v := t.check(ctx, dir)
	if v.OK {
		fmt.Fprintln(w, "  the task's check passes on what the commands left")
		return nil
	}
	detail, _, _ := strings.Cut(v.Detail, "\n")
	fmt.Fprintf(w, "  the task's check fails on what the commands left: %.300s\n", detail)
	return nil
}
