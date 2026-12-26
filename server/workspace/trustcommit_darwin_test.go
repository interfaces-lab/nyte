package workspace_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type checkedCommit struct {
	Folder string   `json:"folder"`
	Commit []string `json:"commit"`
	Push   []string `json:"push"`
	State  string   `json:"state"`
}

// hooked is a repository with a commit, a change and a hook that notes it ran.
func hooked(t *testing.T) (r *gittest.Repo, ran string) {
	t.Helper()
	r = gittest.New(t)
	r.Write(".gitattributes", "*.own filter=own\n")
	r.Write("a.txt", "one\n")
	r.Commit("first")
	r.Write("a.txt", "two\n")
	ran = filepath.Join(realTempDir(t), "ran")
	hook(t, filepath.Join(r.Dir, ".git", "hooks", "pre-commit"), "echo ran >> '"+ran+"'\n")
	return r, ran
}

func TestACheckedCommitNamesWhatWaitsForTrustAndTheFolder(t *testing.T) {
	t.Parallel()
	r, ran := hooked(t)
	hook(t, filepath.Join(r.Dir, ".git", "hooks", "post-checkout"), "exit 0\n")
	hook(t, filepath.Join(r.Dir, ".git", "hooks", "pre-push"), "exit 0\n")
	r.Git("config", "filter.own.clean", "cat")
	r.Git("remote", "add", "origin", "https://example.com/x.git")
	r.Write("sub/b.txt", "b\n")
	owner := nytetest.New(t).Owner()
	check := func(more params) checkedCommit {
		more["folder"] = filepath.Join(r.Dir, "sub")
		return owner.Call("git.check_commit", more).Decode[checkedCommit]("")
	}

	for name, c := range map[string]struct {
		asked        params
		commit, push []string
	}{
		"what is staged":     {params{}, []string{"filter own", "hook pre-commit"}, nil},
		"with files to take": {params{"stage": []string{"."}}, []string{"filter own", "hook pre-commit"}, nil},
		"with a push":        {params{"push": true}, []string{"filter own", "hook pre-commit"}, []string{"hook pre-push"}},
	} {
		if got := check(c.asked); got.Folder != r.Dir || !slices.Equal(got.Commit, c.commit) || !slices.Equal(got.Push, c.push) || got.State == "" {
			t.Errorf("%s: it answers %+v, want %q and %q in %s", name, got, c.commit, c.push, r.Dir)
		}
	}

	r.Git("config", "gpg.program", "cat")
	if got := check(params{}); slices.Contains(got.Commit, "program gpg.program") {
		t.Errorf("a commit that isn't signed names %q", got.Commit)
	}
	r.Git("config", "commit.gpgsign", "true")
	if got := check(params{}); !slices.Contains(got.Commit, "program gpg.program") {
		t.Errorf("a signed commit names %q, want the program that signs too", got.Commit)
	}

	trusted(owner, r)
	if got := check(params{"stage": []string{"."}, "push": true}); got.Folder != "" || len(got.Commit)+len(got.Push) > 0 {
		t.Errorf("in a trusted folder it answers %+v, want nothing that waits", got)
	}
	if lines(t, ran) != 0 || porcelain(r) != " M a.txt\n?? sub/b.txt\n" {
		t.Errorf("asking ran the hook or changed the index:\n%s", porcelain(r))
	}
}

func TestACommitThatCanNotBeReadIsNotChecked(t *testing.T) {
	t.Parallel()
	for name, setUp := range map[string]func(t *testing.T, r *gittest.Repo){
		"a command with a variable":   func(_ *testing.T, r *gittest.Repo) { r.Git("config", "filter.own.clean", "$TOOLS/clean") },
		"a command in another folder": func(_ *testing.T, r *gittest.Repo) { r.Git("config", "filter.own.clean", "cd tools; cat") },
		"a command in a command":      func(_ *testing.T, r *gittest.Repo) { r.Git("config", "filter.own.clean", "sh -c 'cat x'") },
		"a command that isn't there":  func(_ *testing.T, r *gittest.Repo) { r.Git("config", "filter.own.clean", "./gone") },
		"a hook's command":            func(_ *testing.T, r *gittest.Repo) { r.Git("config", "hook.lint.command", "`cat x`") },
		"a hook that may not be read": func(t *testing.T, r *gittest.Repo) {
			t.Helper()
			if err := os.Chmod(filepath.Join(r.Dir, ".git", "hooks", "pre-commit"), 0o111); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r, _ := hooked(t)
			setUp(t, r)
			refused := nytetest.New(t).Owner().Call("git.check_commit", params{"folder": r.Dir, "stage": []string{"."}}).AssertCode(api.CodeConflict).Err()
			if refused == nil || !strings.Contains(refused.Message, "can't tell what") {
				t.Errorf("it answers %v", refused)
			}
		})
	}
}

func TestACommitThatWouldRunWhatTheStateLacksIsNotChecked(t *testing.T) {
	t.Parallel()
	config := func(settings ...string) func(*testing.T, *gittest.Repo) {
		return func(_ *testing.T, r *gittest.Repo) {
			for i := 0; i < len(settings); i += 2 {
				r.Git("config", settings[i], settings[i+1])
			}
		}
	}
	for name, c := range map[string]struct {
		setUp        func(t *testing.T, r *gittest.Repo)
		commit, push bool
	}{
		"nothing more":                  {config(), true, true},
		"settings that start nothing":   {config("core.pager", "less", "branch.main.vscode-merge-base", "origin/main", "pull.rebase", "true"), true, true},
		"fsmonitor":                     {config("core.fsmonitor", "./watch.sh"), false, false},
		"a setting nobody knows":        {config("gc.recentObjectsHook", "./recent.sh"), false, false},
		"an ssh command":                {config("core.sshCommand", "./ssh.sh"), true, false},
		"a credential helper":           {config("credential.helper", "!./keys.sh"), true, false},
		"a remote on this machine":      {config("remote.origin.url", "/nowhere/x.git"), true, false},
		"a push to this machine":        {config("remote.origin.pushurl", "/nowhere/x.git"), true, false},
		"an ssh command and lazy blobs": {config("core.sshCommand", "./ssh.sh", "remote.origin.promisor", "true"), false, false},
		"a submodule": {func(t *testing.T, r *gittest.Repo) {
			t.Helper()
			inner := gittest.New(t)
			inner.Write("b.txt", "one\n")
			inner.Commit("inside")
			r.Git("-c", "protocol.file.allow=always", "submodule", "add", "-q", inner.Dir, "mod")
		}, false, false},
		"a repository among the files": {func(_ *testing.T, r *gittest.Repo) {
			r.Git("init", "-q", filepath.Join(r.Dir, "nested"))
			r.Git("-C", filepath.Join(r.Dir, "nested"), "commit", "-q", "--allow-empty", "-m", "inside")
		}, false, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r, ran := hooked(t)
			r.Git("remote", "add", "origin", "https://example.com/x.git")
			c.setUp(t, r)
			owner := nytetest.New(t).Owner()
			for push, offered := range map[bool]bool{false: c.commit, true: c.push} {
				in := params{"folder": r.Dir, "stage": []string{"."}, "push": push}
				if err := owner.Call("git.check_commit", in).Err(); (err == nil) != offered || err != nil && err.Code != api.CodeConflict {
					t.Errorf("with push %t the check answers %v, want it to pass: %t", push, err, offered)
				}
			}
			refused := owner.Call("git.commit", params{"folder": r.Dir, "message": "second", "stage": []string{"."}}).AssertCode(api.CodeConflict).Err()
			if refused == nil || !strings.Contains(refused.Message, "Trust this folder first. Git would use the hook pre-commit") || lines(t, ran) != 0 {
				t.Errorf("the commit is refused with %v", refused)
			}
		})
	}
}

func TestACheckedCommitNamesADeniedSubmodule(t *testing.T) {
	t.Parallel()
	r, _ := hooked(t)
	inner := gittest.New(t)
	inner.Write("b.txt", "one\n")
	inner.Commit("inside")
	r.Git("-c", "protocol.file.allow=always", "submodule", "add", "-q", inner.Dir, "mod")
	sub := gittest.At(t, filepath.Join(r.Dir, "mod"))
	sub.Write("b.txt", "two\n")
	hook(t, filepath.Join(r.Dir, ".git", "modules", "mod", "hooks", "pre-commit"), "exit 0\n")
	owner := trusted(nytetest.New(t).Owner(), r)
	owner.Call("workspace.trust", params{"folder": sub.Dir, "trusted": false}).AssertOK()

	if got := owner.Call("git.check_commit", params{"folder": sub.Dir, "stage": []string{"."}}).Decode[checkedCommit](""); got.Folder != sub.Dir || !slices.Equal(got.Commit, []string{"hook pre-commit"}) {
		t.Errorf("it answers %+v, want the submodule %s", got, sub.Dir)
	}
	owner.Call("git.check_commit", params{"folder": r.Dir, "stage": []string{"."}}).AssertCode(api.CodeConflict)
}

// rewrites replaces a script in the repository's .git with one that notes it ran.
func rewrites(script string) func(*testing.T, *gittest.Repo) {
	return func(t *testing.T, r *gittest.Repo) {
		t.Helper()
		hook(t, filepath.Join(r.Dir, ".git", script), "echo changed >> .git/changed\nexec cat\n")
	}
}

func TestTheStateHasTheModeOfWhatIsStaged(t *testing.T) {
	t.Parallel()
	r, _ := hooked(t)
	r.Git("add", "a.txt")
	owner := nytetest.New(t).Owner()
	state := func() string {
		return owner.Call("git.check_commit", params{"folder": r.Dir}).Decode[checkedCommit]("").State
	}
	before := state()
	r.Git("update-index", "--chmod=+x", "a.txt")
	made := state()
	if made == before {
		t.Error("the state is the same with a.txt made executable")
	}
	trusted(owner, r)
	owner.Call("git.commit", params{"folder": r.Dir, "message": "second", "expect": before}).AssertCode(api.CodeConflict)
	owner.Call("git.commit", params{"folder": r.Dir, "message": "second", "expect": made}).AssertOK()
}

// The filter runs while git stages, after the state was compared.
func TestACommitThatExpectsAStateSeesFilesThatChangeWhileItStages(t *testing.T) {
	t.Parallel()
	for name, does := range map[string]string{
		"nothing":                  ":",
		"a new file":               "echo new > z.txt",
		"a file that was deleted":  "echo back > gone.txt",
		"a file that is staged":    "echo later > ready.txt",
		"a file that has a change": "echo later > a.txt",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r, ran := hooked(t)
			r.Write("gone.txt", "one\n")
			r.Write("ready.txt", "one\n")
			r.Git("add", "gone.txt", "ready.txt")
			r.Git("commit", "-q", "--no-verify", "-m", "more")
			r.Write("ready.txt", "two\n")
			r.Git("add", "ready.txt")
			if err := os.Remove(filepath.Join(r.Dir, "gone.txt")); err != nil {
				t.Fatal(err)
			}
			hook(t, filepath.Join(r.Dir, ".git", "clean.sh"), "if [ -f .git/index.lock ]; then "+does+"; fi\nexec cat\n")
			r.Git("config", "filter.own.clean", "sh .git/clean.sh")
			r.Write("some.own", "one\n")
			owner := nytetest.New(t).Owner()
			in := params{"folder": r.Dir, "stage": []string{"."}}
			in["expect"] = owner.Call("git.check_commit", in).Decode[checkedCommit]("").State
			trusted(owner, r)
			in["message"] = "second"
			was := head(r, "HEAD")

			err := owner.Call("git.commit", in).Err()

			if want := name == "nothing"; (err == nil) != want || (head(r, "HEAD") != was) != want || lines(t, ran) > 0 != want {
				t.Errorf("the commit answered %v, want it made: %t", err, want)
			}
		})
	}
}

func TestACommitThatExpectsAStateIsMadeOnlyOfIt(t *testing.T) {
	t.Parallel()
	all := []string{"."}
	for name, c := range map[string]struct {
		stage  []string
		change func(t *testing.T, r *gittest.Repo)
		made   bool
	}{
		"nothing changed":   {all, func(*testing.T, *gittest.Repo) {}, true},
		"a file was edited": {all, func(_ *testing.T, r *gittest.Repo) { r.Write("a.txt", "six\n") }, false},
		"a file was made":   {all, func(_ *testing.T, r *gittest.Repo) { r.Write("new.txt", "new\n") }, false},
		"another branch":    {all, func(_ *testing.T, r *gittest.Repo) { r.Git("switch", "-q", "-c", "other") }, false},
		"another commit": {all, func(_ *testing.T, r *gittest.Repo) {
			r.Git("commit", "-q", "--no-verify", "--allow-empty", "-m", "between")
		}, false},
		"another hook": {all, func(t *testing.T, r *gittest.Repo) {
			t.Helper()
			hook(t, filepath.Join(r.Dir, ".git", "hooks", "commit-msg"), "exit 0\n")
		}, false},
		"the hook's file":      {all, rewrites("hooks/pre-commit"), false},
		"the filter's file":    {all, rewrites("clean.sh"), false},
		"a named hook's file":  {all, rewrites("lint.sh"), false},
		"the filter's command": {all, func(_ *testing.T, r *gittest.Repo) { r.Git("config", "filter.own.clean", "tr a b") }, false},
		"another setting":      {all, func(_ *testing.T, r *gittest.Repo) { r.Git("config", "core.pager", "less") }, false},
		"an included setting": {all, func(_ *testing.T, r *gittest.Repo) {
			r.Git("config", "--file", ".git/extra", "core.pager", "less")
		}, false},
		"the hook's file, for what is staged": {nil, rewrites("hooks/pre-commit"), false},
		"the hook's file, while files are staged": {all, func(t *testing.T, r *gittest.Repo) {
			t.Helper()
			rewrites("swap")(t, r)
		}, false},
		"a file not in it":       {nil, func(_ *testing.T, r *gittest.Repo) { r.Write("new.txt", "new\n") }, true},
		"what is staged changed": {nil, func(_ *testing.T, r *gittest.Repo) { r.Write("a.txt", "six\n"); r.Git("add", "a.txt") }, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r, ran := hooked(t)
			// Only a filter tells that this file has no changes, and it is off until the folder is trusted.
			hook(t, filepath.Join(r.Dir, ".git", "clean.sh"), "if [ -f .git/swap ] && [ -f .git/index.lock ]; then cp .git/swap .git/hooks/pre-commit; fi\nexec tr b a\n")
			hook(t, filepath.Join(r.Dir, ".git", "lint.sh"), "exit 0\n")
			r.Git("config", "filter.own.clean", "sh .git/clean.sh")
			r.Git("config", "hook.lint.command", "sh .git/lint.sh")
			r.Git("config", "hook.lint.event", "pre-commit")
			r.Git("config", "--file", ".git/extra", "core.pager", "cat")
			r.Git("config", "include.path", "extra")
			r.Write("same.own", "aaaa\n")
			r.Git("add", "same.own")
			r.Git("commit", "-q", "--no-verify", "-m", "filtered")
			r.Write("same.own", "bbbb\n")
			if c.stage == nil {
				r.Git("add", "a.txt")
			}
			owner := nytetest.New(t).Owner()
			in := params{"folder": r.Dir}
			if c.stage != nil {
				in["stage"] = c.stage
			}
			state := owner.Call("git.check_commit", in).Decode[checkedCommit]("").State
			c.change(t, r)
			before, was := porcelain(r), head(r, "HEAD")
			trusted(owner, r)

			in["message"], in["expect"] = "second", state
			err := owner.Call("git.commit", in).Err()

			if made := err == nil && head(r, "HEAD") != was; made != c.made {
				t.Fatalf("the commit answered %v and was made: %t, want %t", err, made, c.made)
			}
			if c.made {
				if lines(t, ran) != 1 {
					t.Error("the hook didn't run")
				}
				return
			}
			if err.Code != api.CodeConflict || !strings.Contains(err.Message, "nothing was committed") || lines(t, ran) != 0 || porcelain(r) != before {
				t.Errorf("it is refused with %v, and leaves\n%s\nwant\n%s", err, porcelain(r), before)
			}
		})
	}
}
