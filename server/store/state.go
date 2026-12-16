package store

import (
	"context"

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

// LiveRunIn reads a run queued or going in one of chats, or reports there is
// none.
func LiveRunIn(ctx context.Context, from Reader, chats []id.Chat) (Run, bool, error) {
	return runFrom(from.queries().LiveRunIn(ctx, chats))
}

// DeleteChats deletes chats with their entries, runs, inbox and canvases, and
// releases their terminals.
func DeleteChats(ctx context.Context, tx *Tx, chats []id.Chat) error {
	if len(chats) == 0 {
		return nil
	}

	sources := ptrs(chats)

	reported, err := tx.write.ReportedTo(ctx, sources)
	if err != nil {
		return err
	}

	for _, chat := range reported {
		if err := tx.touch(ctx, chat); err != nil {
			return err
		}
	}

	for _, chat := range chats {
		sequence, err := tx.stamp(ctx, chat)
		if err != nil {
			return err
		}

		if err := tx.write.InsertDeleted(ctx, db.InsertDeletedParams{ID: chat, Sequence: sequence}); err != nil {
			return err
		}
	}

	if err := tx.write.UnlinkChats(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.DeleteRuns(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.DeleteEntries(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.DeleteInbox(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.DeleteReports(ctx, sources); err != nil {
		return err
	}

	if err := tx.write.DeleteWithdrawn(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.ReleaseTerminals(ctx, sources); err != nil {
		return err
	}

	if err := tx.write.DeleteCanvases(ctx, chats); err != nil {
		return err
	}

	if err := tx.write.DeleteChats(ctx, chats); err != nil {
		return err
	}

	tx.deleted = append(tx.deleted, chats...)

	return tx.forget(ctx, Gone{Chats: chats})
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
