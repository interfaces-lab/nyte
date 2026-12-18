package store

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/interfaces-lab/nyte/server/id"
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

// MarkRead marks chat read through the sequence through.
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

// deleteSlice is how many entries a write that deletes chats takes away
// at most, unless one chat has more: on a 2 GB database, 1,000 hold the
// writer about 100 ms.
const deleteSlice = 1000

// chatBatch is how many chats one statement names at most, well within the
// 32,766 parameters SQLite takes, and deleteChats how many chats one write
// that deletes them takes away at most.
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

// NextToDelete names the chats of chat's subtree to remove in the next write
// of their own, so removing a big tree never holds the writer long: the
// deepest chats an agent started, up to deleteSlice entries and deleteChats
// chats in all, or one chat with more entries than a write takes, which
// RemoveDeleted trims a slice at a time, or the whole subtree, chat
// included, once what is left fits. last says that this write takes the
// rest.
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

// LiveRunIn reads a run queued or going in one of chats, or reports there is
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

// MarkDeleted deletes chats for everyone who reads them: it leaves each a
// tombstone, takes away their inbox, the reports they sent, the messages
// taken back and their canvases, and releases their terminals. Their entries
// and runs stay until RemoveDeleted removes them, in writes of their own;
// meanwhile no read finds the chats and no write can change them, and
// Deleting names them so a server that stopped before it finished can.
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

// RemoveDeleted removes the entries, the runs and the rows of chats that
// MarkDeleted deleted, or, of one chat with more than deleteSlice entries,
// the newest deleteSlice entries and the runs they started. It refuses a
// chat that wasn't deleted.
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

		if len(batch) == 1 {
			newest, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: batch[0], Count: deleteSlice + 1})
			if err != nil {
				return err
			}
			if newest.Entries > deleteSlice {
				return trimDeleted(ctx, tx, batch[0])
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

// trimDeleted removes the newest deleteSlice entries of chat and the runs
// they started. A parent entry is numbered before its children and a run's
// entries after its input, so what is left refers to nothing removed.
func trimDeleted(ctx context.Context, tx *Tx, chat id.Chat) error {
	newest, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: chat, Count: deleteSlice})
	if err != nil {
		return err
	}
	if err := tx.write.DeleteRunsFrom(ctx, db.DeleteRunsFromParams{Chat: chat, Cutoff: newest.Cutoff}); err != nil {
		return err
	}
	return tx.write.DeleteEntriesFrom(ctx, db.DeleteEntriesFromParams{Chat: chat, Cutoff: newest.Cutoff})
}

// Deleting names the chats MarkDeleted deleted that RemoveDeleted hasn't
// removed yet, each at the top of what is left of its tree.
func Deleting(ctx context.Context, from Reader) ([]id.Chat, error) {
	return from.queries().Deleting(ctx)
}

// Deleted reports whether chat was deleted.
func Deleted(ctx context.Context, from Reader, chat id.Chat) (bool, error) {
	count, err := from.queries().Deleted(ctx, chat)

	return count > 0, err
}

// DeletedAfter lists the chats deleted past after.
func DeletedAfter(ctx context.Context, from Reader, after Sequence) ([]id.Chat, error) {
	return from.queries().DeletedAfter(ctx, int64(after))
}
