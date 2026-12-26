package store

import (
	"context"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Original is a path read before the write that copies it. Its entries never
// change, and none is deleted while the last one, Tip, is there. A tip taken
// back can return under its ID, but in another run.
type Original struct {
	Tip id.Entry
	Run id.Run

	chat id.Chat
	rows []db.Entry
	runs []db.Run
}

func ReadOriginal[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) (Original, []Node[T], error) {
	rows, err := from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip})
	path, err := nodesFrom[T](from, rows, err)
	if err != nil || len(path) == 0 {
		return Original{}, nil, err
	}
	ids := make([]id.Run, len(rows))
	for i, row := range rows {
		ids[i] = row.Run
	}
	runs, err := from.queries().GetRuns(ctx, marshalIDArray(ids))
	return Original{Tip: tip, Run: ids[len(ids)-1], chat: chat, rows: rows, runs: runs}, path, err
}

func CopyPath(ctx context.Context, tx *Tx, original Original, to id.Chat) error {
	sequence := tx.touch(to)

	tx.outlines.from.wrote(to, 1)

	entries := make(map[id.Entry]id.Entry, len(original.rows))
	runs := make(map[id.Run]id.Run, len(original.runs))
	var parent *id.Entry

	for i, row := range original.rows {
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
	}

	for _, run := range original.runs {
		// A run started by several messages has the last of them as its input,
		// so a path that ends at an earlier one leaves the input out.
		input, found := entries[run.Input]
		if !found {
			input = *parent
		}
		if err := tx.write.CopyRun(ctx, db.CopyRunParams{ID: runs[run.ID], Chat: to, Input: input, Sequence: sequence, Original: run.ID}); err != nil {
			return err
		}
	}

	if err := tx.write.CopyCanvases(ctx, db.CopyCanvasesParams{Copy: to, Original: original.chat}); err != nil {
		return err
	}

	return MoveHead(ctx, tx, to, *parent)
}
