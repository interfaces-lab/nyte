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

var patchFlags = []string{
	"-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false", "-c", "diff.autoRefreshIndex=false", "diff",
	"--no-color", "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", "--indent-heuristic",
	"-U3", "--inter-hunk-context=0", "--default-prefix", "--full-index", "-M", "-l1000",
	"-O/dev/null", "--no-relative", "--submodule=short",
}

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

type gitError struct {
	code int

	said string
}

func (e *gitError) Error() string {
	return fmt.Sprintf("git exited with %d: %s", e.code, e.said)
}

func ask(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	path, err := userGit()
	if err != nil {
		return nil, err
	}

	cmd := exec.CommandContext(ctx, path, append([]string{"-c", "core.quotePath=off", "-c", "color.ui=false"}, args...)...)
	cmd.Dir = dir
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
		return out, &gitError{code: exit.ExitCode(), said: string(bytes.TrimSpace(said.Bytes()))}
	}

	return out, err
}

func unresolved(err error) error {
	if failed, ok := errors.AsType[*gitError](err); ok {
		return &api.Error{Code: api.CodeNotFound, Message: failed.said}
	}

	return err
}
