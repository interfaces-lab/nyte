package chats

import (
	"context"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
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

type deleteParams struct {
	api.Object
	Chat id.Chat `json:"chat"`
	Stop bool    `json:"stop,omitzero" jsonschema:"stop everything going in the chat and the chats below it first"`
}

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
		return store.Settle(ctx, tx, p.Chat, run.ID, tx.Position())
	})
}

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

func (c *Chats) deleteChat(ctx context.Context, _ api.Owner, p deleteParams) (api.None, error) {
	var live []store.Run
	var jobs []id.Terminal
	var stopped []id.Chat
	done := false
	remove := func(tx *store.Tx) error {
		live = nil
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
		if p.Stop {
			runs, err := store.LiveRuns(ctx, tx)
			if err != nil {
				return err
			}
			live = slices.DeleteFunc(runs, func(run store.Run) bool { return !slices.Contains(chats, run.Chat) })
			if len(live) > 0 {
				return nil
			}
			if jobs, err = store.Jobs(ctx, tx, chats); err != nil {
				return err
			}
			stopped = chats
		} else if run, going, err := store.LiveRunIn(ctx, tx, chats); err != nil {
			return err
		} else if going {
			if run.Chat == p.Chat {
				return apiErrf(api.CodeConflict, "chat %s has run %s going; stop it with runs.stop before deleting the chat, or delete it with stop", p.Chat, run.ID)
			}
			return apiErrf(api.CodeConflict, "chat %s has a subagent, chat %s, with run %s going; stop it with runs.stop before deleting the chat, or delete it with stop", p.Chat, run.Chat, run.ID)
		}
		if _, all, err := store.NextToDelete(ctx, tx, p.Chat); err != nil || all {
			done = all
			if err != nil {
				return err
			}
			return store.DeleteChats(ctx, tx, chats)
		}
		return store.MarkDeleted(ctx, tx, chats)
	}

	if p.Stop {
		// An owner who goes away mustn't leave the chat stopped and not deleted.
		ctx = context.WithoutCancel(ctx)
	}
	err := c.store.Write(ctx, remove)
	// A run that ends can start another, as the report of a subagent does.
	for err == nil && len(live) > 0 {
		if err = c.stopAll(ctx, live); err == nil {
			err = c.store.Write(ctx, remove)
		}
	}
	if err != nil {
		return api.None{}, err
	}
	c.endJobs(ctx, jobs)
	c.endHarnesses(stopped)
	if done {
		return api.None{}, nil
	}
	return api.None{}, c.removeDeleted(ctx, p.Chat)
}

func (c *Chats) endJobs(ctx context.Context, jobs []id.Terminal) {
	if c.stopJob == nil {
		return
	}
	var ending sync.WaitGroup
	for _, job := range jobs {
		// One that has ended since needs nothing more.
		ending.Go(func() { _ = c.stopJob(ctx, job) })
	}
	ending.Wait()
}

// endHarnesses ends the harnesses engines keep for the chats with no run, and
// the commands and workflows those run themselves.
func (c *Chats) endHarnesses(chats []id.Chat) {
	var tags []string
	c.mu.Lock()
	for tag, kept := range c.harnesses {
		if slices.Contains(chats, kept.chat) {
			tags = append(tags, tag)
		}
	}
	c.mu.Unlock()
	var ending sync.WaitGroup
	for _, tag := range tags {
		ending.Go(func() {
			if (tree.Tree{Tag: tag}).End(reapGrace) == nil {
				c.forgetTree(tag)
			}
		})
	}
	ending.Wait()
}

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
		through := tx.Position()
		if p.Sequence != nil {
			through = min(through, *p.Sequence)
		}
		if through <= chat.ReadThrough {
			return nil
		}
		return store.MarkRead(ctx, tx, p.Chat, through)
	})
}
