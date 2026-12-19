// Package gittest makes git repositories for tests. Git runs with the
// owner's environment and config shut out, so a test sees the same git on
// every machine.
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

// Repo is a git repository for a test, rooted at Dir.
type Repo struct {
	// Dir is the repository's folder. New resolves its symbolic links, so it
	// matches the paths git reports.
	Dir string

	tb   testing.TB
	home string
	env  []string
}

// New runs git init in a temporary folder and returns the repository, on
// branch main with no commits.
func New(tb testing.TB) *Repo {
	tb.Helper()
	dir, err := filepath.EvalSymlinks(tb.TempDir())
	if err != nil {
		tb.Fatal(err)
	}
	r := At(tb, dir)
	r.Git("init", "-q", "-b", "main")
	return r
}

// At returns a Repo for dir, a folder that already exists. It runs nothing,
// so dir can be a repository already or become one through Git.
func At(tb testing.TB, dir string) *Repo {
	tb.Helper()
	return &Repo{Dir: dir, tb: tb, home: tb.TempDir()}
}

// With returns a copy of r whose git commands also get env, given as
// KEY=value entries. r is left as it is.
func (r *Repo) With(env ...string) *Repo {
	with := *r
	with.env = append(slices.Clone(r.env), env...)
	return &with
}

// Git runs git with args in r.Dir, as Try does, and returns its standard
// output. It fails the test when git fails.
func (r *Repo) Git(args ...string) []byte {
	r.tb.Helper()
	out, err := r.Try(args...)
	if err != nil {
		r.tb.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return out
}

// Try runs git with args in r.Dir and returns its standard output. Git gets
// a home of its own, no system or global config, a fixed author and
// committer, and the C locale. When git fails, Try returns its standard
// output and standard error together with the error.
func (r *Repo) Try(args ...string) ([]byte, error) {
	cmd := exec.CommandContext(r.tb.Context(), "git", args...)
	cmd.Dir = r.Dir
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_") || strings.HasPrefix(v, "HOME=") || strings.HasPrefix(v, "XDG_CONFIG_HOME=")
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

// Write writes content to path, relative to r.Dir, making the folders above
// it. It fails the test when it can't.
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

// Commit stages every change in r.Dir and commits it with message. It
// commits even when nothing changed.
func (r *Repo) Commit(message string) {
	r.tb.Helper()
	r.Git("add", "-A")
	r.Git("commit", "-q", "--allow-empty", "-m", message)
}
