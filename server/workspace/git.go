package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

var patchFlags = []string{
	"-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false", "-c", "diff.autoRefreshIndex=false",
	"diff", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", "--indent-heuristic",
	"-U3", "--inter-hunk-context=0", "--default-prefix", "--full-index", "-M", "-l1000", "-O/dev/null", "--no-relative", "--submodule=short",
}

var userGit = sync.OnceValues(func() (string, error) {
	found, err := exec.LookPath("git")
	if err != nil {
		return "", err
	}
	if libexec, execErr := exec.CommandContext(context.Background(), found, "--exec-path").Output(); execErr == nil {
		direct := filepath.Join(strings.TrimSpace(string(libexec)), "git")
		if _, statErr := os.Stat(direct); statErr == nil {
			return direct, nil
		}
	}
	return found, nil
})

type gitError struct {
	code int
	said string
}

func (e *gitError) Error() string { return fmt.Sprintf("git exited with %d: %s", e.code, e.said) }

func withRepo[T any](ctx context.Context, w *Workspace, folder string, fn func(*repository) (T, error)) (T, error) {
	repo, letGo, err := w.repository(ctx, folder)
	if err != nil {
		var zero T
		return zero, err
	}
	defer letGo()
	return fn(repo)
}

func (r *repository) git(ctx context.Context, args ...string) ([]byte, error) {
	return ask(ctx, r.root, r.env, nil, args...)
}

func ask(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	cmd, said, err := gitCommand(ctx, dir, env, input, args)
	if err != nil {
		return nil, err
	}
	out, err := cmd.Output()
	return out, exitError(ctx, err, said)
}

func askAtMost(ctx context.Context, dir string, env []string, input []byte, limit int64, args ...string) ([]byte, error) {
	reading, stop := context.WithCancel(ctx)
	defer stop()
	cmd, said, err := gitCommand(reading, dir, env, input, args)
	if err != nil {
		return nil, err
	}
	printed, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	out, readErr := io.ReadAll(io.LimitReader(printed, limit))
	if int64(len(out)) == limit {
		stop()
		_ = cmd.Wait()
		return out, nil
	}
	return out, exitError(ctx, errors.Join(readErr, cmd.Wait()), said)
}

func gitCommand(ctx context.Context, dir string, env []string, input []byte, args []string) (*exec.Cmd, *bytes.Buffer, error) {
	path, err := userGit()
	if err != nil {
		return nil, nil, err
	}
	cmd := exec.CommandContext(ctx, path, append([]string{"-c", "core.quotePath=off", "-c", "color.ui=false"}, args...)...)
	cmd.Dir = dir
	base := slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIFF_OPTS=") || strings.HasPrefix(v, "GIT_EXTERNAL_DIFF=")
	})
	cmd.Env = append(append(base, "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C"), env...)
	if input != nil {
		cmd.Stdin = bytes.NewReader(input)
	}
	var said bytes.Buffer
	cmd.Stderr = &said
	return cmd, &said, nil
}

func exitError(ctx context.Context, err error, said *bytes.Buffer) error {
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && ctx.Err() == nil {
		return &gitError{code: exit.ExitCode(), said: string(bytes.TrimSpace(said.Bytes()))}
	}
	return err
}

func unresolved(err error) error {
	if failed, ok := errors.AsType[*gitError](err); ok {
		return &api.Error{Code: api.CodeNotFound, Message: failed.said}
	}
	return err
}
