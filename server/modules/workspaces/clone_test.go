package workspaces_test

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func missing(t *testing.T, paths ...string) {
	t.Helper()

	for _, path := range paths {
		if _, err := os.Lstat(path); err == nil {
			t.Errorf("%s is still there", path)
		}
	}
}

func TestACloneIsAddedToTheWorkspacesAndAResendClonesNothing(t *testing.T) {
	t.Parallel()

	source := gittest.New(t)
	source.Write("read.me", "hello\n")
	source.Commit("start")
	owner := nytetest.New(t).Owner()
	path := filepath.Join(folder(t), "code", "app")
	asked := params{"id": nytetest.NewID("workspace"), "url": "file://" + source.Dir, "path": path, "name": "App"}

	cloning := owner.Watch("workspaces.clone", asked)
	cloning.Until(func(event *nytetest.JSON) bool {
		step := event.Decode[struct {
			Phase   string `json:"phase"`
			Percent *int   `json:"percent"`
		}]("")
		return step.Phase == "Receiving objects" && step.Percent != nil && *step.Percent == 100
	})
	if got := cloning.End().Decode[workspace](""); got.Path != path || got.Name != "App" || !got.Git {
		t.Errorf("the clone answered %+v, want App at %s in git", got, path)
	}
	if text, err := os.ReadFile(filepath.Join(path, "read.me")); err != nil || string(text) != "hello\n" {
		t.Errorf("read.me in the clone reads %q, %v", text, err)
	}

	mark := filepath.Join(path, "mine")
	if err := os.WriteFile(mark, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	owner.Call("workspaces.clone", asked).JSON().Equals("path", path)
	if _, err := os.Stat(mark); err != nil {
		t.Errorf("a resend changed the clone: %v", err)
	}
	asked["path"] = path + "2"
	owner.Call("workspaces.clone", asked).AssertCode(api.CodeConflict)
	missing(t, path+"2")
}

func TestACloneGoesIntoAnEmptyFolderAndLeavesAnyOtherAlone(t *testing.T) {
	t.Parallel()

	source := gittest.New(t)
	source.Commit("start")
	owner := nytetest.New(t).Owner()
	empty, full := folder(t), folder(t)
	mine := filepath.Join(full, "mine")
	if err := os.WriteFile(mine, []byte("mine"), 0o600); err != nil {
		t.Fatal(err)
	}
	clone := func(url, path string) *nytetest.Result {
		return owner.Call("workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": url, "path": path})
	}

	clone(source.Dir, full).AssertCode(api.CodeConflict)
	clone(source.Dir, mine).AssertCode(api.CodeConflict)
	if text, err := os.ReadFile(mine); err != nil || string(text) != "mine" {
		t.Errorf("the file that was there reads %q, %v", text, err)
	}
	clone(filepath.Join(source.Dir, "gone"), empty).AssertCode(api.CodeConflict)
	if left, err := os.ReadDir(empty); err != nil || len(left) != 0 {
		t.Errorf("after a clone that failed the empty folder holds %v, %v; want it there and empty", left, err)
	}
	clone(source.Dir, empty).AssertOK()

	for _, url := range []string{"", " ", "--upload-pack=touch /tmp/x"} {
		clone(url, filepath.Join(folder(t), "x")).AssertCode(api.CodeBadRequest)
	}
}

func TestACloneThatFailsSaysWhyWithoutCredentialsAndLeavesNothing(t *testing.T) {
	t.Parallel()

	host := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(host.Close)
	owner := nytetest.New(t).Owner()
	top := folder(t)
	url := strings.Replace(host.URL, "://", "://ada:s3cret@", 1) + "/o/r.git"

	refused := owner.Call("workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": url, "path": filepath.Join(top, "a", "b")})
	refused.AssertCode(api.CodeConflict)
	if said := refused.Err().Message; !strings.Contains(said, "not found") || strings.Contains(said, "s3cret") || strings.Contains(said, "Cloning into") {
		t.Errorf("the clone was refused with %q, want git's reason alone, without the password", said)
	}
	missing(t, filepath.Join(top, "a"))
}

func TestACanceledCloneEndsGitAndLeavesNothing(t *testing.T) {
	t.Parallel()

	reached, ended := make(chan struct{}), make(chan struct{})
	host := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		close(reached)
		<-r.Context().Done()
		close(ended)
	}))
	t.Cleanup(host.Close)
	owner := nytetest.New(t).Owner()
	top := folder(t)

	cloning := owner.Watch("workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": host.URL + "/o/r.git", "path": filepath.Join(top, "a", "b")})
	<-reached
	stop(cloning)
	<-ended
	// The call answers its client at once and cleans up behind it, and the next one of the path waits for that.
	source := gittest.New(t)
	source.Commit("start")
	owner.Call("workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": source.Dir, "path": filepath.Join(top, "a", "b")}).AssertOK()
	if err := filepath.WalkDir(top, func(path string, _ fs.DirEntry, err error) error {
		if strings.HasSuffix(path, ".lock") {
			t.Errorf("%s was left behind", path)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

func TestACloneOverSSHKeepsTheOwnersCommandAndNeverPrompts(t *testing.T) {
	bin := folder(t)
	told := filepath.Join(bin, "told")
	program := filepath.Join(bin, "ssh")
	if err := os.WriteFile(program, []byte("#!/bin/sh\necho \"$@\" >> '"+told+"'\necho 'Permission denied (publickey).' >&2\nexit 255\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_SSH_COMMAND", program+" -i mine")

	refused := nytetest.New(t).Owner().Call("workspaces.clone", params{"id": nytetest.NewID("workspace"), "url": "git@host.invalid:o/r.git", "path": filepath.Join(folder(t), "r")})
	refused.AssertCode(api.CodeConflict)
	if said := refused.Err().Message; !strings.Contains(said, "Permission denied (publickey).") {
		t.Errorf("the clone was refused with %q, want ssh's reason", said)
	}
	if args, err := os.ReadFile(told); err != nil || !strings.Contains(string(args), "-i mine -o BatchMode=yes") {
		t.Errorf("ssh was started with %q, %v", args, err)
	}
}
