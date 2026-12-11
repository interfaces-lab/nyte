package workspace_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func serveWorkspace(t *testing.T, files *workspace.Workspace) *rig {
	t.Helper()
	sockets, err := os.MkdirTemp("/tmp", "ni-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })
	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	socket := filepath.Join(sockets, "o")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, api.NewRegistry(files.Methods()...), log, connections.Socket{Path: socket, Admit: connections.Owner})
	}()
	t.Cleanup(func() {
		stopServing()
		if err := errors.Join(<-served, files.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})
	deadline := time.Now().Add(within)
	for {
		owner, err := client.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = owner.Close() })
			return &rig{owner: owner, socket: socket}
		}
		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}
		time.Sleep(time.Millisecond)
	}
}

func watching[E any](ctx context.Context, t *testing.T, r *rig, method string, input params) <-chan E {
	t.Helper()
	events := make(chan E)
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		defer close(events)
		_ = r.owner.Stream(ctx, method, input, func(event jsontext.Value) error {
			var got E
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
	t.Cleanup(func() { <-ended })
	return events
}

func eventually(t *testing.T, what string, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(within)
	for !done() {
		if time.Now().After(deadline) {
			t.Fatalf("not within %v: %s", within, what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAFolderNobodyFollowsIsLetGoOnceItHasBeenIdle(t *testing.T) {
	t.Parallel()
	files := workspace.NewIdle(workspace.Options{Dir: realTempDir(t)}, 50*time.Millisecond)
	r := serveWorkspace(t, files)

	kept, idle, listedOnly := gittest.New(t), gittest.New(t), realTempDir(t)
	for _, repo := range []*gittest.Repo{kept, idle} {
		repo.Write("a.txt", "a\n")
		repo.Commit("base")
	}

	following, stop := context.WithCancel(t.Context())
	defer stop()
	watchTree, stopTree := context.WithCancel(t.Context())
	defer stopTree()

	watched := watching[workspace.Change](following, t, r, "git.watch", params{"folder": kept.Dir})
	await(t, watched, "the first event", func(workspace.Change) bool { return true })

	treeEvents := watching[workspace.Listed](watchTree, t, r, "files.watch", params{"folder": listedOnly})
	select {
	case <-treeEvents:
	case <-time.After(within):
		t.Fatal("files.watch sent nothing")
	}

	var opened workspace.Revision
	select {
	case opened = <-watching[workspace.Revision](following, t, r, "documents.open", params{"folder": kept.Dir, "path": "a.txt"}):
	case <-time.After(within):
		t.Fatal("documents.open sent nothing")
	}
	call[struct{}](t, r, "documents.change", params{"folder": kept.Dir, "path": "a.txt", "version": opened.Version, "changes": []params{{"text": "unsaved\n"}}})

	call[workspace.Change](t, r, "git.status", params{"folder": idle.Dir})
	call[workspace.Listed](t, r, "files.list", params{"folder": idle.Dir})

	followed := func(repos, trees []string) func() bool {
		wantRepos, wantTrees := slices.Clone(repos), slices.Clone(trees)
		slices.Sort(wantRepos)
		slices.Sort(wantTrees)
		return func() bool {
			nowRepos, nowTrees := files.Followed()
			return slices.Equal(nowRepos, wantRepos) && slices.Equal(nowTrees, wantTrees)
		}
	}

	eventually(t, "the repository and folder only a finished call used are let go, and the watched ones kept", followed([]string{kept.Dir}, []string{kept.Dir, listedOnly}))

	stopTree()
	eventually(t, "the files.watch folder is let go once its watch ended", followed([]string{kept.Dir}, []string{kept.Dir}))

	kept.Write("b.txt", "b\n")
	await(t, watched, "b.txt, after the idle one was let go", func(event workspace.Change) bool {
		_, ok := listed(event, "b.txt")
		return ok
	})

	stop()
	eventually(t, "the repository is let go once its watch ended, while the unsaved document keeps its folder", followed(nil, []string{kept.Dir}))

	call[struct{}](t, r, "documents.save", params{"folder": kept.Dir, "path": "a.txt"})
	eventually(t, "the folder is let go once its document is saved", followed(nil, nil))
}
