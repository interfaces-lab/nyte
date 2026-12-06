package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

// patchFlags make git diff print what plain git prints, whatever the user
// configured: paths quoted, no colour, no external or text conversion tools,
// one algorithm, three lines of context, and no order file. It never
// refreshes the user's index, which git diff against the work tree otherwise
// rewrites whatever GIT_OPTIONAL_LOCKS says.
var patchFlags = []string{
	"-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false", "-c", "diff.autoRefreshIndex=false", "diff",
	"--no-color", "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", "--indent-heuristic",
	"-U3", "--inter-hunk-context=0", "--default-prefix", "--full-index", "-M", "-l1000",
	"-O/dev/null", "--no-relative", "--submodule=short",
}

// userGit finds the user's git once. On macOS the git on the PATH is a
// launcher that looks up the real one on every start, measured at 11 ms a
// call against 4 ms, so the launcher is asked once where git is.
var userGit = sync.OnceValues(func() (string, error) {
	found, err := exec.LookPath("git")
	if err != nil {
		return "", err
	}

	libexec, err := exec.CommandContext(context.Background(), found, "--exec-path").Output()
	if err != nil {
		return found, nil
	}

	direct := filepath.Join(strings.TrimSpace(string(libexec)), "git")

	if _, err := os.Stat(direct); err != nil {
		return found, nil
	}

	return direct, nil
})

// gitFailed is the user's git ending with an exit code other than 0.
type gitFailed struct {
	code int

	// said is what git printed to stderr.
	said string
}

func (e *gitFailed) Error() string {
	return fmt.Sprintf("git exited with %d: %s", e.code, e.said)
}

// ask runs the user's git in dir and returns what it printed. It is started
// directly, without the supervisor's watcher: one is made for nearly every
// call a client sends, and none starts anything that outlives it.
//
// It takes no optional locks, so a status never rewrites the user's index.
// What it writes goes only where env points it: a snapshot's own index and
// objects, or the work tree files a restore brings back. env is added to the
// server's own environment, and input is given to git on stdin.
func ask(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	path, err := userGit()
	if err != nil {
		return nil, err
	}

	cmd := exec.CommandContext(ctx, path, append([]string{"-c", "core.quotePath=off", "-c", "color.ui=false"}, args...)...)
	cmd.Dir = dir
	// These two change what git diff prints whatever the flags say.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIFF_OPTS=") || strings.HasPrefix(v, "GIT_EXTERNAL_DIFF=")
	})
	cmd.Env = append(append(cmd.Env, "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C"), env...)

	if input != nil {
		cmd.Stdin = bytes.NewReader(input)
	}

	var said bytes.Buffer

	cmd.Stderr = &said

	out, err := cmd.Output()
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && ctx.Err() == nil {
		return out, &gitFailed{code: exit.ExitCode(), said: string(bytes.TrimSpace(said.Bytes()))}
	}

	return out, err
}

// unresolved turns git's refusal to read a revision into the caller's
// mistake, saying what git said.
func unresolved(err error) error {
	if failed, ok := errors.AsType[*gitFailed](err); ok {
		return &api.Error{Code: api.CodeNotFound, Message: failed.said}
	}

	return err
}
