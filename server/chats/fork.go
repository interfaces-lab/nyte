package chats

import (
	"cmp"
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type forkParams struct {
	api.Object

	Chat  id.Chat   `json:"chat"`
	ID    id.Chat   `json:"id"`
	Entry *id.Entry `json:"entry,omitzero"`
}

func (c *Chats) fork(ctx context.Context, _ api.Owner, p forkParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		source, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		made, exists, err := store.GetChat(ctx, tx, p.ID)
		if err != nil {
			return err
		}

		if exists {
			if made.Fork == nil || made.Fork.Chat != p.Chat || !samePlace(made.Fork.Entry, p.Entry) {
				return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for another chat; make a new ID for each chat", p.ID)}
			}

			return nil
		}

		tip := cmp.Or(p.Entry, source.Head)
		if tip == nil {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("chat %s has no messages to fork", p.Chat)}
		}

		path, err := store.Path[Message](ctx, tx, p.Chat, *tip)
		if err != nil {
			return err
		}

		if len(path) == 0 {
			return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("entry %s isn't in chat %s", *tip, p.Chat)}
		}

		if _, open := calls(path); len(open) > 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("entry %s leaves tool call %q without its result; fork from an entry after the results", *tip, open[0].ID)}
		}

		live, running, err := store.LiveRun(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		if running && path[len(path)-1].Run == live.ID {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("entry %s is part of run %s, which is %s; stop it, or fork from an entry before it", *tip, live.ID, live.Status)}
		}

		now := time.Now().UTC()

		if err := store.InsertChat(ctx, tx, store.Chat{
			ID:        p.ID,
			Title:     source.Title,
			Folder:    source.Folder,
			Model:     source.Model,
			Thinking:  source.Thinking,
			CreatedAt: now,
			UpdatedAt: now,
			Fork:      &store.Fork{Chat: p.Chat, Entry: p.Entry},
		}); err != nil {
			return err
		}

		return store.CopyPath(ctx, tx, p.Chat, *tip, p.ID)
	})
}
