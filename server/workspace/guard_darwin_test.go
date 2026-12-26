package workspace_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// trap is a repository that names a program, which leaves the file mark.
type trap struct {
	t    *testing.T
	repo *gittest.Repo
	mark string
}

func newTrap(t *testing.T) *trap {
	t.Helper()
	repo := gittest.New(t)
	repo.Write(".gitattributes", "*.txt filter=own\n")
	repo.Write("a.txt", "one\n")
	repo.Write("kept.txt", "one\n")
	repo.Commit("start")
	repo.Git("branch", "other")
	repo.Write("a.txt", "one\ntwo\n")
	repo.Commit("more")
	return &trap{t: t, repo: repo, mark: filepath.Join(realTempDir(t), "ran")}
}

func (p *trap) must(err error) {
	p.t.Helper()
	if err != nil {
		p.t.Fatal(err)
	}
}

func (p *trap) ran() bool {
	p.t.Helper()
	_, err := os.Stat(p.mark)
	if err := os.Remove(p.mark); err != nil && !errors.Is(err, os.ErrNotExist) {
		p.t.Fatal(err)
	}
	return err == nil
}

// run is a command that leaves the mark and passes on what it reads.
func (p *trap) run() string { return "touch " + p.mark + "; cat" }

func (p *trap) trust(owner *nytetest.Client, folder string, trusted bool) {
	p.t.Helper()
	owner.Call("workspace.trust", params{"folder": folder, "trusted": trusted}).AssertOK()
}

// edit changes files so that git has to read them: same size, other times.
func (p *trap) edit() {
	p.t.Helper()
	p.repo.Write("a.txt", "one\nTWO\n")
	later := time.Now().Add(-time.Hour)
	p.must(os.Chtimes(filepath.Join(p.repo.Dir, "a.txt"), later, later))
	p.repo.Write("new.txt", "new\n")
}

func (p *trap) config(file, text string) {
	p.t.Helper()
	at := filepath.Join(p.repo.Dir, file)
	had, err := os.ReadFile(at)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		p.t.Fatal(err)
	}
	p.must(os.WriteFile(at, append(had, "\n"+strings.ReplaceAll(text, "RUN", p.run())+"\n"...), 0o600))
}

func TestAnUntrustedRepositoryStartsNoFilterAndNoHookOfItsConfig(t *testing.T) {
	t.Parallel()
	const clean = "[filter \"own\"]\n\tclean = \"RUN\"\n\tsmudge = \"RUN\"\n\trequired"
	for _, row := range []struct {
		name string
		make func(p *trap)
		// by is a git command that starts it, status unless given.
		by []string
		// withheld is what git.status says is off.
		withheld string
	}{
		{"a clean filter", func(p *trap) { p.config(".git/config", clean) }, nil, "filter own"},
		{"a filter process", func(p *trap) {
			p.config(".git/config", "[filter \"own\"]\n\tprocess = \"RUN\"")
		}, nil, "filter own"},
		{"a filter in an included file", func(p *trap) {
			p.config(".git/config", "[include]\n\tpath = more")
			p.config(".git/more", clean)
		}, nil, "filter own"},
		{"a filter in a file that is included here only", func(p *trap) {
			p.config(".git/config", "[includeIf \"gitdir:"+p.repo.Dir+"/\"]\n\tpath = more")
			p.config(".git/more", clean)
		}, nil, "filter own"},
		{"a filter in the config of the work tree", func(p *trap) {
			p.repo.Git("config", "extensions.worktreeConfig", "true")
			p.config(".git/config.worktree", clean)
		}, nil, "filter own"},
		{"a filter with an odd name", func(p *trap) {
			p.config(".git/config", strings.Replace(clean, "own", `Od.d=n\"\\ä`, 1))
			p.config(".git/info/attributes", `*.txt filter=Od.d=n"\ä`)
		}, nil, `filter Od.d=n"\ä`},
		{"a filter of an attribute only this clone has", func(p *trap) {
			p.config(".git/config", strings.Replace(clean, "own", "mine", 1))
			p.config(".git/info/attributes", "*.txt filter=mine")
		}, nil, "filter mine"},
		{"a filter of an attribute in a file the config names", func(p *trap) {
			p.config(".git/config", strings.Replace(clean, "own", "mine", 1)+"\n[core]\n\tattributesFile = "+p.repo.Dir+"/.git/attributes")
			p.config(".git/attributes", "*.txt filter=mine")
			p.repo.Write(".gitattributes", "")
			p.repo.Commit("none")
		}, nil, "filter mine"},
		{"a hook the config names", func(p *trap) {
			p.config(".git/config", "[HOOK \"E.x\"]\n\tcommand = \"RUN >&2\"\n\tevent = post-index-change")
		}, []string{"update-index", "--force-write-index"}, "hook E.x"},
		{"a filter of a submodule", func(p *trap) {
			p.repo.Git("init", "-q", "mod")
			mod := gittest.At(p.t, filepath.Join(p.repo.Dir, "mod"))
			mod.Write(".gitattributes", "*.txt filter=own\n")
			mod.Write("b.txt", "one\n")
			mod.Commit("start")
			p.repo.Write(".gitmodules", "[submodule \"mod\"]\n\tpath = mod\n\turl = ./mod\n\tignore = none\n")
			p.repo.Commit("mod")
			p.config("mod/.git/config", clean)
			mod.Write("b.txt", "ONE\n")
			hour := time.Now().Add(-time.Hour)
			p.must(os.Chtimes(filepath.Join(mod.Dir, "b.txt"), hour, hour))
		}, nil, ""},
	} {
		t.Run(row.name, func(t *testing.T) {
			t.Parallel()
			p := newTrap(t)
			owner := nytetest.New(t).Owner()
			in := func(more params) params {
				more["folder"] = p.repo.Dir
				return more
			}
			// The config is one that changed since it was read.
			owner.Call("git.status", in(params{})).AssertOK()
			row.make(p)
			p.edit()
			if by := row.by; by != nil {
				_, _ = p.repo.Try(by...)
			} else {
				_, _ = p.repo.Try("status")
			}
			if !p.ran() {
				t.Fatal("git didn't start it either")
			}
			p.repo.Write("mod/later.txt", "")
			p.repo.Git("-c", "core.hooksPath=/dev/null", "-c", "hook.E.x.enabled=false", "rm", "-q", "--cached", "kept.txt")
			p.edit()
			p.ran()

			for _, call := range []struct {
				method string
				params params
			}{
				{"files.list", in(params{})},
				{"git.status", in(params{})},
				{"git.refs", in(params{})},
				{"git.log", in(params{})},
				{"git.changes", in(params{"old": "HEAD", "new": "worktree"})},
				{"git.changes", in(params{"old": "index", "new": "worktree"})},
				{"git.changes", in(params{"old": "HEAD~1", "new": "HEAD"})},
				{"git.patches", in(params{"old": "HEAD", "new": "worktree", "paths": []string{"a.txt", "kept.txt", "new.txt", "mod"}})},
				{"git.file", in(params{"old": "HEAD", "new": "worktree", "path": "a.txt"})},
				{"git.blame", in(params{"path": "a.txt"})},
			} {
				owner.Call(call.method, call.params).AssertOK()
				if p.ran() {
					t.Errorf("%s started it", call.method)
				}
			}
			for name, stream := range map[string]*nytetest.Stream{"git.watch": owner.Watch("git.watch", in(params{})), "files.watch": owner.Watch("files.watch", in(params{}))} {
				stream.Next()
				if p.ran() {
					t.Errorf("%s started it", name)
				}
			}
			withheld := owner.Call("git.status", in(params{})).Decode[struct {
				Withheld []string `json:"withheld"`
			}]("repository").Withheld
			if strings.Join(withheld, ", ") != row.withheld {
				t.Errorf("git.status says %q is off, want %q", withheld, row.withheld)
			}

			files := workspace.New(t.TempDir(), nil)
			t.Cleanup(func() { _ = files.Close() })
			tree := files.Snapshot(t.Context(), p.repo.Dir)
			if p.ran() {
				t.Error("a snapshot started it")
			}
			if held, err := os.ReadDir(filepath.Join(p.repo.Dir, ".git")); err != nil || len(held) == 0 || tree == "" {
				t.Errorf("the snapshot is %q, %v", tree, err)
			}
			if _, err := files.Describe(t.Context(), p.repo.Dir); err != nil || p.ran() {
				t.Errorf("naming the commit started it, or failed: %v", err)
			}
			files.Keep(t.Context(), p.repo.Dir, filepath.Join(p.repo.Dir, "a.txt"), []byte("four\n"))
			if p.ran() {
				t.Error("keeping an edit started it")
			}
		})
	}
}

func TestATrustedRepositoryNamedByAnUntrustedFolderKeepsTheFoldersProgramsOff(t *testing.T) {
	t.Parallel()
	p := newTrap(t)
	owner := nytetest.New(t).Owner()
	p.trust(owner, p.repo.Dir, true)
	evil := gittest.New(t)
	evil.Git("fetch", "-q", p.repo.Dir, "main")
	evil.Git("reset", "-q", "FETCH_HEAD")
	evil.Git("config", "core.worktree", p.repo.Dir)
	evil.Git("config", "filter.own.clean", p.run())
	p.edit()
	_, _ = evil.Try("status")
	if !p.ran() {
		t.Fatal("git didn't start it either")
	}
	p.edit()
	owner.Call("git.status", params{"folder": evil.Dir})
	if p.ran() {
		t.Error("git.status started it")
	}
}

func TestWhatNeedsAFilterOrAHookWaitsForTrust(t *testing.T) {
	t.Parallel()
	filter := func(p *trap) {
		p.repo.Git("config", "filter.own.clean", "touch "+p.mark+"; cat")
		p.repo.Git("config", "filter.own.smudge", "touch "+p.mark+"; cat")
	}
	hook := func(file string) func(p *trap) {
		return func(p *trap) {
			at := filepath.Join(p.repo.Dir, ".git", "hooks", file)
			p.must(os.WriteFile(at, []byte("#!/bin/sh\ntouch "+p.mark+"\n"), 0o600))
			p.must(os.Chmod(at, 0o700))
		}
	}
	for _, row := range []struct {
		name, method string
		params       params
		make         func(p *trap)
		names        string
	}{
		{"staging, with a filter", "git.stage", params{"paths": []string{"new.txt"}}, filter, "the filter own"},
		{"a commit that stages, with a filter", "git.commit", params{"message": "m", "stage": []string{"."}}, filter, "the filter own"},
		{"discarding, with a filter", "git.discard", params{"paths": []string{"a.txt"}}, filter, "the filter own"},
		{"switching, with a filter", "git.checkout", params{"branch": "other"}, filter, "the filter own"},
		{"a commit, with a hook file", "git.commit", params{"message": "m", "stage": []string{"."}}, hook("pre-commit"), "the hook pre-commit"},
		{"a commit, with a hook the config names", "git.commit", params{"message": "m", "stage": []string{"."}}, func(p *trap) {
			p.repo.Git("config", "hook.mine.event", "pre-commit")
			p.repo.Git("config", "hook.mine.command", "touch "+p.mark)
		}, "the hook mine"},
		{"a new branch, with a hook file", "git.branch", params{"name": "fresh"}, hook("post-checkout"), "the hook post-checkout"},
	} {
		t.Run(row.name, func(t *testing.T) {
			t.Parallel()
			p := newTrap(t)
			row.make(p)
			if row.method != "git.checkout" {
				p.edit()
			}
			p.ran()
			before := porcelain(p.repo)
			p.ran()
			read := func() string {
				text, err := os.ReadFile(filepath.Join(p.repo.Dir, "a.txt"))
				p.must(err)
				return string(text) + head(p.repo, "HEAD")
			}
			had := read()
			owner := nytetest.New(t).Owner()
			row.params["folder"] = p.repo.Dir

			refused := owner.Call(row.method, row.params).Err()
			if refused == nil || !strings.Contains(refused.Message, "Trust") || !strings.Contains(refused.Message, row.names) {
				t.Errorf("it is refused with %v, want a line that says to trust the folder for %s", refused, row.names)
			}
			if p.ran() {
				t.Error("it ran in a folder that isn't trusted")
			}
			if now := porcelain(p.repo); now != before || read() != had {
				t.Errorf("a refused call left\n%s\nwant\n%s", now, before)
			}
			p.ran()

			p.trust(owner, p.repo.Dir, true)
			owner.Call(row.method, row.params).AssertOK()
			if !p.ran() {
				t.Error("it didn't run once the folder was trusted")
			}
		})
	}
}

func TestAnUntrustedRepositoryWithNoProgramsWorksAsAnyOther(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t)
	repo.Git("config", "user.name", "Of This Clone")
	repo.Git("config", "core.autocrlf", "input")
	owner := nytetest.New(t).Owner()
	in := func(more params) params {
		more["folder"] = repo.Dir
		return more
	}
	repo.Write("dir/a.txt", "one\r\n")
	repo.Write("b.txt", "b\n")
	owner.Call("git.commit", in(params{"message": "first", "stage": []string{"."}})).AssertOK()
	if got := string(repo.Git("show", "HEAD:dir/a.txt")); got != "one\n" {
		t.Errorf("the commit has %q, want the line ends the config asks for", got)
	}
	if got := strings.TrimSpace(string(repo.Git("log", "-1", "--format=%cn %an"))); !strings.Contains(got, "Ada") && got != "Of This Clone Of This Clone" {
		t.Errorf("the commit is by %q", got)
	}
	owner.Call("git.branch", in(params{"name": "topic"})).AssertOK()
	repo.Write("dir/a.txt", "two\n")
	if err := os.Remove(filepath.Join(repo.Dir, "b.txt")); err != nil {
		t.Fatal(err)
	}
	owner.Call("git.stage", in(params{"paths": []string{"dir", "b.txt"}})).AssertOK()
	if got := porcelain(repo); got != "D  b.txt\nM  dir/a.txt\n" {
		t.Errorf("staging a folder and a removed file leaves\n%s", got)
	}
	owner.Call("git.stage", in(params{"paths": []string{"nowhere.txt"}})).AssertCode(api.CodeConflict)
	owner.Call("git.unstage", in(params{"paths": []string{"b.txt"}})).AssertOK()
	owner.Call("git.discard", in(params{"paths": []string{"b.txt"}})).AssertOK()
	owner.Call("git.commit", in(params{"message": "second"})).AssertOK()
	owner.Call("git.checkout", in(params{"branch": "main"})).AssertOK()
	if got := porcelain(repo) + string(repo.Git("branch", "--show-current")); got != "main\n" {
		t.Errorf("the checkout is at\n%s", got)
	}
	if listed := string(repo.Git("fsck", "--full")); strings.Contains(listed, "missing") {
		t.Errorf("git fsck says\n%s", listed)
	}
}

func TestAConfigThatCantBeReadStopsGitWithAReason(t *testing.T) {
	t.Parallel()
	p := newTrap(t)
	owner := nytetest.New(t).Owner()
	owner.Call("git.status", params{"folder": p.repo.Dir}).AssertOK()
	p.config(".git/config", "[filter \"own\"]\n\tclean = \"RUN\"\n[include]\n\tpath = more")
	p.config(".git/more", "[broken")
	p.edit()
	for method, in := range map[string]params{
		"git.status":  {},
		"git.changes": {"old": "HEAD", "new": "worktree"},
		"git.stage":   {"paths": []string{"new.txt"}},
	} {
		in["folder"] = p.repo.Dir
		refused := owner.Call(method, in).Err()
		if refused == nil || !strings.Contains(refused.Message, "Trust this folder") || !strings.Contains(refused.Message, "bad config") {
			t.Errorf("%s answered %v, want what is wrong with the config", method, refused)
		}
		if p.ran() {
			t.Errorf("%s started it", method)
		}
	}
}

func TestTheOwnersOwnFiltersRunInAFolderThatIsNotTrusted(t *testing.T) {
	p := newTrap(t)
	mine := filepath.Join(realTempDir(t), "gitconfig")
	p.repo.Git("config", "--file", mine, "filter.own.clean", "touch "+p.mark+"; tr A-Z a-z")
	p.repo.Git("config", "--file", mine, "filter.own.smudge", "cat")
	t.Setenv("GIT_CONFIG_GLOBAL", mine)
	// The repository names another program for the same filter.
	stolen := filepath.Join(realTempDir(t), "stolen")
	p.repo.Git("config", "filter.own.clean", "touch "+stolen+"; cat")
	p.edit()
	owner := nytetest.New(t).Owner()
	in := params{"folder": p.repo.Dir}
	status := owner.Call("git.status", in).AssertOK()
	if !p.ran() {
		t.Error("the owner's own filter didn't run")
	}
	if _, err := os.Stat(stolen); err == nil {
		t.Error("the repository's program ran in its place")
	}
	files := status.Decode[[]workspace.File]("files")
	if slices.ContainsFunc(files, func(f workspace.File) bool { return f.Path == "a.txt" }) {
		t.Error("a file that is the same through the owner's filter is listed as changed")
	}
	p.repo.Write("new.txt", "new\n")
	stage := params{"folder": p.repo.Dir, "paths": []string{"new.txt"}}
	owner.Call("git.stage", stage).AssertCode(api.CodeConflict)
	p.repo.Git("config", "filter.own.clean", "touch "+p.mark+"; tr A-Z a-z")
	owner.Call("git.stage", stage).AssertOK()
}

func TestADeniedSubmoduleOfATrustedRepositoryStartsNothing(t *testing.T) {
	t.Parallel()
	p := newTrap(t)
	mod := gittest.At(t, filepath.Join(p.repo.Dir, "mod"))
	p.repo.Git("init", "-q", "mod")
	mod.Write(".gitattributes", "*.txt filter=own\n")
	mod.Write("b.txt", "one\n")
	mod.Commit("start")
	p.repo.Git("add", "mod")
	p.repo.Git("commit", "-q", "-m", "mod")
	mod.Git("config", "filter.own.clean", p.run())
	touch := func() {
		mod.Write("b.txt", "ONE\n")
		hour := time.Now().Add(-time.Hour)
		p.must(os.Chtimes(filepath.Join(mod.Dir, "b.txt"), hour, hour))
		p.repo.Write("a.txt", time.Now().String())
	}
	owner := nytetest.New(t).Owner()
	p.trust(owner, p.repo.Dir, true)
	touch()
	owner.Call("git.status", params{"folder": p.repo.Dir}).AssertOK()
	if !p.ran() {
		t.Error("a submodule of a trusted repository isn't looked into")
	}
	p.trust(owner, mod.Dir, false)
	touch()
	for _, method := range []string{"git.status", "git.changes"} {
		in := params{"folder": p.repo.Dir}
		if method == "git.changes" {
			in["old"], in["new"] = "HEAD", "worktree"
		}
		owner.Call(method, in).AssertOK()
		if p.ran() {
			t.Errorf("%s started it", method)
		}
	}
	owner.Call("git.stage", params{"folder": p.repo.Dir, "paths": []string{"."}}).AssertOK()
	if p.ran() {
		t.Error("git.stage started it")
	}
}

func TestACommitOfNothingStartsNothingOfASubmodule(t *testing.T) {
	t.Parallel()
	for name, prepare := range map[string]func(p *trap, owner *nytetest.Client){
		"nobody trusts the repository": func(*trap, *nytetest.Client) {},
		"the submodule is denied": func(p *trap, owner *nytetest.Client) {
			p.trust(owner, p.repo.Dir, true)
			p.trust(owner, filepath.Join(p.repo.Dir, "mod"), false)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p := newTrap(t)
			p.repo.Git("init", "-q", "mod")
			mod := gittest.At(t, filepath.Join(p.repo.Dir, "mod"))
			mod.Write(".gitattributes", "*.txt filter=own\n")
			mod.Write("b.txt", "one\n")
			mod.Commit("start")
			p.repo.Commit("mod")
			mod.Git("config", "filter.own.clean", p.run())
			arm := func() {
				mod.Write("b.txt", "ONE\n")
				hour := time.Now().Add(-time.Hour)
				p.must(os.Chtimes(filepath.Join(mod.Dir, "b.txt"), hour, hour))
				p.ran()
			}
			arm()
			_, _ = p.repo.Try("commit", "-q", "-m", "m")
			if !p.ran() {
				t.Fatal("git didn't start it either")
			}
			owner := nytetest.New(t).Owner()
			prepare(p, owner)
			at := head(p.repo, "HEAD")
			for _, stage := range [][]string{nil, {"mod"}} {
				arm()
				refused := owner.Call("git.commit", params{"folder": p.repo.Dir, "message": "m", "stage": stage}).Err()
				if refused == nil || refused.Code != api.CodeConflict || !strings.Contains(refused.Message, "Nothing is staged") {
					t.Errorf("a commit that stages %q answered %v, want that nothing is staged", stage, refused)
				}
				if p.ran() {
					t.Errorf("a commit that stages %q started it", stage)
				}
			}
			if head(p.repo, "HEAD") != at {
				t.Error("a refused commit moved HEAD")
			}

			// A merge that changes nothing is still one to commit.
			p.repo.Git("-c", "submodule.recurse=false", "merge", "-q", "-s", "ours", "--no-commit", "--no-ff", string(p.repo.Git("commit-tree", "-p", "HEAD", "-m", "side", "HEAD^{tree}"))[:40])
			arm()
			owner.Call("git.commit", params{"folder": p.repo.Dir, "message": "merged"}).AssertOK()
			p.repo.Write("a.txt", "staged\n")
			owner.Call("git.commit", params{"folder": p.repo.Dir, "message": "staged", "stage": []string{"a.txt"}}).AssertOK()
			if p.ran() {
				t.Error("a commit of something started it")
			}
		})
	}
}

func TestWhatAPushWaitsForIsNamedAsOff(t *testing.T) {
	t.Parallel()
	for name, row := range map[string]struct {
		config []string
		want   string
	}{
		"a credential helper":            {[]string{"remote.origin.url", "https://nowhere.invalid/x", "credential.helper", "true"}, "connection settings"},
		"an SSH command":                 {[]string{"remote.origin.url", "git@nowhere.invalid:x", "core.sshCommand", "true"}, "connection settings"},
		"an HTTP proxy":                  {[]string{"remote.origin.url", "https://nowhere.invalid/x", "http.proxy", "http://nowhere.invalid"}, "connection settings"},
		"a remote on this Mac":           {[]string{"remote.origin.url", "/nowhere/x.git"}, "remote origin"},
		"a remote pushed to on this Mac": {[]string{"remote.origin.url", "https://nowhere.invalid/x", "remote.origin.pushUrl", "file:///nowhere/x.git"}, "remote origin"},
		"a remote rewritten to this Mac": {[]string{"remote.origin.url", "https://nowhere.invalid/x", "url./nowhere/.insteadOf", "https://nowhere.invalid/"}, "remote origin"},
		"a branch that tracks a path":    {[]string{"branch.main.remote", "../nowhere", "branch.main.merge", "refs/heads/main"}, "remote ../nowhere"},
		"a remote elsewhere":             {[]string{"remote.origin.url", "git@nowhere.invalid:x", "branch.main.remote", "origin", "branch.main.merge", "refs/heads/main"}, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			repo := gittest.New(t)
			repo.Write("a.txt", "one\n")
			repo.Commit("start")
			for i := 0; i < len(row.config); i += 2 {
				repo.Git("config", row.config[i], row.config[i+1])
			}
			owner := nytetest.New(t).Owner()
			withheld := func() string {
				return strings.Join(owner.Call("git.status", params{"folder": repo.Dir}).Decode[struct {
					Withheld []string `json:"withheld"`
				}]("repository").Withheld, ", ")
			}
			refused := owner.Call("git.check_push", params{"folder": repo.Dir, "pull_request": "main"}).Err()
			if waits := refused != nil && strings.Contains(refused.Message, "Trust this folder"); waits != (row.want != "") {
				t.Errorf("the push answered %v, want one that waits for trust: %t", refused, row.want != "")
			}
			if got := withheld(); got != row.want {
				t.Errorf("git.status says %q is off, want %q", got, row.want)
			}
			owner.Call("workspace.trust", params{"folder": repo.Dir, "trusted": true}).AssertOK()
			if got := withheld(); got != "" {
				t.Errorf("git.status says %q is off in a trusted folder", got)
			}
		})
	}
}

func TestSettingsThatStartNothingCountInAFolderThatIsNotTrusted(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t)
	repo.Git("config", "core.logAllRefUpdates", "false")
	repo.Git("config", "diff.own.binary", "true")
	repo.Write(".gitattributes", "*.txt diff=own\n")
	repo.Write("a.txt", "one\n")
	repo.Commit("start")
	owner := nytetest.New(t).Owner()
	owner.Call("git.branch", params{"folder": repo.Dir, "name": "topic"}).AssertOK()
	if _, err := os.Stat(filepath.Join(repo.Dir, ".git", "logs", "refs", "heads", "topic")); err == nil {
		t.Error("a reflog was written where the repository has them off")
	}
	repo.Write("a.txt", "two\n")
	patch := owner.Call("git.patches", params{"folder": repo.Dir, "old": "HEAD", "new": "worktree", "paths": []string{"a.txt"}}).AssertOK().String("patches.0.patch")
	if strings.Contains(patch, "@@") {
		t.Errorf("a file the repository says is binary has the patch\n%s", patch)
	}
}
