package store

import (
	"context"
	"fmt"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

func CopyPath(ctx context.Context, tx *Tx, from id.Chat, tip id.Entry, to id.Chat) error {
	rows, err := tx.write.Path(ctx, db.PathParams{Chat: from, Tip: tip})
	if err != nil {
		return err
	}
	sequence := tx.touch(to)

	tx.outlines.from.wrote(to, 1)

	entries := make(map[id.Entry]id.Entry, len(rows))
	runs := map[id.Run]id.Run{}
	var parent *id.Entry

	for i, row := range rows {
		tx.readBodies(len(row.Body))
		copied := id.NewEntry()
		entries[row.ID] = copied

		run, seen := runs[row.Run]
		if !seen {
			run = id.NewRun()
			runs[row.Run] = run
		}

		if err := tx.write.InsertEntry(ctx, db.InsertEntryParams{ID: copied, Chat: to, Number: int64(i) + 1, Parent: parent, At: row.At, Body: row.Body, Sequence: sequence, Run: run}); err != nil {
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

	if err := tx.write.CopyCanvases(ctx, db.CopyCanvasesParams{Copy: to, Original: from}); err != nil {
		return err
	}

	return MoveHead(ctx, tx, to, *parent)
}
