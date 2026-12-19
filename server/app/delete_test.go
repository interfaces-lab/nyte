package app_test

import (
	"database/sql"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type seededText struct {
	Role  string `json:"role"`
	Parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"parts"`
}

// seedAgentTree writes a chat and a chat its agent started, each with
// entries entries, too many for one write to delete.
func seedAgentTree(t *testing.T, s *store.Store, entries int) (parent, child id.Chat) {
	t.Helper()

	ctx := t.Context()
	parent, child = id.NewChat(), id.NewChat()
	parentRun := id.NewRun()
	for _, chat := range []id.Chat{parent, child} {
		run, above := parentRun, (*store.Parent)(nil)
		if chat == child {
			run, above = id.NewRun(), &store.Parent{Chat: parent, Run: parentRun, Call: "agent"}
		}
		if err := s.Write(ctx, func(tx *store.Tx) error {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "tree", Parent: above, CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			var tip *id.Entry
			for i := range entries {
				entry := id.NewEntry()
				body := seededText{Role: "assistant"}
				if i == 0 {
					body.Role = "user"
				}
				body.Parts = append(body.Parts, struct {
					Type string `json:"type"`
					Text string `json:"text"`
				}{"text", "hello"})
				if _, err := store.Append(ctx, tx, chat, entry, tip, run, body); err != nil {
					return err
				}
				if i == 0 {
					if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
						return err
					}
				}
				tip = &entry
			}
			if err := store.MoveHead(ctx, tx, chat, *tip); err != nil {
				return err
			}
			return store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", "")
		}); err != nil {
			t.Fatal(err)
		}
	}
	return parent, child
}

func TestADeleteThatStartedFinishesAndNothingWritesToTheTreeMeanwhile(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	s := r.Server().Store()
	parent, child := seedAgentTree(t, s, 501)

	// Once the first write of the delete committed, another window sends to
	// the chat being deleted and reads the list of chats.
	window := r.Owner().Dial()
	var once sync.Once
	var sent *nytetest.Result
	var listed []string
	stop := s.OnDelete(func([]id.Chat) {
		once.Do(func() {
			sent = window.Call("chats.send", params{"chat": parent.String(), "id": nytetest.NewID("entry"), "text": "while it is deleted"})
			for _, row := range window.Call("chats.list", nil).Decode[[]struct {
				ID string `json:"id"`
			}]("chats") {
				listed = append(listed, row.ID)
			}
			for _, row := range window.Call("chats.list", params{"parent": parent.String()}).Decode[[]struct {
				ID string `json:"id"`
			}]("chats") {
				listed = append(listed, row.ID)
			}
		})
	})
	defer stop()

	deleted := r.Owner().Call("chats.delete", params{"chat": parent.String()})

	if sent == nil || sent.Err() == nil {
		t.Errorf("a message sent to the chat while it was deleted was taken: once a delete's first write commits, nothing may write to its tree, or the rest of the delete is refused halfway")
	}
	if len(listed) > 0 {
		t.Errorf("while the tree was deleted, chats.list showed %v: a chat being deleted is deleted for everyone", listed)
	}
	deleted.AssertOK()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(r.Home(), "nyte.db")+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	count := func(query string, args ...any) (int64, error) {
		var n int64
		err := db.QueryRowContext(t.Context(), query, args...).Scan(&n)
		return n, err
	}
	for _, chat := range []id.Chat{parent, child} {
		if left, err := count("SELECT count(*) FROM entries WHERE chat = ?", chat.String()); err != nil || left != 0 {
			t.Errorf("chat %s still has %d entries, %v, after its delete answered", chat, left, err)
		}
		if gone, err := count("SELECT count(*) FROM deleted_chats WHERE id = ?", chat.String()); err != nil || gone != 1 {
			t.Errorf("chat %s has %d tombstones, %v; want one", chat, gone, err)
		}
	}
}

func TestADeleteAStoppedServerLeftHalfDoneFinishesWhenItStartsAgain(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	parent, child := seedAgentTree(t, r.Server().Store(), 501)
	// The server stopped after the delete's first write.
	if err := r.Server().Store().Write(t.Context(), func(tx *store.Tx) error {
		return store.MarkDeleted(t.Context(), tx, []id.Chat{parent, child})
	}); err != nil {
		t.Fatal(err)
	}

	r.Restart()

	left, err := store.Deleting(t.Context(), r.Server().Store())
	if err != nil || len(left) > 0 {
		t.Errorf("after a restart the chats %v, %v, are still being deleted; Recover in chats/runs.go finishes what the server left", left, err)
	}
	r.Owner().Call("chats.read", params{"chat": child.String()}).AssertCode(api.CodeNotFound)
}
