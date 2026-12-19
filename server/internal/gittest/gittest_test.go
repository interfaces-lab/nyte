package gittest_test

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

func TestNewIgnoresInheritedGitEnv(t *testing.T) {
	t.Setenv("GIT_DIR", filepath.Join(t.TempDir(), "leaked.git"))
	t.Setenv("GIT_WORK_TREE", t.TempDir())

	repo := gittest.New(t)
	repo.Write("a.txt", "hello\n")
	repo.Commit("initial")

	if got := strings.TrimSpace(string(repo.Git("rev-parse", "--show-toplevel"))); got != repo.Dir {
		t.Fatalf("git toplevel = %q, want %q", got, repo.Dir)
	}
}
