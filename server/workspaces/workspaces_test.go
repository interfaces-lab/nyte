package workspaces_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspaces"
)

type params = map[string]any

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

type rig struct {
	owner *client.Client
	store *store.Store
}

func start(t *testing.T, home string) rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nw-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	spaces := workspaces.New(s, home)
	registry := api.NewRegistry(spaces.Methods()...)

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket := filepath.Join(sockets, "o")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, registry, log, connections.Socket{Path: ownerSocket, Admit: connections.Owner})
	}()

	t.Cleanup(func() {
		stopServing()

		if closeErr := errors.Join(<-served, s.Close()); closeErr != nil {
			t.Errorf("the server stopped with %v", closeErr)
		}
	})

	deadline := time.Now().Add(10 * time.Second)

	for {
		c, dialErr := client.Dial(t.Context(), ownerSocket)
		if dialErr == nil {
			t.Cleanup(func() { _ = c.Close() })

			return rig{owner: c, store: s}
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", ownerSocket, dialErr)
		}

		time.Sleep(time.Millisecond)
	}
}

func (r rig) call(t *testing.T, method string, input params, result any) {
	t.Helper()

	if err := r.owner.Call(t.Context(), method, input, result); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

func (r rig) refused(t *testing.T, method string, input params, code api.Code) {
	t.Helper()

	err := r.owner.Call(t.Context(), method, input, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != code {
		t.Errorf("%s %v answered %v, want %s", method, input, err, code)
	}
}

func (r rig) addChat(t *testing.T, folder string) id.Chat {
	t.Helper()

	var chatID id.Chat
	if err := chatID.UnmarshalText([]byte(newID("chat"))); err != nil {
		t.Fatal(err)
	}

	err := r.store.Write(t.Context(), func(tx *store.Tx) error {
		return store.InsertChat(t.Context(), tx, store.Chat{
			ID:        chatID,
			Title:     "test",
			Folder:    folder,
			CreatedAt: time.Now(),
		})
	})
	if err != nil {
		t.Fatal(err)
	}

	return chatID
}

func (r rig) setTrust(t *testing.T, folder string, trusted bool) {
	t.Helper()

	err := r.store.Write(t.Context(), func(tx *store.Tx) error {
		return store.PutTrust(t.Context(), tx, folder, trusted)
	})
	if err != nil {
		t.Fatal(err)
	}
}

func openWatch(t *testing.T, r rig) (func(what string, holds func(workspaceList) bool) workspaceList, func()) {
	t.Helper()

	ctx, cancel := context.WithCancel(t.Context())
	events := make(chan workspaceList)
	ended := make(chan error, 1)

	go func() {
		ended <- r.owner.Stream(ctx, "workspaces.watch", nil, func(event jsontext.Value) error {
			var got workspaceList
			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			select {
			case events <- got:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}, nil)
	}()

	stop := sync.OnceFunc(func() {
		cancel()

		if err := <-ended; !errors.Is(err, context.Canceled) {
			t.Errorf("workspaces.watch ended with %v, want it canceled", err)
		}
	})

	t.Cleanup(stop)

	return func(what string, holds func(workspaceList) bool) workspaceList {
		t.Helper()

		timeout := time.NewTimer(10 * time.Second)
		defer timeout.Stop()

		var last workspaceList

		for {
			select {
			case last = <-events:
				if holds(last) {
					return last
				}
			case <-timeout.C:
				t.Fatalf("workspaces.watch never sent %s; its last event was %+v", what, last)
			}
		}
	}, stop
}

func watch(t *testing.T, r rig) func(what string, holds func(workspaceList) bool) workspaceList {
	t.Helper()

	next, _ := openWatch(t, r)

	return next
}

func folder(t *testing.T) string {
	t.Helper()

	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

func newID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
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

	r := start(t, "")
	next := watch(t, r)
	next("an empty list", func(got workspaceList) bool { return got.Workspaces != nil && len(got.Workspaces) == 0 })

	dirs := map[string]string{}
	made := map[string]string{}

	for _, name := range []string{"a", "b", "c", "d"} {
		dirs[name], made[name] = folder(t), newID("workspace")

		var added workspace

		r.call(t, "workspaces.add", params{"id": made[name], "path": dirs[name], "name": name}, &added)

		if want := (workspace{ID: made[name], Path: dirs[name], Name: name, Exists: true}); added != want {
			t.Errorf("workspaces.add answered %+v, want %+v", added, want)
		}
	}

	var again workspace

	r.call(t, "workspaces.add", params{"id": made["a"], "path": dirs["a"] + "/", "name": "other"}, &again)

	if again.Name != "a" {
		t.Errorf("adding a again answered %+v, want the workspace as it was", again)
	}

	r.refused(t, "workspaces.add", params{"id": made["a"], "path": dirs["b"]}, api.CodeConflict)
	r.refused(t, "workspaces.add", params{"id": newID("workspace"), "path": dirs["b"]}, api.CodeConflict)
	r.refused(t, "workspaces.add", params{"id": newID("workspace"), "path": "relative"}, api.CodeBadRequest)
	r.refused(t, "workspaces.add", params{"id": newID("workspace"), "path": dirs["a"] + "/missing"}, api.CodeBadRequest)
	r.refused(t, "workspaces.add", params{"id": newID("workspace"), "path": dirs["a"], "name": "   "}, api.CodeBadRequest)

	next("the four in the order added", func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "b", "c", "d"}) })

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
		r.call(t, "workspaces.update", step.change, nil)

		var listed workspaceList

		r.call(t, "workspaces.list", nil, &listed)

		if got := names(listed); !slices.Equal(got, step.want) {
			t.Fatalf("after workspaces.update %v the order is %v, want %v", step.change, got, step.want)
		}
	}

	pinned := next("a pinned first", func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "d", "bee", "c"}) })
	if !pinned.Workspaces[0].Pinned || pinned.Workspaces[1].Pinned {
		t.Errorf("only a should be pinned: %+v", pinned.Workspaces)
	}

	r.refused(t, "workspaces.update", params{"workspace": newID("workspace"), "pinned": true}, api.CodeNotFound)
	r.refused(t, "workspaces.update", params{"workspace": made["a"]}, api.CodeBadRequest)
	r.refused(t, "workspaces.update", params{"workspace": made["a"], "name": "  "}, api.CodeBadRequest)

	r.call(t, "workspaces.remove", params{"workspace": made["d"]}, nil)
	r.call(t, "workspaces.remove", params{"workspace": made["d"]}, nil)

	next("d gone", func(got workspaceList) bool { return slices.Equal(names(got), []string{"a", "bee", "c"}) })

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
	r := start(t, "")
	next := watch(t, r)

	whole, app, other := newID("workspace"), newID("workspace"), newID("workspace")
	r.call(t, "workspaces.add", params{"id": whole, "path": repo.Dir}, nil)
	r.call(t, "workspaces.add", params{"id": app, "path": repo.Dir + "/packages/app"}, nil)
	r.call(t, "workspaces.add", params{"id": other, "path": plain}, nil)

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
		r.addChat(t, at)
	}

	got := next("the chats counted", func(got workspaceList) bool {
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

	r.setTrust(t, repo.Dir, true)
	r.setTrust(t, repo.Dir+"/packages/app", false)

	got = next("the checkout trusted", func(got workspaceList) bool { return got.Workspaces[0].Trusted })
	if got.Workspaces[1].Trusted || got.Workspaces[2].Trusted {
		t.Errorf("trust reached a folder decided otherwise or outside: %+v", got.Workspaces)
	}

	gittest.At(t, plain).Git("init", "-q")
	next("the plain folder in git", func(got workspaceList) bool { return got.Workspaces[2].Git && got.Workspaces[2].Main == plain })

	if err := os.RemoveAll(plain); err != nil {
		t.Fatal(err)
	}

	next("the plain folder gone", func(got workspaceList) bool { return !got.Workspaces[2].Exists && !got.Workspaces[2].Git })
}

func TestWorkspacesListReadsFreshDiskAndGitState(t *testing.T) {
	t.Parallel()

	plain := folder(t)
	r := start(t, "")
	space := newID("workspace")
	r.call(t, "workspaces.add", params{"id": space, "path": plain}, nil)

	var listed workspaceList

	r.call(t, "workspaces.list", nil, &listed)

	if len(listed.Workspaces) != 1 || !listed.Workspaces[0].Exists || listed.Workspaces[0].Git || listed.Workspaces[0].Main != "" {
		t.Fatalf("before git init, workspaces.list answered %+v", listed.Workspaces)
	}

	repo := gittest.At(t, plain)
	repo.Git("init", "-q", "-b", "main")
	r.call(t, "workspaces.list", nil, &listed)

	if !listed.Workspaces[0].Exists || !listed.Workspaces[0].Git || listed.Workspaces[0].Main != plain {
		t.Fatalf("right after git init, workspaces.list answered %+v, want git with main %s", listed.Workspaces, plain)
	}

	repo.Write("README.md", "hello\n")
	repo.Commit("start")

	wt := filepath.Join(folder(t), "linked")
	repo.Git("worktree", "add", "-q", "-b", "side", wt)
	r.addChat(t, wt)

	r.call(t, "workspaces.list", nil, &listed)

	if listed.Workspaces[0].Chats != 1 {
		t.Fatalf("right after adding linked worktree, chats = %d, want 1", listed.Workspaces[0].Chats)
	}

	moved := filepath.Join(folder(t), "moved")
	repo.Git("worktree", "move", wt, moved)
	r.addChat(t, moved)

	r.call(t, "workspaces.list", nil, &listed)

	if listed.Workspaces[0].Chats != 1 {
		t.Fatalf("right after moving linked worktree, chats = %d, want 1", listed.Workspaces[0].Chats)
	}

	repo.Git("worktree", "remove", moved)

	r.call(t, "workspaces.list", nil, &listed)

	if listed.Workspaces[0].Chats != 0 {
		t.Fatalf("right after removing linked worktree, chats = %d, want 0", listed.Workspaces[0].Chats)
	}

	if err := os.RemoveAll(plain); err != nil {
		t.Fatal(err)
	}

	r.call(t, "workspaces.list", nil, &listed)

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

	r := start(t, "")
	r.call(t, "workspaces.add", params{"id": newID("workspace"), "path": bareDir}, nil)
	r.call(t, "workspaces.add", params{"id": newID("workspace"), "path": nested}, nil)

	var listed workspaceList

	r.call(t, "workspaces.list", nil, &listed)

	if !listed.Workspaces[0].Git || listed.Workspaces[0].Main != "" {
		t.Fatalf("bare repo answered %+v, want git=true and empty main", listed.Workspaces[0])
	}

	if !listed.Workspaces[1].Git || listed.Workspaces[1].Main != outer.Dir {
		t.Fatalf("nested folder before git init answered %+v, want main=%s", listed.Workspaces[1], outer.Dir)
	}

	gittest.At(t, nested).Git("init", "-q", "-b", "main")

	r.call(t, "workspaces.list", nil, &listed)

	if !listed.Workspaces[1].Git || listed.Workspaces[1].Main != nested {
		t.Fatalf("nested folder after git init answered %+v, want main=%s", listed.Workspaces[1], nested)
	}
}

func TestWorkspacesWatchSharesUpdatesAndRestartsAfterIdle(t *testing.T) {
	t.Parallel()

	dir := folder(t)
	r := start(t, "")

	next1, stop1 := openWatch(t, r)
	next2, stop2 := openWatch(t, r)

	next1("an empty list", func(got workspaceList) bool { return len(got.Workspaces) == 0 })
	next2("an empty list", func(got workspaceList) bool { return len(got.Workspaces) == 0 })

	space := newID("workspace")
	r.call(t, "workspaces.add", params{"id": space, "path": dir, "name": "first"}, nil)

	hasName := func(name string) func(workspaceList) bool {
		return func(got workspaceList) bool { return len(got.Workspaces) == 1 && got.Workspaces[0].Name == name }
	}

	next1("the added workspace", hasName("first"))
	next2("the added workspace", hasName("first"))

	r.addChat(t, dir)

	hasChats := func(n int) func(workspaceList) bool {
		return func(got workspaceList) bool { return len(got.Workspaces) == 1 && got.Workspaces[0].Chats == n }
	}

	next1("the chat counted", hasChats(1))
	next2("the chat counted", hasChats(1))

	stop1()

	r.call(t, "workspaces.update", params{"workspace": space, "name": "second"}, nil)
	next2("the updated name after one watcher left", hasName("second"))

	gittest.At(t, dir).Git("init", "-q")
	next2("the folder in git", func(got workspaceList) bool {
		return len(got.Workspaces) == 1 && got.Workspaces[0].Git && got.Workspaces[0].Main == dir
	})

	stop2()

	r.call(t, "workspaces.update", params{"workspace": space, "name": "after-idle"}, nil)
	r.addChat(t, dir)

	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}

	next3, stop3 := openWatch(t, r)
	next3("the fresh state after idle", func(got workspaceList) bool {
		return len(got.Workspaces) == 1 &&
			got.Workspaces[0].Name == "after-idle" &&
			got.Workspaces[0].Chats == 2 &&
			!got.Workspaces[0].Exists &&
			!got.Workspaces[0].Git
	})
	stop3()
}
