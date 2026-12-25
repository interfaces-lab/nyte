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
	var originals []id.Run
	var parent *id.Entry

	for i, row := range rows {
		tx.readBodies(len(row.Body))
		copied := id.NewEntry()
		entries[row.ID] = copied

		run, seen := runs[row.Run]
		if !seen {
			run = id.NewRun()
			runs[row.Run] = run
			originals = append(originals, row.Run)
		}

		if err := tx.write.InsertEntry(ctx, db.InsertEntryParams{ID: copied, Chat: to, Number: int64(i) + 1, Parent: parent, At: row.At, Body: row.Body, Sequence: sequence, Run: run}); err != nil {
			return err
		}
		parent = &copied
	}

	for _, run := range originals {
		original, err := tx.write.GetRun(ctx, run)
		if err != nil {
			return fmt.Errorf("run %s: %w", run, err)
		}
		// A run started by several messages has the last of them as its input,
		// so a path that ends at an earlier one leaves the input out.
		input, found := entries[original.Input]
		if !found {
			input = *parent
		}
		if err := tx.write.CopyRun(ctx, db.CopyRunParams{ID: runs[run], Chat: to, Input: input, Sequence: sequence, Original: run}); err != nil {
			return err
		}
	}

	if err := tx.write.CopyCanvases(ctx, db.CopyCanvasesParams{Copy: to, Original: from}); err != nil {
		return err
	}

	return MoveHead(ctx, tx, to, *parent)
}
