//go:build codebench

package main

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

// ran is one command of the code engine a trial ran, nyte code, nyte test or
// nyte profile, as the shim saw it.
type ran struct {
	// Args are the command's arguments after nyte.
	Args    []string `json:"args"`
	Exit    int      `json:"exit"`
	Seconds float64  `json:"seconds"`
}

// valued are the options of nyte, nyte code, nyte test and nyte profile that
// take a value as their next argument. One that is missing here costs a
// command its subject only when it is written before the subject.
var valued = []string{
	"--home", "--folder", "--expect", "--severity", "--run", "--uncovered", "--list", "--timeout",
	"--to", "--name", "--add", "--remove", "--order", "--results", "--kind", "--kinds", "--title", "--input",
	"--interface", "--type-argument", "--code",
}

// words drops a command's options and their values from its arguments.
func words(args []string) []string {
	var kept []string
	for i := 0; i < len(args); i++ {
		switch arg := args[i]; {
		case slices.Contains(valued, arg):
			i++
		case !strings.HasPrefix(arg, "-"):
			kept = append(kept, arg)
		}
	}
	return kept
}

// engineCommand says which command of the code engine a nyte command line
// is, and what it was asked about: the word after nyte code, whatever it is,
// and help when there is none, or test or profile for nyte test and nyte
// profile, then the first argument after it. It is false for any other nyte
// command.
func engineCommand(args []string) (command, subject string, ok bool) {
	kept := words(args)
	switch {
	case len(kept) == 0, !slices.Contains([]string{"code", "test", "profile"}, kept[0]):
		return "", "", false
	case kept[0] == "code" && len(kept) == 1:
		return "help", "", true
	case kept[0] == "code":
		kept = kept[1:]
	}
	if len(kept) > 1 {
		subject = kept[1]
	}
	return kept[0], subject, true
}

// installShim puts the bench between a trial's agent and nyte. A server keeps
// a folder with one link, nyte, to its own executable, first on the PATH of
// everything a chat runs. The bench replaces the link with a script that runs
// this program as shim, in both arms.
//
// A chat's transcript can't say how a nyte code or nyte test command ended: a command
// piped into head loses its exit code and its last line, and one of several
// in a call has no exit code of its own. The shim sees every command, however
// it was run, and its exit code.
func (b bench) installShim() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	link := filepath.Join(b.homeDir(), "server", "bin", "nyte")
	script := fmt.Sprintf("#!/bin/sh\nexec '%s' -shim '%s' '%s' -- \"$@\"\n", self, b.nyte, b.ranLog())
	if err := os.WriteFile(link+".codebench", []byte(script), 0o700); err != nil { //nolint:gosec // The script must be executable, by the owner only.
		return err
	}
	return os.Rename(link+".codebench", link)
}

// shim runs nyte with a command's arguments on this process's own input and
// output, and exits as it did. A nyte code or nyte test command is also
// written to the log, with its exit code and how long it took.
func shim(nyte, log string, args []string) int {
	began := time.Now()
	cmd := exec.Command(nyte, args...) //nolint:gosec,noctx // The bench wrote the path, and the command ends when the agent's shell ends it.
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, "codebench:", err)
		return 127
	}
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)
	go func() {
		for sent := range signals {
			_ = cmd.Process.Signal(sent)
		}
	}()
	code := 0
	if err := cmd.Wait(); err != nil {
		code = 128 + int(syscall.SIGTERM)
		if exited, ok := errors.AsType[*exec.ExitError](err); ok && exited.ExitCode() >= 0 {
			code = exited.ExitCode()
		}
	}
	if _, _, ok := engineCommand(args); ok {
		if line, err := json.Marshal(ran{Args: args, Exit: code, Seconds: time.Since(began).Seconds()}); err == nil {
			if f, err := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil { //nolint:gosec // The bench wrote the path.
				_, _ = f.Write(append(line, '\n'))
				_ = f.Close()
			}
		}
	}
	return code
}

// readRan reads what the shim logged. A trial that ran none of the engine's
// commands has no log.
func readRan(log string) ([]ran, error) {
	data, err := os.ReadFile(log) //nolint:gosec // The bench wrote the path.
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	var all []ran
	for line := range strings.Lines(string(data)) {
		var one ran
		if err := json.Unmarshal([]byte(line), &one); err != nil {
			return nil, err
		}
		all = append(all, one)
	}
	return all, err
}
