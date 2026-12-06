// Package gittest runs the real git for tests that compare this server's
// answers with git's.
//
// Every command runs with the user's and the system's configuration turned
// off, so a test sees the same git on every machine.
package gittest

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Repo is a repository a test may run git in.
type Repo struct {
	Dir string

	tb   testing.TB
	home string
	env  []string
}

// New makes an empty repository in a temporary folder, with main as its
// first branch.
func New(tb testing.TB) *Repo {
	tb.Helper()

	dir, err := filepath.EvalSymlinks(tb.TempDir())
	if err != nil {
		tb.Fatal(err)
	}

	r := &Repo{Dir: dir, tb: tb, home: tb.TempDir()}
	r.Git("init", "-q", "-b", "main")

	return r
}

// At runs git in a folder that already holds a repository, such as a clone
// or a linked work tree a test made.
func At(tb testing.TB, dir string) *Repo {
	tb.Helper()

	return &Repo{Dir: dir, tb: tb, home: tb.TempDir()}
}

// With returns the repository with variables added to every command's
// environment, such as a fixed GIT_COMMITTER_DATE. They win over the ones
// this package sets.
func (r *Repo) With(env ...string) *Repo {
	with := *r
	with.env = append(slices.Clone(r.env), env...)

	return &with
}

// Git runs git in the repository and returns what it printed. The test
// fails when git does.
func (r *Repo) Git(args ...string) []byte {
	r.tb.Helper()

	out, err := r.Try(args...)
	if err != nil {
		r.tb.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}

	return out
}

// Try runs git and returns what it printed to stdout, with the error when it
// failed. What it printed to stderr is in the error's output then.
func (r *Repo) Try(args ...string) ([]byte, error) {
	cmd := exec.CommandContext(r.tb.Context(), "git", args...)
	cmd.Dir = r.Dir

	// These two change what git diff prints even with configuration off.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIFF_OPTS=") || strings.HasPrefix(v, "GIT_EXTERNAL_DIFF=")
	})
	cmd.Env = append(cmd.Env,
		"HOME="+r.home,
		"GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL="+os.DevNull,
		"GIT_OPTIONAL_LOCKS=0",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_AUTHOR_NAME=Ada",
		"GIT_AUTHOR_EMAIL=ada@example.com",
		"GIT_COMMITTER_NAME=Ada",
		"GIT_COMMITTER_EMAIL=ada@example.com",
		"LC_ALL=C",
	)
	cmd.Env = append(cmd.Env, r.env...)

	var stdout, stderr bytes.Buffer

	cmd.Stdout, cmd.Stderr = &stdout, &stderr

	if err := cmd.Run(); err != nil {
		return append(stdout.Bytes(), stderr.Bytes()...), err
	}

	return stdout.Bytes(), nil
}

// Write puts a file in the work tree, making its folders.
func (r *Repo) Write(path, content string) {
	r.tb.Helper()

	full := filepath.Join(r.Dir, path)

	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		r.tb.Fatal(err)
	}

	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		r.tb.Fatal(err)
	}
}

// Commit stages everything and commits it.
func (r *Repo) Commit(message string) {
	r.tb.Helper()

	r.Git("add", "-A")
	r.Git("commit", "-q", "--allow-empty", "-m", message)
}
