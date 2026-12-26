package store

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

func SetArchived(ctx context.Context, tx *Tx, chat id.Chat, archived bool) error {
	tx.touch(chat)
	tx.recount = true
	if err := tx.write.SetArchived(ctx, db.SetArchivedParams{ID: chat, Archived: archived}); err != nil || !archived {
		return err
	}

	return tx.forget(ctx, Gone{Chats: []id.Chat{chat}})
}

func Settle(ctx context.Context, tx *Tx, chat id.Chat, run id.Run, through Sequence) error {
	if err := MarkRead(ctx, tx, chat, through); err != nil {
		return err
	}

	return tx.write.SettleChat(ctx, db.SettleChatParams{ID: chat, Run: run.String()})
}

func MarkRead(ctx context.Context, tx *Tx, chat id.Chat, through Sequence) error {
	tx.marked = append(tx.marked, chat)

	return tx.write.MarkRead(ctx, db.MarkReadParams{ID: chat, Through: int64(through), Sequence: int64(tx.bump())})
}

func Subtree(ctx context.Context, from Reader, chat id.Chat) ([]id.Chat, error) {
	return from.queries().Subtree(ctx, chat)
}

const deleteSlice = 1000

// chatBatch is the most chats one statement names, well within the 32,766
// parameters SQLite takes.
const (
	chatBatch   = 500
	deleteChats = 5000
)

func inBatches(chats []id.Chat, fn func([]id.Chat) error) error {
	for batch := range slices.Chunk(chats, chatBatch) {
		if err := fn(batch); err != nil {
			return err
		}
	}
	return nil
}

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

func LiveRunIn(ctx context.Context, from Reader, chats []id.Chat) (Run, bool, error) {
	for batch := range slices.Chunk(chats, chatBatch) {
		if run, live, err := runFrom(from.queries().LiveRunIn(ctx, batch)); err != nil || live {
			return run, live, err
		}
	}
	return Run{}, false, nil
}

func DeleteChats(ctx context.Context, tx *Tx, chats []id.Chat) error {
	if err := MarkDeleted(ctx, tx, chats); err != nil {
		return err
	}
	return RemoveDeleted(ctx, tx, chats)
}

func MarkDeleted(ctx context.Context, tx *Tx, chats []id.Chat) error {
	if len(chats) == 0 {
		return nil
	}

	sequence := tx.bump()
	for _, chat := range chats {
		if err := tx.write.InsertDeleted(ctx, db.InsertDeletedParams{ID: chat, Sequence: int64(sequence)}); err != nil {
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
			tx.touch(chat)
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
			chat := batch[0]
			if more, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: chat, Count: deleteSlice + 1}); err != nil {
				return err
			} else if more.Entries > deleteSlice {
				newest, err := tx.write.NewestEntries(ctx, db.NewestEntriesParams{Chat: chat, Count: deleteSlice})
				if err != nil {
					return err
				}
				cutoff, err := wholeRuns(ctx, tx, chat, newest.Cutoff)
				if err != nil {
					return err
				}
				if err := tx.write.DeleteRunsFrom(ctx, db.DeleteRunsFromParams{Chat: chat, Cutoff: cutoff}); err != nil {
					return err
				}
				return tx.write.DeleteEntriesFrom(ctx, db.DeleteEntriesFromParams{Chat: chat, Cutoff: cutoff})
			}
		}

		if err := tx.write.DeleteRuns(ctx, batch); err != nil {
			return err
		}

		if err := tx.write.DeleteEntries(ctx, batch); err != nil {
			return err
		}

		tx.recount = true

		return tx.write.DeleteChats(ctx, batch)
	})
}

// wholeRuns moves the cutoff back to the first message of every run whose input
// is past it. The input is the last of the messages that started the run, and
// one left behind would name a run that is gone, which fails the commit.
func wholeRuns(ctx context.Context, tx *Tx, chat id.Chat, cutoff int64) (int64, error) {
	for {
		first, err := tx.write.FirstOfRunsFrom(ctx, db.FirstOfRunsFromParams{Chat: chat, Cutoff: cutoff})
		if err != nil || first == 0 || first >= cutoff {
			return cutoff, err
		}
		cutoff = first
	}
}

func Deleting(ctx context.Context, from Reader) ([]id.Chat, error) {
	return from.queries().Deleting(ctx)
}

func Deleted(ctx context.Context, from Reader, chat id.Chat) (bool, error) {
	count, err := from.queries().Deleted(ctx, chat)

	return count > 0, err
}
