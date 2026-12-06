package chats

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// History reads a chat's whole tree, as no client reads it: every entry of
// every branch, every run, the inbox, the questions and the live drafts with
// all their text. A test checks what the chat holds with it; what a client
// is sent is chats.watch's.
func (c *Chats) History(ctx context.Context, chat id.Chat) (jsontext.Value, error) {
	var whole struct {
		Cursor    store.Sequence   `json:"cursor"`
		Chat      store.Chat       `json:"chat"`
		Entries   []Entry          `json:"entries"`
		Runs      []store.Run      `json:"runs"`
		Inbox     []store.Item     `json:"inbox"`
		Questions []store.Question `json:"questions"`
		Live      *Live            `json:"live,omitzero"`
	}

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error

		if whole.Chat, err = requireChat(ctx, from, chat); err != nil {
			return err
		}

		if whole.Cursor, err = from.Position(ctx); err != nil {
			return err
		}

		landed, err := store.EntriesAfter[Message](ctx, from, chat, 0)
		if err != nil {
			return err
		}

		whole.Entries = entriesFrom(landed)

		if whole.Runs, err = store.ChangedRuns(ctx, from, chat, 0); err != nil {
			return err
		}

		if whole.Inbox, err = store.Inbox(ctx, from, chat); err != nil {
			return err
		}

		if whole.Questions, err = store.Questions(ctx, from, chat); err != nil {
			return err
		}

		run, live, err := store.LiveRun(ctx, from, chat)
		if live && err == nil {
			whole.Live, _ = c.snapshotLiveFor(run.ID, whole.Chat.Head, sent{})
		}

		return err
	})
	if err != nil {
		return nil, err
	}

	return json.Marshal(whole)
}
