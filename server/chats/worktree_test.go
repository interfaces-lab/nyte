package chats_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

type folderRow struct {
	ID      string `json:"id"`
	Folder  string `json:"folder"`
	Project string `json:"project"`
}

func (s *scene) folderOf(chat string) string {
	s.t.Helper()

	return s.placeOf(chat).Folder
}

func (s *scene) placeOf(chat string) folderRow {
	s.t.Helper()

	for _, row := range s.Owner().Call("chats.list", params{}).Decode[[]folderRow]("chats") {
		if row.ID == chat {
			return row
		}
	}
	s.t.Fatalf("chats.list has no %s", chat)

	return folderRow{}
}

func committed(t *testing.T) *gittest.Repo {
	t.Helper()

	repo := gittest.New(t)
	repo.Write("app/main.go", "package main\n")
	repo.Commit("first")

	return repo
}

func TestWorktreeChats(t *testing.T) {
	t.Parallel()

	t.Run("a chat in a worktree works in the same folder of a clean copy on a new branch, and a resend makes no second one", func(t *testing.T) {
		t.Parallel()

		repo := committed(t)
		repo.Write("app/main.go", "package main // edited\n")
		s := start(t)
		chat := newID("chat")
		asked := params{"id": chat, "folder": filepath.Join(repo.Dir, "app"), "worktree": params{"branch": "topic"}}

		s.Owner().Call("chats.create", asked).AssertOK()
		folder := s.folderOf(chat)
		s.Owner().Call("chats.create", asked).AssertOK()

		if s.folderOf(chat) != folder {
			t.Errorf("after a resend the chat's folder is %s; want %s still", s.folderOf(chat), folder)
		}
		if filepath.Base(folder) != "app" || strings.HasPrefix(folder, repo.Dir) {
			t.Fatalf("the chat's folder is %s; want app inside a work tree outside %s", folder, repo.Dir)
		}
		copied := gittest.At(t, folder)
		if on := strings.TrimSpace(string(copied.Git("branch", "--show-current"))); on != "topic" {
			t.Errorf("the work tree is on %q; want topic", on)
		}
		if text, err := os.ReadFile(filepath.Join(folder, "main.go")); err != nil || string(text) != "package main\n" {
			t.Errorf("main.go in the work tree reads %q, %v; want the committed text without the uncommitted edit", text, err)
		}
		if listed := strings.Count(string(repo.Git("worktree", "list")), "\n"); listed != 2 {
			t.Errorf("git worktree list has %d work trees; want the checkout and one copy", listed)
		}
	})

	t.Run("a chat that is refused leaves no work tree and no branch behind", func(t *testing.T) {
		t.Parallel()

		repo := committed(t)
		s := start(t)
		s.Engine().Call("engine.publish", params{"providers": []params{{"id": "p", "name": "P", "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{}}}}).AssertOK()
		used := newID("chat")
		s.Owner().Call("chats.create", params{"id": used, "folder": repo.Dir}).AssertOK()
		s.send(used, "hi", "")

		tree := params{"branch": "topic"}
		s.Owner().Call("chats.create", params{"id": newID("chat"), "folder": repo.Dir, "worktree": tree, "model": params{"provider": "p", "id": "gone"}}).AssertCode(api.CodeBadRequest)
		s.Owner().Call("chats.create", params{"id": used, "folder": repo.Dir, "worktree": tree}).AssertCode(api.CodeConflict)
		s.Owner().Call("chats.create", params{"id": newID("chat"), "folder": repo.Dir, "worktree": tree}).AssertOK()
	})

	t.Run("a chat in a worktree keeps its project, and so do its fork and one started from its folder, once the worktree is gone", func(t *testing.T) {
		t.Parallel()

		repo := committed(t)
		project := filepath.Join(repo.Dir, "app")
		s := start(t)
		first, within, plain, forked := newID("chat"), newID("chat"), newID("chat"), newID("chat")

		s.Owner().Call("chats.create", params{"id": first, "folder": project, "worktree": params{}}).AssertOK()
		folder := s.folderOf(first)
		s.Owner().Call("chats.create", params{"id": within, "folder": folder, "worktree": params{}}).AssertOK()
		s.Owner().Call("chats.create", params{"id": plain, "folder": project}).AssertOK()
		s.send(first, "hi", "steer")
		s.claims()
		s.held.Finish()
		s.Owner().Call("chats.fork", params{"chat": first, "id": forked}).AssertOK()
		repo.Git("worktree", "remove", "--force", filepath.Dir(folder))

		for name, chat := range map[string]string{"the chat": first, "one started from its folder": within, "its fork": forked} {
			if got := s.placeOf(chat).Project; got != project {
				t.Errorf("%s has the project %q; want %q", name, got, project)
			}
		}
		if got := s.placeOf(plain).Project; got != "" {
			t.Errorf("a chat in the main checkout has the project %q; want none, as it belongs to its folder", got)
		}
	})

	t.Run("without a branch the chat's ID names it, and from picks where it starts", func(t *testing.T) {
		t.Parallel()

		repo := committed(t)
		repo.Git("switch", "-q", "-c", "base")
		repo.Write("base.txt", "on base\n")
		repo.Commit("base")
		repo.Git("switch", "-q", "main")
		s := start(t)
		chat := newID("chat")

		s.Owner().Call("chats.create", params{"id": chat, "folder": repo.Dir, "worktree": params{"from": "base"}}).AssertOK()

		copied := gittest.At(t, s.folderOf(chat))
		if on, want := strings.TrimSpace(string(copied.Git("branch", "--show-current"))), "nyte/"+chat[len(chat)-8:]; on != want {
			t.Errorf("the work tree is on %q; want %q", on, want)
		}
		if _, err := os.Stat(filepath.Join(copied.Dir, "base.txt")); err != nil {
			t.Errorf("the work tree has no base.txt, so it didn't start at base: %v", err)
		}
	})

	t.Run("a branch git can't make, or a worktree beside a chat, is refused", func(t *testing.T) {
		t.Parallel()

		repo := committed(t)
		repo.Git("branch", "taken")
		s := start(t)
		parent := newID("chat")
		s.Owner().Call("chats.create", params{"id": parent, "folder": repo.Dir}).AssertOK()

		s.Owner().Call("chats.create", params{"id": newID("chat"), "folder": repo.Dir, "worktree": params{"branch": "taken"}}).AssertCode(api.CodeConflict)
		s.Owner().Call("chats.create", params{"id": newID("chat"), "side_of": parent, "worktree": params{}}).AssertCode(api.CodeBadRequest)
	})
}
