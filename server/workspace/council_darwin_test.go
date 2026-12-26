package workspace_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// eachTrust makes an owner who trusts a repository's folder, and one who doesn't.
var eachTrust = map[string]func(*testing.T, *gittest.Repo) *nytetest.Client{
	"trusted": func(t *testing.T, r *gittest.Repo) *nytetest.Client {
		t.Helper()
		return trusted(nytetest.New(t).Owner(), r)
	},
	"not trusted": func(t *testing.T, _ *gittest.Repo) *nytetest.Client {
		t.Helper()
		return nytetest.New(t).Owner()
	},
}

func textOf(t *testing.T, r *gittest.Repo, path string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join(r.Dir, path))
	if err != nil {
		return "nothing"
	}
	return string(text)
}

// movedAway is a repository with local.env renamed to sample.env, and another
// file, which is private, at the old name.
func movedAway(t *testing.T, ignored bool) *gittest.Repo {
	t.Helper()
	r := gittest.New(t)
	r.Write("local.env", "one\ntwo\nthree\n")
	if ignored {
		r.Write(".gitignore", "local.env\n")
		r.Git("add", "-f", "local.env")
	}
	r.Commit("first")
	r.Git("mv", "local.env", "sample.env")
	r.Write("sample.env", "one\ntwo\nthree\nfour\n")
	r.Write("local.env", "private\n")
	return r
}

func TestStagingARenameLeavesWhatIsAtItsOldName(t *testing.T) {
	t.Parallel()
	for trust, owner := range eachTrust {
		t.Run(trust, func(t *testing.T) {
			t.Parallel()
			for ignored, want := range map[bool]string{false: "R  local.env -> sample.env\n?? local.env\n", true: "R  local.env -> sample.env\n"} {
				r := movedAway(t, ignored)
				owner(t, r).Call("git.stage", params{"folder": r.Dir, "paths": []string{"sample.env"}}).AssertOK()
				if got := porcelain(r); got != want {
					t.Errorf("ignored %t: staging the rename leaves\n%s\nwant\n%s", ignored, got, want)
				}
			}
		})
	}
}

func TestStagingAFileMovedWithoutGitTakesOnlyWhatIsAsked(t *testing.T) {
	t.Parallel()
	for trust, owner := range eachTrust {
		t.Run(trust, func(t *testing.T) {
			t.Parallel()
			for _, c := range []struct{ asked, want string }{
				{"new.txt", "A  new.txt\n D old.txt\n"},
				{".", "R  old.txt -> new.txt\n"},
			} {
				r := gittest.New(t)
				r.Write("old.txt", "one\ntwo\nthree\n")
				r.Commit("first")
				if err := os.Rename(filepath.Join(r.Dir, "old.txt"), filepath.Join(r.Dir, "new.txt")); err != nil {
					t.Fatal(err)
				}
				r.Git("add", "-N", "new.txt")
				owner(t, r).Call("git.stage", params{"folder": r.Dir, "paths": []string{c.asked}}).AssertOK()
				if got := porcelain(r); got != c.want {
					t.Errorf("staging %s leaves\n%s\nwant\n%s", c.asked, got, c.want)
				}
			}
		})
	}
}

// tracks has a branch track an address in place of a remote, as gh pr checkout
// does. Without one it is upstream's, which then is no remote any more.
func tracks(local *gittest.Repo, branch, address string) {
	if address == "" {
		address = strings.TrimSpace(string(local.Git("remote", "get-url", "upstream")))
		local.Git("remote", "remove", "upstream")
	}
	local.Git("config", "branch."+branch+".remote", address)
	local.Git("config", "branch."+branch+".merge", "refs/heads/"+branch)
}

func TestAPushGoesToTheAddressItsBranchTracks(t *testing.T) {
	t.Parallel()
	local, origin, upstream := twoRemotes(t)
	local.Git("switch", "-q", "-c", "topic")
	local.Write("a.txt", "work\n")
	local.Commit("work")
	tracks(local, "topic", "")
	before, settings := branches(origin), string(local.Git("config", "--local", "--list"))

	owner := trusted(nytetest.New(t).Owner(), local)
	pushed := owner.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "topic"}).Decode[workspace.Push]("")

	if pushed.Outcome != workspace.OutcomePushed || !strings.Contains(branches(upstream), "topic "+head(local, "HEAD")) || branches(origin) != before {
		t.Errorf("the push answered %+v, and origin has\n%s\nupstream\n%s", pushed, branches(origin), branches(upstream))
	}
	if now := string(local.Git("config", "--local", "--list")); now != settings {
		t.Errorf("the push changed the config from\n%s\nto\n%s", settings, now)
	}
}

func TestACheckAsksTheRepositoryThePushReaches(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		setUp func(local, origin, upstream *gittest.Repo)
		says  string
	}{
		"an address that is rewritten twice": {func(local, origin, upstream *gittest.Repo) {
			local.Git("config", "remote.origin.pushurl", "local-push")
			local.Git("config", "url."+upstream.Dir+".insteadOf", "local-push")
			local.Git("config", "url."+origin.Dir+".insteadOf", upstream.Dir)
		}, "to another repository"},
		"a branch that tracks an address": {func(local, _, _ *gittest.Repo) {
			tracks(local, "trunk", "")
		}, "trunk is the default branch of "},
		"a branch that tracks an address only a push leaves": {func(local, origin, upstream *gittest.Repo) {
			tracks(local, "trunk", origin.Dir)
			local.Git("config", "url."+upstream.Dir+".pushInsteadOf", origin.Dir)
		}, "trunk is the default branch of "},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			local, origin, upstream := twoRemotes(t)
			local.Git("switch", "-q", "-c", "trunk")
			local.Write("a.txt", "work\n")
			local.Commit("work")
			c.setUp(local, origin, upstream)
			before := branches(origin) + branches(upstream)
			owner := trusted(nytetest.New(t).Owner(), local)

			refused := owner.Call("git.check_push", params{"folder": local.Dir, "pull_request": "trunk"}).AssertCode(api.CodeConflict).Err()
			if refused == nil || !strings.Contains(refused.Message, c.says) {
				t.Errorf("the check is refused with %v, want %q", refused, c.says)
			}
			owner.Call("git.push", params{"folder": local.Dir, "id": newPush(), "pull_request": "trunk"}).AssertCode(api.CodeConflict)

			if after := branches(origin) + branches(upstream); after != before {
				t.Errorf("the remotes had\n%s\nand now have\n%s", before, after)
			}
		})
	}
}

func TestABranchKeepsWhatItTracksInAFolderThatIsNotTrusted(t *testing.T) {
	t.Parallel()
	for trust, owner := range eachTrust {
		t.Run(trust, func(t *testing.T) {
			t.Parallel()
			local, _, upstream := twoRemotes(t)
			upstream.Git("branch", "topic", "main")
			local.Git("fetch", "-q", "upstream")
			settings := func() []string {
				return slices.Sorted(strings.Lines(string(local.Git("config", "--local", "--list"))))
			}
			before := settings()

			owner(t, local).Call("git.checkout", params{"folder": local.Dir, "branch": "topic"}).AssertOK()

			if got := strings.TrimSpace(string(local.Git("for-each-ref", "--format=%(upstream:short)", "refs/heads/topic"))); got != "upstream/topic" {
				t.Errorf("topic tracks %q, want upstream/topic", got)
			}
			want := slices.Sorted(slices.Values(append(before, "branch.topic.remote=upstream\n", "branch.topic.merge=refs/heads/topic\n")))
			if got := settings(); !slices.Equal(got, want) {
				t.Errorf("the config has\n%s\nwant\n%s", got, want)
			}
		})
	}
}

func TestAWorktreesBranchTracksWhereItIsFromInAFolderThatIsNotTrusted(t *testing.T) {
	t.Parallel()
	local, _, _ := twoRemotes(t)
	w := workspace.New(t.TempDir(), nil)
	t.Cleanup(func() { _ = w.Close() })
	folder, err := w.Worktree(t.Context(), local.Dir, "chat", "topic", "origin/topic1")
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(string(gittest.At(t, folder).Git("rev-parse", "--abbrev-ref", "@{upstream}"))); got != "origin/topic1" {
		t.Errorf("the worktree's branch tracks %q, want origin/topic1", got)
	}
}

func TestARefusedCommitTakesBackOnlyWhatItStaged(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	for _, name := range []string{"ours.txt", "theirs.txt", "gone.txt", "both.txt"} {
		r.Write(name, "base\n")
	}
	r.Commit("first")
	r.Write("ours.txt", "staged\n")
	r.Git("add", "ours.txt")
	r.Write("ours.txt", "changed\n")
	r.Write("both.txt", "changed\n")
	r.Write("theirs.txt", "changed\n")
	r.Write("new.txt", "new\n")
	r.Write("meant.txt", "meant\n")
	r.Git("add", "-N", "meant.txt")
	if err := os.Remove(filepath.Join(r.Dir, "gone.txt")); err != nil {
		t.Fatal(err)
	}

	inHook, goOn := filepath.Join(realTempDir(t), "in"), filepath.Join(realTempDir(t), "on")
	for _, pipe := range []string{inHook, goOn} {
		if err := syscall.Mkfifo(pipe, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	hook(t, filepath.Join(r.Dir, ".git", "hooks", "pre-commit"), "echo in > '"+inHook+"'\ncat '"+goOn+"'\nexit 1\n")

	owner := trusted(nytetest.New(t).Owner(), r)
	var committing sync.WaitGroup
	committing.Go(func() {
		owner.Call("git.commit", params{"folder": r.Dir, "message": "second", "stage": []string{"ours.txt", "gone.txt", "both.txt", "new.txt", "meant.txt"}}).AssertCode(api.CodeConflict)
	})
	if _, err := os.ReadFile(inHook); err != nil {
		t.Fatal(err)
	}
	r.Git("add", "theirs.txt")
	r.Write("both.txt", "changed in a terminal\n")
	r.Git("add", "both.txt")
	if err := os.WriteFile(goOn, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	committing.Wait()

	if got, want := porcelain(r), "M  both.txt\n D gone.txt\n A meant.txt\nMM ours.txt\nM  theirs.txt\n?? new.txt\n"; got != want {
		t.Errorf("the refused commit leaves\n%s\nwant\n%s", got, want)
	}
	if got := string(r.Git("show", ":ours.txt")); got != "staged\n" {
		t.Errorf("ours.txt is staged as %q, want it as before the commit", got)
	}
}

func TestDiscardingToTheLastCommitTakesStagedChangesToo(t *testing.T) {
	t.Parallel()
	for trust, owner := range eachTrust {
		t.Run(trust, func(t *testing.T) {
			t.Parallel()
			r := gittest.New(t)
			for _, name := range []string{"partly.txt", "removed.txt", "uncached.txt", "clash.txt", "dropped.txt"} {
				r.Write(name, "base "+name+"\n")
			}
			r.Write("old.txt", "one\ntwo\nthree\n")
			r.Commit("first")
			r.Git("switch", "-q", "-c", "other")
			r.Write("clash.txt", "theirs\n")
			r.Write("dropped.txt", "theirs\n")
			r.Commit("theirs")
			r.Git("switch", "-q", "main")
			r.Write("clash.txt", "ours\n")
			r.Git("rm", "-q", "dropped.txt")
			r.Commit("ours")
			if _, err := r.Try("merge", "other"); err == nil {
				t.Fatal("the merge didn't stop on a conflict")
			}
			r.Write("partly.txt", "staged\n")
			r.Git("add", "partly.txt")
			r.Write("partly.txt", "later\n")
			r.Git("rm", "-q", "removed.txt")
			r.Git("rm", "-q", "--cached", "uncached.txt")
			r.Git("mv", "old.txt", "new.txt")
			added := nytetest.NewID("added")
			r.Write(added, "added\n")
			r.Git("add", added)
			r.Write("left.txt", "left\n")

			app := owner(t, r)
			for _, path := range []string{"partly.txt", "removed.txt", "uncached.txt", "clash.txt", "dropped.txt", "new.txt", added} {
				app.Call("git.discard", params{"folder": r.Dir, "paths": []string{path}, "staged": true}).AssertOK()
			}
			if got := porcelain(r); got != "?? left.txt\n" {
				t.Errorf("after going back to the last commit git says\n%s", got)
			}
			for path, want := range map[string]string{"partly.txt": "base partly.txt\n", "clash.txt": "ours\n", "old.txt": "one\ntwo\nthree\n"} {
				if got := textOf(t, r, path); got != want {
					t.Errorf("%s holds %q, want %q", path, got, want)
				}
			}
			if kept, err := os.ReadFile(filepath.Join(os.Getenv("HOME"), "trash", added)); err != nil || string(kept) != "added\n" {
				t.Errorf("the added file in the Trash holds %q (%v)", kept, err)
			}
		})
	}
}

func TestARefusedDiscardChangesNothing(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		setUp func(r *gittest.Repo)
		paths []string
		says  string
	}{
		"for a filter": {
			func(r *gittest.Repo) {
				r.Git("config", "filter.custom.smudge", "cat")
				r.Write("note.txt", "staged\n")
				r.Git("add", "note.txt")
				r.Write("note.txt", "latest\n")
			},
			[]string{"note.txt"},
			"the filter custom",
		},
		"for another file at a rename's old name": {
			func(r *gittest.Repo) {
				r.Git("mv", "note.txt", "new.txt")
				r.Write(".git/info/exclude", "note.txt\n")
				r.Write("note.txt", "private\n")
			},
			[]string{"new.txt", "note.txt"},
			"note.txt",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := gittest.New(t)
			r.Write("note.txt", "one\ntwo\nthree\n")
			r.Commit("first")
			c.setUp(r)
			state := func() string {
				return porcelain(r) + string(r.Git("ls-files", "-s")) + textOf(t, r, "note.txt")
			}
			before := state()
			refused := nytetest.New(t).Owner().Call("git.discard", params{"folder": r.Dir, "paths": c.paths, "staged": true}).AssertCode(api.CodeConflict).Err()
			if refused == nil || !strings.Contains(refused.Message, c.says) {
				t.Errorf("it is refused with %v, want %q named", refused, c.says)
			}
			if after := state(); after != before {
				t.Errorf("the refused discard left\n%s\nwant\n%s", after, before)
			}
		})
	}
}

func TestDiscardingLeavesFilesThatAreWhereAFileWas(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write("note", "one\n")
	r.Commit("first")
	if err := os.Remove(filepath.Join(r.Dir, "note")); err != nil {
		t.Fatal(err)
	}
	r.Write("note/private", "private\n")
	nytetest.New(t).Owner().Call("git.discard", params{"folder": r.Dir, "paths": []string{"note"}}).AssertCode(api.CodeConflict)
	if got := textOf(t, r, "note/private"); got != "private\n" {
		t.Errorf("the file in the folder holds %q", got)
	}
}

func TestDiscardingARenameOfCaseAloneKeepsTheFile(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write("Note.txt", "one\ntwo\nthree\n")
	r.Commit("first")
	r.Git("mv", "Note.txt", "note.txt")
	nytetest.New(t).Owner().Call("git.discard", params{"folder": r.Dir, "paths": []string{"note.txt"}, "staged": true}).AssertOK()
	if got := textOf(t, r, "Note.txt"); got != "one\ntwo\nthree\n" || porcelain(r) != "" {
		t.Errorf("the file holds %q and git says\n%s", got, porcelain(r))
	}
}

func TestAConfigOfOnlyCommentsIsReadAsEmpty(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write("a.txt", "one\n")
	r.Commit("first")
	if err := os.WriteFile(filepath.Join(r.Dir, ".git", "config"), []byte("# nothing\n[core]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	r.Write("a.txt", "two\n")
	owner := nytetest.New(t).Owner()
	if files := owner.Call("git.status", params{"folder": r.Dir}).Decode[[]workspace.File]("files"); len(files) != 1 {
		t.Errorf("git.status lists %+v, want a.txt", files)
	}
}
