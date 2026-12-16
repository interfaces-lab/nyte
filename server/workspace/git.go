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
	if libexec, err := exec.CommandContext(context.Background(), found, "--exec-path").Output(); err == nil {
		direct := filepath.Join(strings.TrimSpace(string(libexec)), "git")
		if _, err := os.Stat(direct); err == nil {
			return direct, nil
		}
	}
	return found, nil
})

// Git is where git keeps the repository a folder is in.
type Git struct {
	// Dir is the folder's git directory, and Common the one shared by the
	// linked worktrees of its repository.
	Dir, Common string
	// Objects is the folder that holds the repository's objects.
	Objects string
	// Top is the top of the folder's work tree. It is empty in a bare
	// repository or a git directory, which have none.
	Top string
}

const gitsLimit = 1024

var gits struct {
	mu    sync.Mutex
	known map[string]knownGit
}

type knownGit struct {
	git   Git
	marks []bool
}

// GitOf asks the user's git where the repository that folder is in is kept.
// It is the zero Git when folder is in no repository. Git finds a repository
// by the .git in the folder or one above it, so an answer is kept, and given
// again without running git, while the folder and each .git stay where they
// were.
func GitOf(ctx context.Context, folder string) (Git, error) {
	_, err := os.Stat(folder)
	marks := []bool{err == nil}
	for dir := folder; ; dir = filepath.Dir(dir) {
		_, err = os.Lstat(filepath.Join(dir, ".git"))
		marks = append(marks, err == nil)
		if dir == filepath.Dir(dir) {
			break
		}
	}
	gits.mu.Lock()
	known, ok := gits.known[folder]
	gits.mu.Unlock()
	if ok && slices.Equal(known.marks, marks) {
		return known.git, nil
	}

	flags := []string{"rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--git-path", "objects"}
	out, err := ask(ctx, folder, nil, nil, append(flags, "--show-toplevel")...)
	if err != nil && ctx.Err() == nil {
		// A bare repository or a git directory has no work tree.
		out, err = ask(ctx, folder, nil, nil, flags...)
	}
	if ctx.Err() != nil {
		return Git{}, ctx.Err()
	}
	var g Git
	if lines := strings.Split(strings.TrimSuffix(string(out), "\n"), "\n"); err == nil && len(lines) >= 3 {
		g = Git{Dir: lines[0], Common: lines[1], Objects: lines[2]}
		if len(lines) == 4 {
			g.Top = lines[3]
		}
	}

	gits.mu.Lock()
	if gits.known == nil || len(gits.known) >= gitsLimit {
		gits.known = map[string]knownGit{}
	}
	gits.known[folder] = knownGit{git: g, marks: marks}
	gits.mu.Unlock()
	return g, nil
}

type gitError struct {
	code int
	said string
}

func (e *gitError) Error() string { return fmt.Sprintf("git exited with %d: %s", e.code, e.said) }

func withRepo[T any](ctx context.Context, w *Workspace, folder string, fn func(*repository) (T, error)) (T, error) {
	repo, release, err := w.repository(ctx, folder)
	if err != nil {
		var zero T
		return zero, err
	}
	defer release()
	return fn(repo)
}

func (r *repository) git(ctx context.Context, args ...string) ([]byte, error) {
	return ask(ctx, r.root, r.env, nil, args...)
}

func ask(ctx context.Context, dir string, env []string, input []byte, args ...string) ([]byte, error) {
	cmd, stderr, err := gitCommand(ctx, dir, env, input, args)
	if err != nil {
		return nil, err
	}
	out, err := cmd.Output()
	return out, exitError(ctx, err, stderr)
}

func askAtMost(ctx context.Context, dir string, env []string, input []byte, limit int64, args ...string) ([]byte, error) {
	reading, stop := context.WithCancel(ctx)
	defer stop()
	cmd, stderr, err := gitCommand(reading, dir, env, input, args)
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
	return out, exitError(ctx, errors.Join(readErr, cmd.Wait()), stderr)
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
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	return cmd, &stderr, nil
}

func exitError(ctx context.Context, err error, stderr *bytes.Buffer) error {
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && ctx.Err() == nil {
		return &gitError{code: exit.ExitCode(), said: string(bytes.TrimSpace(stderr.Bytes()))}
	}
	return err
}

func unresolved(err error) error {
	if failed, ok := errors.AsType[*gitError](err); ok {
		return &api.Error{Code: api.CodeNotFound, Message: failed.said}
	}
	return err
}
