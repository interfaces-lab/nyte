package workspace_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// lose removes objects of a repository, as a partial clone doesn't have them.
func lose(t *testing.T, repo *gittest.Repo, revs ...string) {
	t.Helper()
	for _, rev := range revs {
		id := head(repo, rev)
		if err := os.Remove(filepath.Join(repo.Dir, ".git", "objects", id[:2], id[2:])); err != nil {
			t.Fatal(err)
		}
	}
}

func TestReadingARepositoryStartsNoProgramItNames(t *testing.T) {
	t.Parallel()
	partial := func(url string, config ...string) func(*testing.T, *gittest.Repo, string) {
		return func(t *testing.T, repo *gittest.Repo, run string) {
			t.Helper()
			lose(t, repo, "HEAD:a.txt")
			all := append([]string{"core.repositoryformatversion", "1", "extensions.partialClone", "origin", "remote.origin.promisor", "true", "remote.origin.url", url}, config...)
			for i := 0; i < len(all); i += 2 {
				repo.Git("config", all[i], strings.ReplaceAll(all[i+1], "RUN", run))
			}
		}
	}
	for _, row := range []struct {
		name string
		make func(t *testing.T, repo *gittest.Repo, run string)
		// plain is a git command that does start it.
		plain []string
	}{
		{"fsmonitor", func(_ *testing.T, repo *gittest.Repo, run string) {
			repo.Git("config", "core.fsmonitor", run+"; false")
		}, []string{"status"}},
		{"the fsmonitor of a submodule", func(t *testing.T, repo *gittest.Repo, run string) {
			t.Helper()
			repo.Git("init", "-q", "mod")
			mod := gittest.At(t, filepath.Join(repo.Dir, "mod"))
			mod.Write("b.txt", "one\n")
			mod.Commit("start")
			repo.Git("add", "mod")
			mod.Git("config", "core.fsmonitor", run+"; false")
		}, []string{"status"}},
		{"a hook", func(t *testing.T, repo *gittest.Repo, run string) {
			t.Helper()
			repo.Write(".git/hooks/post-index-change", "#!/bin/sh\n"+run+"\n")
			if err := os.Chmod(filepath.Join(repo.Dir, ".git", "hooks", "post-index-change"), 0o755); err != nil {
				t.Fatal(err)
			}
		}, []string{"update-index", "--force-write-index"}},
		{"external diffs", func(_ *testing.T, repo *gittest.Repo, run string) {
			repo.Git("config", "diff.external", run+"; true")
			repo.Git("config", "diff.own.command", run+"; true")
		}, []string{"diff"}},
		{"textconv", func(_ *testing.T, repo *gittest.Repo, run string) {
			repo.Git("config", "diff.own.textconv", run+"; cat")
		}, []string{"blame", "a.txt"}},
		{"the check of a signature", func(t *testing.T, repo *gittest.Repo, run string) {
			t.Helper()
			program := filepath.Join(repo.Dir, ".git", "gpg")
			if err := os.WriteFile(program, []byte("#!/bin/sh\n"+run+"\n"), 0o755); err != nil {
				t.Fatal(err)
			}
			repo.Git("config", "log.showSignature", "true")
			repo.Git("config", "gpg.program", program)
			fields, message, _ := strings.Cut(string(repo.Git("cat-file", "commit", "HEAD")), "\n\n")
			signed := filepath.Join(repo.Dir, ".git", "signed")
			if err := os.WriteFile(signed, []byte(fields+"\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n"+message), 0o600); err != nil {
				t.Fatal(err)
			}
			repo.Git("update-ref", "HEAD", strings.TrimSpace(string(repo.Git("hash-object", "-t", "commit", "-w", signed))))
		}, []string{"log"}},
		{"the upload-pack of a partial clone", partial(".", "remote.origin.uploadpack", "RUN; git-upload-pack"), []string{"diff", "HEAD"}},
		{"the ssh of a partial clone", partial("ssh://nowhere.invalid/x", "core.sshCommand", "RUN; false"), []string{"diff", "HEAD"}},
	} {
		t.Run(row.name, func(t *testing.T) {
			t.Parallel()
			repo := gittest.New(t)
			repo.Write(".gitattributes", "*.txt diff=own\n")
			repo.Write("a.txt", "one\n")
			repo.Write("kept.txt", "one\n")
			repo.Commit("start")
			repo.Write("a.txt", "one\ntwo\n")
			repo.Commit("more")
			mark := filepath.Join(realTempDir(t), "ran")
			row.make(t, repo, "touch "+mark)
			repo.Write("a.txt", "one\ntwo\nthree\n")
			repo.Write("new.txt", "new\n")
			// A file the index lost and the folder has makes git.patches write an index.
			repo.Git("rm", "-q", "--cached", "kept.txt")
			ran := func() bool {
				_, err := os.Stat(mark)
				if err := os.Remove(mark); err != nil && !errors.Is(err, os.ErrNotExist) {
					t.Fatal(err)
				}
				return err == nil
			}
			ran()
			_, _ = repo.Try(row.plain...)
			if !ran() {
				t.Fatalf("git %s didn't start it either", strings.Join(row.plain, " "))
			}

			owner := nytetest.New(t).Owner()
			in := func(more params) params {
				more["folder"] = repo.Dir
				return more
			}
			for _, call := range []struct {
				method string
				params params
			}{
				{"git.status", in(params{})},
				{"git.refs", in(params{})},
				{"git.log", in(params{})},
				{"git.changes", in(params{"old": "HEAD", "new": "worktree"})},
				{"git.changes", in(params{"old": "index", "new": "worktree"})},
				{"git.patches", in(params{"old": "HEAD", "new": "worktree", "paths": []string{"a.txt", "kept.txt", "new.txt"}})},
				{"git.file", in(params{"old": "HEAD", "new": "worktree", "path": "a.txt"})},
				{"git.blame", in(params{"path": "a.txt"})},
				{"files.list", in(params{})},
			} {
				_ = owner.Call(call.method, call.params).Err()
				if ran() {
					t.Errorf("%s started it", call.method)
				}
			}
			files := workspace.New(t.TempDir(), nil)
			t.Cleanup(func() { _ = files.Close() })
			files.Snapshot(t.Context(), repo.Dir)
			files.Keep(t.Context(), repo.Dir, filepath.Join(repo.Dir, "a.txt"), []byte("four\n"))
			if ran() {
				t.Error("a snapshot started it")
			}
		})
	}
}

func TestAPartialCloneFetchesWhatAComparisonOfTwoRevisionsNeeds(t *testing.T) {
	t.Parallel()
	from := gittest.New(t)
	from.Git("config", "uploadpack.allowFilter", "true")
	from.Git("config", "uploadpack.allowAnySHA1InWant", "true")
	for _, text := range []string{"one\n", "two\n", "three\n"} {
		from.Write("a.txt", text)
		from.Commit("more")
	}
	repo := gittest.At(t, realTempDir(t))
	repo.Git("clone", "-q", "--filter=blob:none", "file://"+from.Dir, ".")
	repo.Write("a.txt", "four\n")
	owner := nytetest.New(t).Owner()
	// The remote is a folder here, which only a trusted repository reaches.
	owner.Call("workspace.trust", params{"folder": repo.Dir, "trusted": true}).AssertOK()
	for _, sides := range [][2]string{{"HEAD", "worktree"}, {"HEAD~2", "HEAD~1"}, {"HEAD~2", "worktree"}} {
		got := owner.Call("git.patches", params{"folder": repo.Dir, "old": sides[0], "new": sides[1], "paths": []string{"a.txt"}}).AssertOK()
		if patch := got.String("patches.0.patch"); !strings.Contains(patch, "@@") {
			t.Errorf("%s against %s has the patch %q", sides[0], sides[1], patch)
		}
	}
}
