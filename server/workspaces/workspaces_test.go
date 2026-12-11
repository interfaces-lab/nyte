package workspaces_test

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/nytetest"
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

	until(next, func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "b", "c", "d"}) })

	steps := []struct {
		change params
		want   []string
	}{
		{params{"workspace": made["c"], "pinned": true}, []string{"c", "a", "b", "d"}},
		{params{"workspace": made["a"], "pinned": true}, []string{"c", "a", "b", "d"}},
		{params{"workspace": made["a"], "position": 0}, []string{"a", "c", "b", "d"}},
		{params{"workspace": made["d"], "position": 0}, []string{"a", "c", "d", "b"}},
		{params{"workspace": made["b"], "position": 99}, []string{"a", "c", "d", "b"}},
		{params{"workspace": made["c"], "pinned": false}, []string{"a", "c", "d", "b"}},
		{params{"workspace": made["c"], "position": 3}, []string{"a", "d", "b", "c"}},
		{params{"workspace": made["b"], "name": "bee"}, []string{"a", "d", "bee", "c"}},
	}

	for _, step := range steps {
		owner.Call("workspaces.update", step.change).AssertOK()

		listed := owner.Call("workspaces.list", nil).Decode[workspaceList]("")

		if got := names(listed); !slices.Equal(got, step.want) {
			t.Fatalf("after workspaces.update %v the order is %v, want %v", step.change, got, step.want)
		}
	}

	pinned := until(next, func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "d", "bee", "c"}) })
	if !pinned.Workspaces[0].Pinned || pinned.Workspaces[1].Pinned {
		t.Errorf("only a should be pinned: %+v", pinned.Workspaces)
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

	if err := os.MkdirAll(repo.Dir+"/packages/app", 0o755); err != nil {
		t.Fatal(err)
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

func TestWorkspacesListReadsFreshDiskAndGitState(t *testing.T) {
	t.Parallel()

	plain := folder(t)
	owner := nytetest.New(t).Owner()
	space := nytetest.NewID("workspace")
	owner.Call("workspaces.add", params{"id": space, "path": plain}).AssertOK()

	listed := owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if len(listed.Workspaces) != 1 || !listed.Workspaces[0].Exists || listed.Workspaces[0].Git || listed.Workspaces[0].Main != "" {
		t.Fatalf("before git init, workspaces.list answered %+v", listed.Workspaces)
	}

	repo := gittest.At(t, plain)
	repo.Git("init", "-q", "-b", "main")
	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if !listed.Workspaces[0].Exists || !listed.Workspaces[0].Git || listed.Workspaces[0].Main != plain {
		t.Fatalf("right after git init, workspaces.list answered %+v, want git with main %s", listed.Workspaces, plain)
	}

	repo.Write("README.md", "hello\n")
	repo.Commit("start")

	wt := filepath.Join(folder(t), "linked")
	repo.Git("worktree", "add", "-q", "-b", "side", wt)
	owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": wt}).AssertOK()

	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if listed.Workspaces[0].Chats != 1 {
		t.Fatalf("right after adding linked worktree, chats = %d, want 1", listed.Workspaces[0].Chats)
	}

	moved := filepath.Join(folder(t), "moved")
	repo.Git("worktree", "move", wt, moved)
	owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": moved}).AssertOK()

	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if listed.Workspaces[0].Chats != 1 {
		t.Fatalf("right after moving linked worktree, chats = %d, want 1", listed.Workspaces[0].Chats)
	}

	repo.Git("worktree", "remove", moved)

	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if listed.Workspaces[0].Chats != 0 {
		t.Fatalf("right after removing linked worktree, chats = %d, want 0", listed.Workspaces[0].Chats)
	}

	if err := os.RemoveAll(plain); err != nil {
		t.Fatal(err)
	}

	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if listed.Workspaces[0].Exists || listed.Workspaces[0].Git || listed.Workspaces[0].Main != "" {
		t.Fatalf("right after removing the folder, workspaces.list answered %+v, want exists=false and git=false", listed.Workspaces)
	}
}

func TestBareAndNestedGitReposReportAccurateMain(t *testing.T) {
	t.Parallel()

	bareDir := folder(t)
	gittest.At(t, bareDir).Git("init", "-q", "--bare")

	outer := gittest.New(t)
	nested := filepath.Join(outer.Dir, "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}

	owner := nytetest.New(t).Owner()
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": bareDir}).AssertOK()
	owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": nested}).AssertOK()

	listed := owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if !listed.Workspaces[0].Git || listed.Workspaces[0].Main != "" {
		t.Fatalf("bare repo answered %+v, want git=true and empty main", listed.Workspaces[0])
	}

	if !listed.Workspaces[1].Git || listed.Workspaces[1].Main != outer.Dir {
		t.Fatalf("nested folder before git init answered %+v, want main=%s", listed.Workspaces[1], outer.Dir)
	}

	gittest.At(t, nested).Git("init", "-q", "-b", "main")

	listed = owner.Call("workspaces.list", nil).Decode[workspaceList]("")

	if !listed.Workspaces[1].Git || listed.Workspaces[1].Main != nested {
		t.Fatalf("nested folder after git init answered %+v, want main=%s", listed.Workspaces[1], nested)
	}
}

func TestWorkspacesWatchSharesUpdatesAndRestartsAfterIdle(t *testing.T) {
	t.Parallel()

	dir := folder(t)
	owner := nytetest.New(t).Owner()

	next1 := owner.Watch("workspaces.watch", nil)
	next2 := owner.Watch("workspaces.watch", nil)

	until(next1, func(got workspaceList) bool { return len(got.Workspaces) == 0 })
	until(next2, func(got workspaceList) bool { return len(got.Workspaces) == 0 })

	space := nytetest.NewID("workspace")
	owner.Call("workspaces.add", params{"id": space, "path": dir, "name": "first"}).AssertOK()

	hasName := func(name string) func(workspaceList) bool {
		return func(got workspaceList) bool { return len(got.Workspaces) == 1 && got.Workspaces[0].Name == name }
	}

	until(next1, hasName("first"))
	until(next2, hasName("first"))

	owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": dir}).AssertOK()

	hasChats := func(n int) func(workspaceList) bool {
		return func(got workspaceList) bool { return len(got.Workspaces) == 1 && got.Workspaces[0].Chats == n }
	}

	until(next1, hasChats(1))
	until(next2, hasChats(1))

	stop(next1)

	owner.Call("workspaces.update", params{"workspace": space, "name": "second"}).AssertOK()
	until(next2, hasName("second"))

	gittest.At(t, dir).Git("init", "-q")
	until(next2, func(got workspaceList) bool {
		return len(got.Workspaces) == 1 && got.Workspaces[0].Git && got.Workspaces[0].Main == dir
	})

	stop(next2)

	owner.Call("workspaces.update", params{"workspace": space, "name": "after-idle"}).AssertOK()
	owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": dir}).AssertOK()

	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}

	next3 := owner.Watch("workspaces.watch", nil)
	until(next3, func(got workspaceList) bool {
		return len(got.Workspaces) == 1 &&
			got.Workspaces[0].Name == "after-idle" &&
			got.Workspaces[0].Chats == 2 &&
			!got.Workspaces[0].Exists &&
			!got.Workspaces[0].Git
	})
	stop(next3)
}

func TestRemovingABusyWorkspaceKeepsItAndNeverDeletesTheChat(t *testing.T) {
	t.Parallel()
	owner := nytetest.New(t).Owner()
	dir := folder(t)
	workspace, chat := nytetest.NewID("workspace"), nytetest.NewID("chat")
	owner.Call("workspaces.add", params{"id": workspace, "path": dir}).AssertOK()
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()
	owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "working"}).AssertOK()
	remove := params{"workspace": workspace}
	owner.Call("workspaces.remove", remove).JSON().Equals("kind", "busy")
	owner.Call("workspaces.list", params{}).JSON().Count("workspaces", 1)
	run := owner.Call("chats.read", params{"chat": chat}).String("runs.0.id")
	owner.Call("runs.stop", params{"chat": chat, "run": run}).AssertOK()
	owner.Call("workspaces.remove", remove).JSON().Equals("kind", "ok")
	owner.Call("workspaces.list", params{}).JSON().Count("workspaces", 0)
	owner.Call("chats.read", params{"chat": chat}).JSON().Equals("turns.0.text", "working")
}
