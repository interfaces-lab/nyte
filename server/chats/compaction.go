package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type compactionParams struct {
	api.Object
	Chat         id.Chat  `json:"chat"`
	ID           id.Entry `json:"id"`
	Instructions string   `json:"instructions,omitzero"`
}

func (c *Chats) compactChat(ctx context.Context, _ api.Owner, p compactionParams) (entryResult, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	for {
		var result entryResult
		err := c.store.Write(ctx, func(tx *store.Tx) error {
			chat, err := requireChat(ctx, tx, p.Chat)
			if err != nil {
				return err
			}
			if entry, found, lookupErr := store.Lookup[Message](ctx, tx, p.ID); lookupErr != nil {
				return lookupErr
			} else if found {
				if entry.Chat != p.Chat || entry.Body.Role != RoleCompaction {
					return idConflict(p.ID)
				}
				result.Entry = entryFrom(entry)
				return nil
			}
			run, found, err := store.CompactionRun(ctx, tx, p.ID)
			if err != nil {
				return err
			}
			switch {
			case found && run.Chat != p.Chat:
				return idConflict(p.ID)
			case found && run.Status.Live():
				return nil
			case found && run.Error != "":
				return apiErrf(api.CodeConflict, "the compaction run %s without saving a compaction: %s", run.Status, run.Error)
			case found:
				return apiErrf(api.CodeConflict, "the compaction run %s without saving a compaction", run.Status)
			case chat.Head == nil:
				return apiErrf(api.CodeBadRequest, "chat %s has nothing to compact yet", p.Chat)
			}
			if _, live, liveErr := store.LiveRun(ctx, tx, p.Chat); liveErr != nil {
				return liveErr
			} else if live {
				return apiErrf(api.CodeConflict, "chat %s has a run going; compact once it has finished, or stop it first", p.Chat)
			}
			return store.AdmitCompaction(ctx, tx, id.NewRun(), p.Chat, *chat.Head, store.Compaction{ID: p.ID, Instructions: p.Instructions})
		})
		if err != nil || result.Entry.ID != (id.Entry{}) {
			return result, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return entryResult{}, ctx.Err()
		}
	}
}
