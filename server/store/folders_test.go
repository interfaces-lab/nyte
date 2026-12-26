package store_test

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"regexp"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func inFolder(folder string) store.Chat {
	return store.Chat{ID: id.NewChat(), Title: "counted", Folder: folder, CreatedAt: time.Now().UTC()}
}

func openCounted(t *testing.T) *store.Store {
	t.Helper()

	s, err := store.Open(t.Context(), storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func insertChats(ctx context.Context, s *store.Store, chats ...store.Chat) error {
	return s.Write(ctx, func(tx *store.Tx) error {
		for _, chat := range chats {
			if err := store.InsertChat(ctx, tx, chat); err != nil {
				return err
			}
		}
		return nil
	})
}

func folderCounts(t *testing.T, s *store.Store) map[string]int {
	t.Helper()

	counts, err := s.ChatsByFolder(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return counts
}

func TestFolderCountsAreThoseAFreshQueryGives(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s := openCounted(t)
	undo := errors.New("undo")

	root, second, none := inFolder("/code/a"), inFolder("/code/b"), inFolder("")
	linked := inFolder("/worktrees/a")
	linked.Project = "/code/a"
	homeless := inFolder("")
	homeless.Project = "/code/a"
	odd := inFolder("/code/ü 'quoted'/")
	message := id.NewEntry()
	var run store.Run

	side := inFolder("/code/a")
	side.Side = &store.Side{Chat: root.ID}
	fork := inFolder("/code/a")
	fork.Fork = &store.Fork{Chat: root.ID, Entry: &message}
	child := inFolder("/code/b")
	long := inFolder("/code/long")

	insert := func(chat *store.Chat) func(*store.Tx) error {
		return func(tx *store.Tx) error { return store.InsertChat(ctx, tx, *chat) }
	}
	steps := []struct {
		name string
		// held says the counts are kept from before the step.
		held  bool
		fails error
		write func(*store.Tx) error
	}{
		{name: "nothing", held: true, write: func(*store.Tx) error { return nil }},
		{name: "a root", write: insert(&root)},
		{name: "a root elsewhere", write: insert(&second)},
		{name: "a root without a folder", write: insert(&none)},
		{name: "a root in a linked worktree", write: insert(&linked)},
		{name: "a project without a folder", write: insert(&homeless)},
		{name: "an odd folder", write: insert(&odd)},
		{name: "a turn", held: true, write: func(tx *store.Tx) (err error) {
			run, _, err = ranTurn(ctx, tx, root.ID, message, nil, 3)
			return err
		}},
		{name: "a fork", write: func(tx *store.Tx) error {
			original, _, err := store.ReadOriginal[benchMessage](ctx, tx, root.ID, message)
			return errors.Join(err, store.InsertChat(ctx, tx, fork), store.CopyPath(ctx, tx, original, fork.ID))
		}},
		{name: "a side chat", held: true, write: insert(&side)},
		{name: "a subagent", held: true, write: func(tx *store.Tx) error {
			child.Parent = &store.Parent{Chat: root.ID, Run: run.ID, Call: "call"}
			return store.InsertChat(ctx, tx, child)
		}},
		{name: "a subagent asked again", held: true, write: func(tx *store.Tx) error {
			return store.SetParent(ctx, tx, child.ID, store.Parent{Chat: root.ID, Run: run.ID, Call: "again"})
		}},
		{name: "a rename and a pin", held: true, write: func(tx *store.Tx) error {
			return errors.Join(store.RenameChat(ctx, tx, root.ID, "new"), store.PinChat(ctx, tx, root.ID, new(true)))
		}},
		{name: "an archive", write: func(tx *store.Tx) error { return store.SetArchived(ctx, tx, second.ID, true) }},
		{name: "a root taken back", held: true, fails: undo, write: func(tx *store.Tx) error {
			return errors.Join(store.InsertChat(ctx, tx, inFolder("/code/a")), undo)
		}},
		{name: "a deletion taken back", held: true, fails: undo, write: func(tx *store.Tx) error {
			return errors.Join(store.DeleteChats(ctx, tx, []id.Chat{second.ID}), undo)
		}},
		{name: "a deletion marked", held: true, write: func(tx *store.Tx) error {
			return store.MarkDeleted(ctx, tx, []id.Chat{root.ID, side.ID, child.ID})
		}},
		{name: "a deletion finished", write: func(tx *store.Tx) error {
			return store.RemoveDeleted(ctx, tx, []id.Chat{side.ID, child.ID, root.ID})
		}},
		{name: "a folder's last chat deleted", write: func(tx *store.Tx) error {
			return store.DeleteChats(ctx, tx, []id.Chat{second.ID})
		}},
		{name: "a chat added and deleted at once", write: func(tx *store.Tx) error {
			return errors.Join(store.InsertChat(ctx, tx, long), store.DeleteChats(ctx, tx, []id.Chat{long.ID}))
		}},
	}
	folderCounts(t, s)
	for _, step := range steps {
		if err := s.Write(ctx, step.write); !errors.Is(err, step.fails) {
			t.Fatalf("%s: %v", step.name, err)
		}
		s.TakeCosts()
		got := folderCounts(t, s)
		if asked := s.TakeCosts().Statements; (asked == 0) != step.held {
			t.Errorf("after %s the counts took %d statements; held is %t", step.name, asked, step.held)
		}
		want, err := store.CountChatsByFolder(ctx, s)
		if err != nil {
			t.Fatal(err)
		}
		if !maps.Equal(got, want) {
			t.Errorf("after %s the counts are %v, want %v", step.name, got, want)
		}
		got["/code/a"] = 99
		if again := folderCounts(t, s); !maps.Equal(again, want) {
			t.Errorf("after %s a caller changed the counts held to %v", step.name, again)
		}
	}
}

func TestAWriteTakenBackBesideOthersChangesNoFolderCounts(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s := openCounted(t)
	undo := errors.New("undo")

	insert := func(folder string) func(*store.Tx) error {
		return func(tx *store.Tx) error { return store.InsertChat(ctx, tx, inFolder(folder)) }
	}
	takenBack := func(tx *store.Tx) error { return errors.Join(insert("/code/undone")(tx), undo) }
	// commits makes one commit of the writes, in order.
	commits := func(writes ...func(*store.Tx) error) {
		release := make(chan struct{})
		holder := s.HoldWriter("holder", release)
		var under sync.WaitGroup
		for n, write := range writes {
			under.Go(func() {
				if err := s.Write(ctx, write); err != nil && !errors.Is(err, undo) {
					t.Error(err)
				}
			})
			s.WaitQueued(n + 1)
		}
		s.TakeCosts()
		close(release)
		if err := <-holder; err != nil {
			t.Fatal(err)
		}
		under.Wait()
		if made := s.TakeCosts().Commits; made != 1 {
			t.Fatalf("%d writes took %d commits, want 1", len(writes), made)
		}
	}

	folderCounts(t, s)
	commits(func(*store.Tx) error { return nil }, takenBack)
	if got, asked := folderCounts(t, s), s.TakeCosts().Statements; len(got) != 0 || asked != 0 {
		t.Errorf("after a chat was taken back the counts are %v and took %d statements, want none of either", got, asked)
	}

	commits(insert("/code/a"), takenBack, insert("/code/b"))
	if got, want := folderCounts(t, s), map[string]int{"/code/a": 1, "/code/b": 1}; !maps.Equal(got, want) {
		t.Errorf("the counts are %v, want %v", got, want)
	}
}

func TestFolderCountsReadBeforeACommitAreNotHeldAfterIt(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s := openCounted(t)
	if err := insertChats(ctx, s, inFolder("/code/a")); err != nil {
		t.Fatal(err)
	}

	commits := sync.OnceFunc(func() {
		if err := insertChats(ctx, s, inFolder("/code/a")); err != nil {
			t.Error(err)
		}
	})
	s.AfterQuery(commits)

	if got := folderCounts(t, s); got["/code/a"] != 1 {
		t.Fatalf("the count that began before the commit is %v; want the 1 chat there was, or this test has no race", got)
	}
	if got := folderCounts(t, s); got["/code/a"] != 2 {
		t.Errorf("after the commit the count is %v, want 2 chats: a count that began before it was held", got)
	}
}

func TestAChatIsCountedAsSoonAsItsWriteReturns(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s := openCounted(t)

	done := make(chan struct{})
	var readers, writers sync.WaitGroup
	for range 4 {
		readers.Go(func() {
			for {
				select {
				case <-done:
					return
				default:
				}
				if _, err := s.ChatsByFolder(ctx); err != nil {
					t.Error(err)
					return
				}
			}
		})
	}
	for n := range 4 {
		writers.Go(func() {
			folder, left := fmt.Sprintf("/code/%d", n), 0
			write := func(by int, change func(*store.Tx) error) error {
				if err := s.Write(ctx, change); err != nil {
					return err
				}
				left += by
				counts, err := s.ChatsByFolder(ctx)
				if err == nil && counts[folder] != left {
					err = fmt.Errorf("a write returned and %s counts %d chats, want %d", folder, counts[folder], left)
				}
				return err
			}
			for range 50 {
				gone := inFolder(folder)
				for _, chat := range []store.Chat{inFolder(folder), gone} {
					if err := write(1, func(tx *store.Tx) error { return store.InsertChat(ctx, tx, chat) }); err != nil {
						t.Error(err)
						return
					}
				}
				if err := write(-1, func(tx *store.Tx) error { return store.DeleteChats(ctx, tx, []id.Chat{gone.ID}) }); err != nil {
					t.Error(err)
					return
				}
			}
		})
	}
	writers.Wait()
	close(done)
	readers.Wait()
}

func TestOnlyTheQueriesThatRecountMoveAChatBetweenFolders(t *testing.T) {
	t.Parallel()

	source, err := os.ReadFile("queries.sql")
	if err != nil {
		t.Fatal(err)
	}
	moves := regexp.MustCompile(`(?is)\bINSERT\s+(OR\s+\w+\s+)?INTO\s+chats\b|\bDELETE\s+FROM\s+chats\b|\bUPDATE\s+(OR\s+\w+\s+)?chats\s+SET\b[^;]*?\b(folder|project_folder|parent|archived)\s*=`)
	found := map[string]bool{}
	for _, query := range regexp.MustCompile(`(?ms)^-- name: (\w+) :\w+\n(.*?;)`).FindAllSubmatch(source, -1) {
		if moves.Match(query[2]) {
			found[string(query[1])] = true
		}
	}
	if want := map[string]bool{"InsertChat": true, "DeleteChats": true, "SetArchived": true}; !maps.Equal(found, want) {
		t.Errorf("%v add, remove, archive or move chats, want %v: a write that does has to set tx.recount, or ChatsByFolder in store/chats.go keeps old counts", found, want)
	}
}
