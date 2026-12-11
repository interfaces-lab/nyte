package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type archiveParams struct {
	api.Object
	Chat     id.Chat `json:"chat"`
	Archived bool    `json:"archived" jsonschema:"true to archive the chat, false to bring it back"`
}

type markReadParams struct {
	api.Object
	Chat     id.Chat         `json:"chat"`
	Sequence *store.Sequence `json:"sequence,omitzero" jsonschema:"a row's sequence from chats.list or chats.watch: what the chat did after it stays unread"`
}

func (c *Chats) archive(ctx context.Context, _ api.Owner, p archiveParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil || chat.Archived == p.Archived {
			return err
		}
		return store.SetArchived(ctx, tx, p.Chat, p.Archived)
	})
}

func (c *Chats) deleteChat(ctx context.Context, _ api.Owner, p chatParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, found, err := store.GetChat(ctx, tx, p.Chat); err != nil {
			return err
		} else if !found {
			if deleted, delErr := store.Deleted(ctx, tx, p.Chat); delErr != nil || deleted {
				return delErr
			}
			return apiErrf(api.CodeNotFound, "chat %s doesn't exist", p.Chat)
		}
		chats, err := store.Subtree(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if run, live, liveErr := store.LiveRunIn(ctx, tx, chats); liveErr != nil {
			return liveErr
		} else if live {
			if run.Chat == p.Chat {
				return apiErrf(api.CodeConflict, "chat %s has run %s going; stop it with runs.stop before deleting the chat", p.Chat, run.ID)
			}
			return apiErrf(api.CodeConflict, "chat %s has a subagent, chat %s, with run %s going; stop it with runs.stop before deleting the chat", p.Chat, run.Chat, run.ID)
		}
		return store.DeleteChats(ctx, tx, chats)
	})
}

func (c *Chats) markRead(ctx context.Context, _ api.Owner, p markReadParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		through, err := tx.Position(ctx)
		if err != nil {
			return err
		}
		if p.Sequence != nil {
			through = min(through, *p.Sequence)
		}
		if through <= chat.ReadThrough {
			return nil
		}
		return store.MarkRead(ctx, tx, p.Chat, through)
	})
}
