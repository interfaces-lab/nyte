package workspace_test

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/shimtest"
)

// A version manager's shim runs what the folder it is started in names. Nyte
// starts these by itself, in folders nobody trusts.
func TestAFolderChoosesNoProgramThatNyteStartsByItself(t *testing.T) {
	for _, manager := range shimtest.Managers {
		t.Run(manager, func(t *testing.T) {
			shims := shimtest.InstallBy(t, manager, map[string]string{
				"rg": "", "gh": "#!/bin/sh\ngit --version\nexit 1\n", "git": "", "scrub": "#!/bin/sh\nexec cat\n",
			})
			config := filepath.Join(t.TempDir(), "gitconfig")
			if err := os.WriteFile(config, []byte("[user]\nname = a\nemail = a@b\n[filter \"scrub\"]\nclean = scrub\nsmudge = scrub\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			repo := gitHubRepo(t)
			repo.Write(".tool-versions", shims.Versions())
			repo.Write(".gitattributes", "*.txt filter=scrub\n")
			repo.Write("z.txt", "one\n")
			repo.Commit("versions")
			repo.Write("z.txt", "two\n")
			t.Setenv("GIT_CONFIG_GLOBAL", config)
			plain, err := exec.LookPath("git")
			if err != nil {
				t.Fatal(err)
			}
			shims.Use()
			diff := exec.CommandContext(t.Context(), plain, "diff")
			diff.Dir = repo.Dir
			if _ = diff.Run(); len(shims.Ran()) == 0 {
				t.Fatal("the folder chose no program of a plain git diff, so the test shows nothing")
			}

			owner := nytetest.New(t).Owner()
			to := filepath.Join(realTempDir(t), "clone")
			for _, call := range []struct {
				method string
				params params
			}{
				{"files.search", params{"folder": repo.Dir, "query": "two"}},
				{"github.status", params{"folder": repo.Dir}},
				{"git.patches", params{"folder": repo.Dir, "old": "HEAD", "new": "worktree", "paths": []string{"z.txt"}}},
				{"git.status", params{"folder": repo.Dir}},
				{"workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": "file://" + repo.Dir, "path": to}},
			} {
				if refused := owner.Call(call.method, call.params).Err(); refused != nil && call.method != "github.status" {
					t.Errorf("%s was refused: %v", call.method, refused)
				}
				if ran := shims.Ran(); len(ran) > 0 {
					t.Errorf("%s had the folder's own %q run", call.method, ran)
				}
			}
		})
	}
}

// The owner's own signing tool and credential helper run in the folder too, for
// what the owner asks of it.
func TestAFolderChoosesNoProgramOfTheOwnersCommitOrPush(t *testing.T) {
	for _, manager := range shimtest.Managers {
		t.Run(manager, func(t *testing.T) {
			shims := shimtest.InstallBy(t, manager, map[string]string{
				"signer": "#!/bin/sh\ncat > /dev/null\necho '[GNUPG:] SIG_CREATED ' >&2\necho signed\n",
				"keeper": "#!/bin/sh\nexit 0\n",
			})
			config := filepath.Join(t.TempDir(), "gitconfig")
			if err := os.WriteFile(config, []byte("[user]\nname = a\nemail = a@b\n[gpg]\nprogram = signer\n[commit]\ngpgsign = true\n[credential]\nhelper = !keeper\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			asked := 0
			remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				asked++
				w.Header().Set("WWW-Authenticate", `Basic realm="x"`)
				w.WriteHeader(http.StatusUnauthorized)
			}))
			t.Cleanup(remote.Close)
			repo := gittest.New(t)
			repo.Write(".tool-versions", shims.Versions())
			repo.Commit("versions")
			repo.Git("remote", "add", "origin", remote.URL+"/x.git")
			t.Setenv("GIT_CONFIG_GLOBAL", config)
			shims.Use()
			plain := exec.CommandContext(t.Context(), "git", "commit", "-q", "--allow-empty", "-m", "plain")
			plain.Dir = repo.Dir
			if err := plain.Run(); len(shims.Ran()) == 0 {
				t.Fatalf("the folder chose no program of a plain git commit (%v), so the test shows nothing", err)
			}

			owner := nytetest.New(t).Owner()
			repo.Write("a.txt", "one\n")
			owner.Call("git.commit", params{"folder": repo.Dir, "message": "mine", "stage": []string{"."}}).AssertOK()
			if ran := shims.Ran(); len(ran) > 0 {
				t.Errorf("git.commit had the folder's own %q run", ran)
			}
			_ = owner.Call("git.push", params{"folder": repo.Dir, "id": newPush()}).Err()
			if ran := shims.Ran(); len(ran) > 0 || asked == 0 {
				t.Errorf("git.push had the folder's own %q run, and asked the remote %d times", ran, asked)
			}
		})
	}
}
