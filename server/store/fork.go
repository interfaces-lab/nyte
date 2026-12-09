package store

import (
	"context"
	"fmt"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// CopyPath copies the path of chat from that ends at tip into chat to, which has no entries yet,
// and ends to's path at the copy of tip. Each entry and each run the path's entries belong to is
// copied under a new ID, in the path's order, so to's runs sort as from's did. A copied run is
// never a compaction request: its compaction, if it was one, already landed as an entry.
func CopyPath(ctx context.Context, tx *Tx, from id.Chat, tip id.Entry, to id.Chat) error {
	rows, err := tx.write.Path(ctx, db.PathParams{Chat: from, Tip: tip})
	if err != nil {
		return err
	}

	sequence, err := tx.stamp(ctx, to)
	if err != nil {
		return err
	}

	entries := make(map[id.Entry]id.Entry, len(rows))
	runs := map[id.Run]id.Run{}
	var parent *id.Entry

	for _, row := range rows {
		copied := id.NewEntry()
		entries[row.ID] = copied

		run, seen := runs[row.Run]
		if !seen {
			run = id.NewRun()
			runs[row.Run] = run
		}

		if _, err := tx.write.InsertEntry(ctx, db.InsertEntryParams{ID: copied, Chat: to, Parent: parent, At: row.At, Body: row.Body, Snapshot: row.Snapshot, Sequence: sequence, Run: run}); err != nil {
			return err
		}

		parent = &copied

		if seen {
			continue
		}

		original, err := tx.write.GetRun(ctx, row.Run)
		if err != nil {
			return fmt.Errorf("run %s: %w", row.Run, err)
		}

		if err := tx.write.CopyRun(ctx, db.CopyRunParams{ID: run, Chat: to, Input: entries[original.Input], Sequence: sequence, Original: row.Run}); err != nil {
			return err
		}
	}

	return MoveHead(ctx, tx, to, *parent)
}
