package workspaces_test

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/shimtest"
)

type params = nytetest.Params

type workspace struct {
	ID      string `json:"id"`
	Path    string `json:"path"`
	Name    string `json:"name"`
	Pinned  bool   `json:"pinned"`
	Exists  bool   `json:"exists"`
	Git     bool   `json:"git"`
	Main    string `json:"main"`
	Trusted bool   `json:"trusted"`
	Chats   int    `json:"chats"`
}

type workspaceList struct {
	Workspaces []workspace `json:"workspaces"`
}

func stop(stream *nytetest.Stream) {
	stream.Cancel()
	stream.End().AssertCode(api.CodeCanceled)
}

func until(stream *nytetest.Stream, holds func(workspaceList) bool) workspaceList {
	return stream.Until(func(event *nytetest.JSON) bool {
		return holds(event.Decode[workspaceList](""))
	}).Decode[workspaceList]("")
}

func folder(t *testing.T) string {
	t.Helper()

	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

func names(list workspaceList) []string {
	named := make([]string, len(list.Workspaces))
	for i, w := range list.Workspaces {
		named[i] = w.Name
	}

	return named
}

func TestWorkspacesKeepTheOwnersOrderWithThePinnedFirst(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	next := owner.Watch("workspaces.watch", nil)
	defer stop(next)
	until(next, func(got workspaceList) bool { return got.Workspaces != nil && len(got.Workspaces) == 0 })

	dirs := map[string]string{}
	made := map[string]string{}

	for _, name := range []string{"a", "b", "c", "d"} {
		dirs[name], made[name] = folder(t), nytetest.NewID("workspace")

		added := owner.Call("workspaces.add", params{"id": made[name], "path": dirs[name], "name": name}).Decode[workspace]("")

		if want := (workspace{ID: made[name], Path: dirs[name], Name: name, Exists: true}); added != want {
			t.Errorf("workspaces.add answered %+v, want %+v", added, want)
		}
	}

	again := owner.Call("workspaces.add", params{"id": made["a"], "path": dirs["a"] + "/", "name": "other"}).Decode[workspace]("")

	if again.Name != "a" {
		t.Errorf("adding a again answered %+v, want the workspace as it was", again)
	}

	owner.Call("workspaces.add", params{"id": made["a"], "path": dirs["b"]}).AssertCode(api.CodeConflict)
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": dirs["b"]}).AssertCode(api.CodeConflict)
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": "relative"}).AssertCode(api.CodeBadRequest)
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": dirs["a"] + "/missing"}).AssertCode(api.CodeBadRequest)
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": dirs["a"], "name": "   "}).AssertCode(api.CodeBadRequest)

	order := func(list workspaceList) []string {
		got := names(list)
		for i, w := range list.Workspaces {
			if w.Pinned {
				got[i] = "*" + got[i]
			}
		}
		return got
	}
	listed := order(until(next, func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "b", "c", "d"}) }))

	steps := []struct {
		change params
		want   []string
	}{
		{params{"workspace": made["c"], "pinned": true}, []string{"*c", "a", "b", "d"}},
		{params{"workspace": made["a"], "pinned": true}, []string{"*c", "*a", "b", "d"}},
		{params{"workspace": made["a"], "position": 0}, []string{"*a", "*c", "b", "d"}},
		{params{"workspace": made["d"], "position": 0}, []string{"*a", "*c", "d", "b"}},
		{params{"workspace": made["b"], "position": 99}, []string{"*a", "*c", "d", "b"}},
		{params{"workspace": made["c"], "pinned": false}, []string{"*a", "c", "d", "b"}},
		{params{"workspace": made["c"], "position": 3}, []string{"*a", "d", "b", "c"}},
		{params{"workspace": made["b"], "name": "bee"}, []string{"*a", "d", "bee", "c"}},
	}

	for _, step := range steps {
		owner.Call("workspaces.update", step.change).AssertOK()
		if slices.Equal(listed, step.want) {
			continue
		}
		if listed = order(next.Next().Decode[workspaceList]("")); !slices.Equal(listed, step.want) {
			t.Fatalf("after workspaces.update %v the order is %v, want %v", step.change, listed, step.want)
		}
	}

	owner.Call("workspaces.update", params{"workspace": nytetest.NewID("workspace"), "pinned": true}).AssertCode(api.CodeNotFound)
	owner.Call("workspaces.update", params{"workspace": made["a"]}).AssertCode(api.CodeBadRequest)
	owner.Call("workspaces.update", params{"workspace": made["a"], "name": "  "}).AssertCode(api.CodeBadRequest)

	owner.Call("workspaces.remove", params{"workspace": made["d"]}).AssertOK()
	owner.Call("workspaces.remove", params{"workspace": made["d"]}).AssertOK()

	until(next, func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "bee", "c"}) })

	if _, err := os.Stat(dirs["d"]); err != nil {
		t.Errorf("removing the workspace touched its folder: %v", err)
	}
}

func TestAWorkspaceSaysWhatGitTrustAndItsChatsSay(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("README.md", "Hello.\n")
	repo.Commit("Start")
	repo.Git("worktree", "add", "-q", "-b", "side", ".worktrees/side")

	outside := folder(t) + "/side"
	repo.Git("worktree", "add", "-q", "-b", "far", outside)

	for _, checkout := range []string{repo.Dir, outside} {
		if err := os.MkdirAll(checkout+"/packages/app", 0o755); err != nil {
			t.Fatal(err)
		}
	}

	plain := folder(t)
	owner := nytetest.New(t).Owner()
	next := owner.Watch("workspaces.watch", nil)
	defer stop(next)

	whole, app, other := nytetest.NewID("workspace"), nytetest.NewID("workspace"), nytetest.NewID("workspace")
	owner.Call("workspaces.add", params{"id": whole, "path": repo.Dir}).AssertOK()
	owner.Call("workspaces.add", params{"id": app, "path": repo.Dir + "/packages/app"}).AssertOK()
	owner.Call("workspaces.add", params{"id": other, "path": plain}).AssertOK()

	listed, _, _ := strings.Cut(string(repo.Git("worktree", "list", "--porcelain")), "\n")
	main := strings.TrimPrefix(listed, "worktree ")

	chatFolders := []string{
		repo.Dir,
		repo.Dir + "/packages",
		repo.Dir + "/packages/app",
		repo.Dir + "/.worktrees/side",
		outside + "/packages/app",
		outside,
		plain,
		folder(t),
	}

	for _, at := range chatFolders {
		owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": at}).AssertOK()
	}

	got := until(next, func(got workspaceList) bool {
		return len(got.Workspaces) == 3 && got.Workspaces[0].Chats+got.Workspaces[1].Chats+got.Workspaces[2].Chats == 7
	})

	want := []workspace{
		{ID: whole, Path: repo.Dir, Name: filepath.Base(repo.Dir), Exists: true, Git: true, Main: main, Chats: 4},
		{ID: app, Path: repo.Dir + "/packages/app", Name: "app", Exists: true, Git: true, Main: main, Chats: 2},
		{ID: other, Path: plain, Name: filepath.Base(plain), Exists: true, Chats: 1},
	}

	if main != repo.Dir {
		t.Errorf("git lists the main checkout as %s, want %s", main, repo.Dir)
	}

	if !reflect.DeepEqual(got.Workspaces, want) {
		t.Errorf("the workspaces are\n%+v\nwant\n%+v", got.Workspaces, want)
	}

	owner.Call("workspace.trust", params{"folder": repo.Dir + "/packages/app"}).AssertOK()
	owner.Call("workspace.trust", params{"folder": repo.Dir, "trusted": true}).AssertOK()

	got = until(next, func(got workspaceList) bool { return got.Workspaces[0].Trusted })
	if got.Workspaces[1].Trusted || got.Workspaces[2].Trusted {
		t.Errorf("trust reached a folder decided otherwise or outside: %+v", got.Workspaces)
	}

	gittest.At(t, plain).Git("init", "-q")
	until(next, func(got workspaceList) bool { return got.Workspaces[2].Git && got.Workspaces[2].Main == plain })

	if err := os.RemoveAll(plain); err != nil {
		t.Fatal(err)
	}

	until(next, func(got workspaceList) bool { return !got.Workspaces[2].Exists && !got.Workspaces[2].Git })
}

func TestAddingALinkedWorktreeAddsItsProject(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("app/main.go", "package main\n")
	repo.Commit("start")
	wt := filepath.Join(folder(t), "linked")
	repo.Git("worktree", "add", "-q", "-b", "side", wt)
	if err := os.Mkdir(filepath.Join(wt, "new"), 0o755); err != nil {
		t.Fatal(err)
	}

	owner := nytetest.New(t).Owner()
	add := func(id, path string) *nytetest.Result {
		return owner.Call("workspaces.add", params{"id": id, "path": path})
	}

	app := nytetest.NewID("workspace")
	for range 2 {
		if got := add(app, filepath.Join(wt, "app")).Decode[workspace](""); got.Path != filepath.Join(repo.Dir, "app") {
			t.Errorf("adding app in the worktree added %s, want app in the main checkout", got.Path)
		}
	}
	if got := add(nytetest.NewID("workspace"), filepath.Join(wt, "new")).Decode[workspace](""); got.Path != repo.Dir {
		t.Errorf("adding a folder only the worktree has added %s, want the main checkout %s", got.Path, repo.Dir)
	}
	add(nytetest.NewID("workspace"), wt).AssertCode(api.CodeConflict)

	bare := filepath.Join(folder(t), "bare.git")
	repo.Git("clone", "-q", "--bare", repo.Dir, bare)
	only := filepath.Join(folder(t), "only")
	gittest.At(t, bare).Git("worktree", "add", "-q", "-b", "third", only)
	if got := add(nytetest.NewID("workspace"), only).Decode[workspace](""); got.Path != only {
		t.Errorf("adding a bare repository's worktree added %s, want it as it is", got.Path)
	}
}

func TestBareAndNestedGitReposReportAccurateMain(t *testing.T) {
	t.Parallel()

	bareDir := folder(t)

	outer := gittest.New(t)
	nested := filepath.Join(outer.Dir, "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}

	owner := nytetest.New(t).Owner()
	next := owner.Watch("workspaces.watch", nil)
	defer stop(next)
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": bareDir}).AssertOK()
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": nested}).AssertOK()

	listed := until(next, func(got workspaceList) bool { return len(got.Workspaces) == 2 })
	if listed.Workspaces[0].Git {
		t.Errorf("a folder before git init --bare answered %+v, want git=false", listed.Workspaces[0])
	}
	gittest.At(t, bareDir).Git("init", "-q", "--bare")
	listed = until(next, func(got workspaceList) bool { return got.Workspaces[0].Git })
	if listed.Workspaces[0].Main != "" {
		t.Errorf("bare repo answered %+v, want git=true and empty main", listed.Workspaces[0])
	}
	if !listed.Workspaces[1].Git || listed.Workspaces[1].Main != outer.Dir {
		t.Errorf("nested folder before git init answered %+v, want main=%s", listed.Workspaces[1], outer.Dir)
	}

	gittest.At(t, nested).Git("init", "-q", "-b", "main")
	until(next, func(got workspaceList) bool { return got.Workspaces[1].Git && got.Workspaces[1].Main == nested })
}

func TestACheckoutWhoseGitFolderIsElsewhereIsItsOwnMain(t *testing.T) {
	t.Parallel()

	library, super := gittest.New(t), gittest.New(t)
	library.Write("lib.txt", "lib\n")
	library.Commit("start")
	super.Git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library.Dir, "sub")
	separate := folder(t)
	gittest.At(t, separate).Git("init", "-q", "--separate-git-dir", filepath.Join(folder(t), "git"))

	owner := nytetest.New(t).Owner()
	for _, path := range []string{filepath.Join(super.Dir, "sub"), separate} {
		if got := owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": path}).Decode[workspace](""); !got.Git || got.Main != path {
			t.Errorf("%s has the main checkout %q, want itself", path, got.Main)
		}
	}
}

func TestRemovingABusyWorkspaceKeepsItAndNeverDeletesTheChat(t *testing.T) {
	t.Parallel()
	owner := nytetest.New(t).Owner()
	next := owner.Watch("workspaces.watch", nil)
	defer stop(next)
	dir := folder(t)
	workspace, chat := nytetest.NewID("workspace"), nytetest.NewID("chat")
	owner.Call("workspaces.add", params{"id": workspace, "path": dir}).AssertOK()
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()
	owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "working"}).AssertOK()
	remove := params{"workspace": workspace}
	owner.Call("workspaces.remove", remove).JSON().Equals("kind", "busy")
	until(next, func(got workspaceList) bool { return len(got.Workspaces) == 1 })
	run := owner.Call("chats.read", params{"chat": chat}).String("runs.0.id")
	owner.Call("runs.stop", params{"chat": chat, "run": run}).AssertOK()
	owner.Call("workspaces.remove", remove).JSON().Equals("kind", "ok")
	until(next, func(got workspaceList) bool { return len(got.Workspaces) == 0 })
	owner.Call("chats.read", params{"chat": chat}).JSON().Equals("chat.folder", dir)
}

func TestAFolderLookedAtWhileGitInitMakesItsRepositoryIsLookedAtAgain(t *testing.T) {
	t.Parallel()

	outer := gittest.New(t)
	nested := filepath.Join(outer.Dir, "nested")
	if err := os.MkdirAll(filepath.Join(nested, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}

	owner := nytetest.New(t).Owner()
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": nested}).AssertOK()
	next := owner.Watch("workspaces.watch", nil)
	defer stop(next)
	until(next, func(got workspaceList) bool { return got.Workspaces[0].Main == outer.Dir })

	gittest.At(t, nested).Git("init", "-q", "-b", "main")
	until(next, func(got workspaceList) bool { return got.Workspaces[0].Main == nested })
}

func TestAFolderChoosesNoGitThatTellsWhatItIs(t *testing.T) { //nolint:paralleltest // It sets the PATH.
	repo := gittest.New(t)
	shims := shimtest.Install(t, map[string]string{"git": ""})
	repo.Write(".tool-versions", shims.Versions())
	repo.Commit("versions")
	shims.Use()

	owner := nytetest.New(t).Owner()
	added := owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": repo.Dir}).Decode[workspace]("")
	if ran := shims.Ran(); len(ran) > 0 || !added.Git {
		t.Errorf("adding the folder ran its own %q and said %+v, want none of them and a repository", ran, added)
	}
}
