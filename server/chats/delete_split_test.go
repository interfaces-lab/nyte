package chats_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// A chat too big for one write is deleted a slice at a time, and a slice can
// start between the messages that started one run.
func TestAChatIsDeletedWhereverASliceStarts(t *testing.T) {
	t.Parallel()

	t.Run("when asked", func(t *testing.T) {
		t.Parallel()

		s, big := splitBySlice(t, func(context.Context, *store.Tx, id.Chat) error { return nil })
		s.Owner().Call("chats.delete", params{"chat": big}).AssertOK()
		s.Restart()
		s.Owner().Call("chats.read", params{"chat": big}).AssertCode(api.CodeNotFound)
	})

	// An older server marked the chat deleted, failed to remove it, and then
	// failed to start.
	t.Run("when a server before this one could not", func(t *testing.T) {
		t.Parallel()

		s, big := splitBySlice(t, func(ctx context.Context, tx *store.Tx, big id.Chat) error {
			return store.MarkDeleted(ctx, tx, []id.Chat{big})
		})
		s.Owner().Call("chats.read", params{"chat": big}).AssertCode(api.CodeNotFound)
	})
}

// splitBySlice starts a server on a chat whose first slice to delete starts at
// the second of the two messages that started its run.
func splitBySlice(t *testing.T, then func(context.Context, *store.Tx, id.Chat) error) (*scene, string) {
	t.Helper()

	s := start(t)
	s.Close()
	ctx := t.Context()
	db, err := store.Open(ctx, filepath.Join(s.Home(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	big := id.NewChat()
	if err := db.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: big, CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		run := id.NewRun()
		var head *id.Entry
		for n := range 1001 {
			role := chats.RoleAssistant
			if n < 2 {
				role = chats.RoleUser
			}
			entry := id.NewEntry()
			if _, err := store.Append(ctx, tx, big, entry, head, run, chats.Message{Role: role, Parts: []chats.Part{{Type: chats.PartText, Text: "x"}}}); err != nil {
				return err
			}
			head = &entry
			if n == 1 {
				if err := store.AdmitRun(ctx, tx, run, big, entry); err != nil {
					return err
				}
			}
		}
		if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: big}, store.RunCompleted, "", ""); err != nil {
			return err
		}
		if err := store.MoveHead(ctx, tx, big, *head); err != nil {
			return err
		}
		return then(ctx, tx, big)
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s.Restart()

	return s, big.String()
}
