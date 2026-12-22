package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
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

// settleChat marks a chat the owner is done with, at its newest run. A chat with a
// run going has more to come, so it is refused.
func (c *Chats) settleChat(ctx context.Context, _ api.Owner, p chatParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		run, found, err := store.LatestRun(ctx, tx, p.Chat)
		if err != nil || !found {
			return err
		}
		if run.Status.Live() {
			return apiErrf(api.CodeConflict, "chat %s has run %s going; stop it with runs.stop, or settle the chat once it ends", p.Chat, run.ID)
		}
		through, err := tx.Position(ctx)
		if err != nil {
			return err
		}
		return store.Settle(ctx, tx, p.Chat, run.ID, through)
	})
}

// Resurface brings the chat the owner started that chat belongs to back from
// the archive, so what it asks is seen. It changes nothing when that chat
// isn't archived.
func (c *Chats) Resurface(ctx context.Context, chat id.Chat) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		for {
			found, exists, err := store.GetChat(ctx, tx, chat)
			switch {
			case err != nil || !exists:
				return err
			case found.Parent != nil:
				chat = found.Parent.Chat
			case found.Side != nil:
				chat = found.Side.Chat
			case found.Archived:
				return store.SetArchived(ctx, tx, chat, false)
			default:
				return nil
			}
		}
	})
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

// deleteChat deletes the chat and the chats its agents started. A small tree
// goes in one write. A big one is first marked deleted for everyone in one
// write, which refuses the whole tree while a run of it goes on. Its entries
// and runs are then removed in writes of their own, deepest chats first, so
// no write holds the store long. Nothing can write to the tree once the first
// write commits, so the removal always finishes, and Recover finishes one a
// stopped server left.
func (c *Chats) deleteChat(ctx context.Context, _ api.Owner, p chatParams) (api.None, error) {
	done := false
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if _, found, err := store.GetChat(ctx, tx, p.Chat); err != nil {
			return err
		} else if !found {
			deleted, err := store.Deleted(ctx, tx, p.Chat)
			if err == nil && !deleted {
				err = apiErrf(api.CodeNotFound, "chat %s doesn't exist", p.Chat)
			}
			return err
		}
		chats, err := store.Subtree(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if run, live, err := store.LiveRunIn(ctx, tx, chats); err != nil {
			return err
		} else if live {
			if run.Chat == p.Chat {
				return apiErrf(api.CodeConflict, "chat %s has run %s going; stop it with runs.stop before deleting the chat", p.Chat, run.ID)
			}
			return apiErrf(api.CodeConflict, "chat %s has a subagent, chat %s, with run %s going; stop it with runs.stop before deleting the chat", p.Chat, run.Chat, run.ID)
		}
		if _, all, err := store.NextToDelete(ctx, tx, p.Chat); err != nil || all {
			done = all
			if err != nil {
				return err
			}
			return store.DeleteChats(ctx, tx, chats)
		}
		return store.MarkDeleted(ctx, tx, chats)
	})
	if err != nil || done {
		return api.None{}, err
	}
	return api.None{}, c.removeDeleted(ctx, p.Chat)
}

// removeDeleted removes what is left of the tree under chat, which
// MarkDeleted deleted, a write at a time.
func (c *Chats) removeDeleted(ctx context.Context, chat id.Chat) error {
	for last := false; !last; {
		if err := c.store.Write(ctx, func(tx *store.Tx) error {
			next, done, err := store.NextToDelete(ctx, tx, chat)
			last = done
			if err != nil {
				return err
			}
			return store.RemoveDeleted(ctx, tx, next)
		}); err != nil {
			return err
		}
	}
	return nil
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
