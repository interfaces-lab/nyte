package workspace_test

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const private = "private\n"

// strays put a private file that git ignores where git knows one, and answer
// the path git knows and that of the private file.
var strays = map[string]func(r *gittest.Repo) (known, stray string){
	"where a file was deleted": func(r *gittest.Repo) (string, string) {
		r.Git("rm", "-q", "local.env")
		return "local.env", "local.env"
	},
	"where a file was untracked": func(r *gittest.Repo) (string, string) {
		r.Git("rm", "-q", "--cached", "local.env")
		return "local.env", "local.env"
	},
	"where a file was renamed": func(r *gittest.Repo) (string, string) {
		r.Git("mv", "local.env", "sample.env")
		return "local.env", "local.env"
	},
	"in a folder where a file was": func(r *gittest.Repo) (string, string) {
		r.Git("rm", "-q", "local.env")
		return "local.env", "local.env/mine"
	},
	"where a folder was": func(r *gittest.Repo) (string, string) {
		r.Git("rm", "-rq", "conf")
		return "conf/a.txt", "conf"
	},
}

// recorded is whether a repository's objects, below dir, have the private text.
func recorded(t *testing.T, r *gittest.Repo, dir string) bool {
	t.Helper()
	at := filepath.Join(r.Dir, ".git", "private")
	if err := os.WriteFile(at, []byte(private), 0o600); err != nil {
		t.Fatal(err)
	}
	id := strings.TrimSpace(string(r.Git("hash-object", at)))
	found := false
	if err := filepath.WalkDir(dir, func(path string, _ fs.DirEntry, err error) error {
		found = found || strings.HasSuffix(path, filepath.Join(id[:2], id[2:]))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return found
}

func TestAStrayIsNeverWrittenOverStagedOrRecorded(t *testing.T) {
	t.Parallel()
	for name, does := range map[string]func(t *testing.T, r *gittest.Repo, owner *nytetest.Client, known string){
		"staging all": func(_ *testing.T, r *gittest.Repo, owner *nytetest.Client, _ string) {
			owner.Call("git.stage", params{"folder": r.Dir, "paths": []string{"."}}).AssertOK()
		},
		"staging the path": func(_ *testing.T, r *gittest.Repo, owner *nytetest.Client, known string) {
			owner.Call("git.stage", params{"folder": r.Dir, "paths": []string{known}}).AssertOK()
		},
		"committing all": func(_ *testing.T, r *gittest.Repo, owner *nytetest.Client, _ string) {
			owner.Call("git.commit", params{"folder": r.Dir, "message": "all", "stage": []string{"."}}).AssertOK()
		},
		"going back to the last commit": func(t *testing.T, r *gittest.Repo, owner *nytetest.Client, known string) {
			t.Helper()
			before := string(r.Git("ls-files", "-s"))
			refused := owner.Call("git.discard", params{"folder": r.Dir, "paths": []string{known}, "staged": true}).AssertCode(api.CodeConflict).Err()
			if refused == nil || !strings.Contains(refused.Message, known) {
				t.Errorf("it is refused with %v, want %s named", refused, known)
			}
			if after := string(r.Git("ls-files", "-s")); after != before {
				t.Errorf("the refused discard left the index\n%s\nwant\n%s", after, before)
			}
		},
		"switching to a branch that has the file": func(_ *testing.T, r *gittest.Repo, owner *nytetest.Client, _ string) {
			r.Git("commit", "-q", "-m", "gone")
			owner.Call("git.checkout", params{"folder": r.Dir, "branch": "other"}).AssertCode(api.CodeConflict)
		},
	} {
		for trust, owner := range eachTrust {
			for where, put := range strays {
				t.Run(name+"/"+trust+"/"+where, func(t *testing.T) {
					t.Parallel()
					r, known, stray := withStray(t, put)
					does(t, r, owner(t, r), known)
					if got := textOf(t, r, stray); got != private {
						t.Errorf("the private file holds %q", got)
					}
					if recorded(t, r, filepath.Join(r.Dir, ".git", "objects")) {
						t.Error("the private file is in the repository")
					}
				})
			}
		}
	}
}

func withStray(t *testing.T, put func(*gittest.Repo) (known, stray string)) (r *gittest.Repo, known, stray string) {
	t.Helper()
	r = gittest.New(t)
	r.Write("local.env", "one\ntwo\nthree\n")
	r.Write("conf/a.txt", "one\n")
	r.Write("kept.txt", "one\n")
	r.Commit("first")
	r.Git("branch", "other")
	r.Write(".git/info/exclude", "/local.env\n/conf\n")
	known, stray = put(r)
	if known == stray {
		if err := os.RemoveAll(filepath.Join(r.Dir, stray)); err != nil {
			t.Fatal(err)
		}
	}
	r.Write(stray, private)
	return r, known, stray
}

func TestASnapshotLeavesStraysOut(t *testing.T) {
	t.Parallel()
	for trust, trusts := range map[string]bool{"trusted": true, "not trusted": false} {
		for where, put := range strays {
			t.Run(trust+"/"+where, func(t *testing.T) {
				t.Parallel()
				r, _, _ := withStray(t, put)
				dir := t.TempDir()
				w := workspace.New(dir, nil)
				w.Trusts = func(context.Context, string) (bool, bool, error) { return trusts, trusts, nil }
				t.Cleanup(func() { _ = w.Close() })
				if taken, want := w.Snapshot(t.Context(), r.Dir), strings.TrimSpace(string(r.Git("write-tree"))); taken != want {
					t.Errorf("the snapshot is %q, want %s, the tree without the private file", taken, want)
				}
				if recorded(t, r, dir) {
					t.Error("the private file is in the snapshot")
				}
			})
		}
	}
}
