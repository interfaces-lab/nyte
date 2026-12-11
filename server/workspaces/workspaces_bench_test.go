package workspaces_test

import (
	"encoding/json/v2"
	"os"
	"path/filepath"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspaces"
)

func openBenchRegistry(b *testing.B, paths []string, chatFolders []string) *api.Registry {
	b.Helper()

	s, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = s.Close() })

	spaces := workspaces.New(s, "")
	reg := api.NewRegistry(spaces.Methods()...)

	for _, dir := range paths {
		raw, marshalErr := json.Marshal(map[string]string{
			"id":   "workspace_" + uuid.NewV7().String(),
			"path": dir,
		})
		if marshalErr != nil {
			b.Fatal(marshalErr)
		}

		if _, apiErr := reg.Call(b.Context(), api.Owner{}, "workspaces.add", raw, nil); apiErr != nil {
			b.Fatal(apiErr)
		}
	}

	if len(chatFolders) > 0 {
		err = s.Write(b.Context(), func(tx *store.Tx) error {
			for _, folder := range chatFolders {
				var chatID id.Chat
				if parseErr := chatID.UnmarshalText([]byte("chat_" + uuid.NewV7().String())); parseErr != nil {
					return parseErr
				}

				if insertErr := store.InsertChat(b.Context(), tx, store.Chat{
					ID:        chatID,
					Title:     "bench",
					Folder:    folder,
					CreatedAt: time.Now(),
				}); insertErr != nil {
					return insertErr
				}
			}

			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
	}

	return reg
}

func benchFolder(b *testing.B) string {
	b.Helper()

	dir, err := filepath.EvalSymlinks(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}

	return dir
}

func BenchmarkWorkspacesListPlainFolders(b *testing.B) {
	paths := make([]string, 4)
	for i := range paths {
		paths[i] = benchFolder(b)
	}

	reg := openBenchRegistry(b, paths, paths)
	ctx := b.Context()

	if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkWorkspacesListGitRepos(b *testing.B) {
	paths := make([]string, 4)
	chatFolders := make([]string, 0, 6)

	for i := range paths {
		repo := gittest.New(b)
		repo.Write("README.md", "hello\n")
		repo.Commit("init")

		if i == 0 {
			wt := filepath.Join(benchFolder(b), "side")
			repo.Git("worktree", "add", "-q", "-b", "side", wt)
			chatFolders = append(chatFolders, wt)
		}

		paths[i] = repo.Dir
		chatFolders = append(chatFolders, repo.Dir)
	}

	reg := openBenchRegistry(b, paths, chatFolders)
	ctx := b.Context()

	if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkWorkspacesListMixed(b *testing.B) {
	repo1 := gittest.New(b)
	repo1.Write("README.md", "hello\n")
	repo1.Commit("init")
	wt := filepath.Join(benchFolder(b), "side")
	repo1.Git("worktree", "add", "-q", "-b", "side", wt)

	sub := filepath.Join(repo1.Dir, "packages", "app")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		b.Fatal(err)
	}

	repo2 := gittest.New(b)
	repo2.Write("README.md", "world\n")
	repo2.Commit("init")

	plain1, plain2 := benchFolder(b), benchFolder(b)
	paths := []string{repo1.Dir, sub, repo2.Dir, plain1, plain2}
	chatFolders := []string{repo1.Dir, sub, wt, filepath.Join(wt, "packages", "app"), repo2.Dir, plain1, plain2}

	reg := openBenchRegistry(b, paths, chatFolders)
	ctx := b.Context()

	if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "workspaces.list", nil, nil); err != nil {
			b.Fatal(err)
		}
	}
}
