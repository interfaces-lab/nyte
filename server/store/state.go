package store

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// SetArchived archives chat or brings it back.
func SetArchived(ctx context.Context, tx *Tx, chat id.Chat, archived bool) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	if err := tx.write.SetArchived(ctx, db.SetArchivedParams{ID: chat, Archived: archived}); err != nil || !archived {
		return err
	}

	return tx.forget(ctx, Gone{Chats: []id.Chat{chat}})
}

// Settle marks chat read through the sequence through, and settled at run, its
// newest, until another run starts.
func Settle(ctx context.Context, tx *Tx, chat id.Chat, run id.Run, through Sequence) error {
	if err := MarkRead(ctx, tx, chat, through); err != nil {
		return err
	}

	return tx.write.SettleChat(ctx, db.SettleChatParams{ID: chat, Run: run.String()})
}

// MarkRead marks chat read through the sequence through. The mark never
// moves back, so an older through leaves it where it is.
func MarkRead(ctx context.Context, tx *Tx, chat id.Chat, through Sequence) error {
	sequence, err := tx.bump(ctx)
	if err != nil {
		return err
	}

	tx.listed = true
	tx.marked = append(tx.marked, chat)

	return tx.write.MarkRead(ctx, db.MarkReadParams{ID: chat, Through: int64(through), Sequence: sequence})
}

// Subtree lists chat and every chat started under it, however deep.
func Subtree(ctx context.Context, from Reader, chat id.Chat) ([]id.Chat, error) {
	return from.queries().Subtree(ctx, chat)
}

// deleteSlice is the most entries one write removes, unless a single chat
// has more. On a 2 GB database, removing 1,000 holds the writer about
// 100 ms.
const deleteSlice = 1000

// chatBatch is the most chats one statement names, well within the 32,766
// parameters SQLite takes. deleteChats is the most chats one write removes.
const (
	chatBatch   = 500
	deleteChats = 5000
)

// inBatches calls fn with chats, chatBatch of them at a time.
func inBatches(chats []id.Chat, fn func([]id.Chat) error) error {
	for batch := range slices.Chunk(chats, chatBatch) {
		if err := fn(batch); err != nil {
			return err
		}
	}
	return nil
}

// NextToDelete picks the chats of chat's subtree for the next write to
// remove, so removing a big tree never holds the writer long.
//
// When what is left of the subtree, chat included, holds at most
// deleteSlice entries and deleteChats chats, it returns all of it and last
// is true. Otherwise it returns the deepest chats first, up to deleteSlice
// entries and deleteChats chats, and leaves chat for last. A chat with more
// entries than one write removes comes alone, and [RemoveDeleted] trims it a
// slice at a time.
func NextToDelete(ctx context.Context, from Reader, chat id.Chat) (next []id.Chat, last bool, err error) {
	rows, err := from.queries().SubtreeDeepestFirst(ctx, chat)
	if err != nil {
		return nil, false, err
	}
	var total int64
	for _, row := range rows {
		total += row.Entries
	}
	if total <= deleteSlice && len(rows) <= deleteChats {
		all := make([]id.Chat, len(rows))
		for i, row := range rows {
			all[i] = row.ID
		}
		return all, true, nil
	}
	var taken int64
	for _, row := range rows {
		if len(next) > 0 && (taken+row.Entries > deleteSlice || len(next) == deleteChats || row.ID == chat) {
			break
		}
		next, taken = append(next, row.ID), taken+row.Entries
		if taken > deleteSlice {
			break
		}
	}
	return next, false, nil
}

// LiveRunIn reads a run queued or going in any of chats, or reports there is
// none.
func LiveRunIn(ctx context.Context, from Reader, chats []id.Chat) (Run, bool, error) {
	for batch := range slices.Chunk(chats, chatBatch) {
		if run, live, err := runFrom(from.queries().LiveRunIn(ctx, batch)); err != nil || live {
			return run, live, err
		}
	}
	return Run{}, false, nil
}

// DeleteChats deletes chats with their entries, runs, inbox and canvases, and
// releases their terminals, in one write.
func DeleteChats(ctx context.Context, tx *Tx, chats []id.Chat) error {
	if err := MarkDeleted(ctx, tx, chats); err != nil {
		return err
	}
	return RemoveDeleted(ctx, tx, chats)
}

// MarkDeleted deletes chats as far as any reader can tell. It leaves each a
// tombstone, takes away their inboxes, the reports they sent, the messages
// taken back from them and their canvases, and releases their terminals.
// From then on no read finds the chats and no write can change them.
//
// Their entries, runs and rows stay until [RemoveDeleted] removes them, in
// writes of their own. [Deleting] names the chats still waiting, so a
// server that stopped partway can finish.
func MarkDeleted(ctx context.Context, tx *Tx, chats []id.Chat) error {
	if len(chats) == 0 {
		return nil
	}

	// The chats take the write's sequence without being touched: their rows
	// only wait to be removed. Their watchers are woken as deleted.
	sequence, err := tx.bump(ctx)
	if err != nil {
		return err
	}
	for _, chat := range chats {
		if err := tx.write.InsertDeleted(ctx, db.InsertDeletedParams{ID: chat, Sequence: sequence}); err != nil {
			return err
		}
	}

	if err := inBatches(chats, func(batch []id.Chat) error {
		sources := ptrs(batch)

		reported, err := tx.write.ReportedTo(ctx, sources)
		if err != nil {
			return err
		}

		for _, chat := range reported {
			if err := tx.touch(ctx, chat); err != nil {
				return err
			}
		}

		return errors.Join(
			tx.write.DeleteInbox(ctx, batch),
			tx.write.DeleteReports(ctx, sources),
			tx.write.DeleteWithdrawn(ctx, batch),
			tx.write.ReleaseTerminals(ctx, sources),
			tx.write.DeleteCanvases(ctx, batch),
		)
	}); err != nil {
		return err
	}

	tx.deleted = append(tx.deleted, chats...)

	return tx.forget(ctx, Gone{Chats: chats})
}

// RemoveDeleted removes the entries, runs and rows of chats, which
// [MarkDeleted] deleted. Given one chat with more than deleteSlice entries,
// it removes only the newest deleteSlice entries and the runs they started,
// and a later call removes the rest. It fails when one of chats wasn't
// marked deleted first.
func RemoveDeleted(ctx context.Context, tx *Tx, chats []id.Chat) error {
	return inBatches(chats, func(batch []id.Chat) error {
		if marked, err := tx.write.CountDeleted(ctx, batch); err != nil {
			return err
		} else if int(marked) != len(batch) {
			return fmt.Errorf("store: removing chats %v, of which %d weren't deleted first", batch, len(batch)-int(marked))
		}

		if err := tx.write.UnlinkChats(ctx, batch); err != nil {
			return err
		}

		// A chat with more than deleteSlice entries loses its newest
		// deleteSlice and the runs they started. A parent entry is numbered
		// before its children and a run's entries after its input, so what
		// is left refers to nothing removed.
		if len(batch) == 1 {
			chat := batch[0]
			if more, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: chat, Count: deleteSlice + 1}); err != nil {
				return err
			} else if more.Entries > deleteSlice {
				newest, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: chat, Count: deleteSlice})
				if err != nil {
					return err
				}
				if err := tx.write.DeleteRunsFrom(ctx, db.DeleteRunsFromParams{Chat: chat, Cutoff: newest.Cutoff}); err != nil {
					return err
				}
				return tx.write.DeleteEntriesFrom(ctx, db.DeleteEntriesFromParams{Chat: chat, Cutoff: newest.Cutoff})
			}
		}

		if err := tx.write.DeleteRuns(ctx, batch); err != nil {
			return err
		}

		if err := tx.write.DeleteEntries(ctx, batch); err != nil {
			return err
		}

		return tx.write.DeleteChats(ctx, batch)
	})
}

// Deleting names the chats [MarkDeleted] deleted that [RemoveDeleted] hasn't
// removed yet, giving only the top chat of what is left of each tree.
func Deleting(ctx context.Context, from Reader) ([]id.Chat, error) {
	return from.queries().Deleting(ctx)
}

// Deleted reports whether chat was deleted. It stays true after
// [RemoveDeleted] removes the chat.
func Deleted(ctx context.Context, from Reader, chat id.Chat) (bool, error) {
	count, err := from.queries().Deleted(ctx, chat)

	return count > 0, err
}

// DeletedAfter lists the chats deleted after the sequence after.
func DeletedAfter(ctx context.Context, from Reader, after Sequence) ([]id.Chat, error) {
	return from.queries().DeletedAfter(ctx, int64(after))
}
