package store

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Row struct {
	ID        id.Chat
	Title     string
	Folder    string
	Parent    *id.Chat
	UpdatedAt time.Time
	Sequence  Sequence
	Status    RunStatus
	Waiting   int
}

type Mark struct {
	Sequence Sequence
	Chat     id.Chat
}

var Top = Mark{Sequence: Sequence(1<<63 - 1)}

func RootRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	return rowsFrom(from.queries().RootRows(ctx, db.RootRowsParams{Before: int64(after.Sequence), BeforeID: after.Chat.String(), Count: int64(count)}))
}

func ChildRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Count: int64(count)})

	return rowsFrom(convert(rows), err)
}

func BusyChildRows(ctx context.Context, from Reader) ([]Row, error) {
	rows, err := from.queries().BusyChildRows(ctx)

	return rowsFrom(convert(rows), err)
}

func ChangedRows(ctx context.Context, from Reader, after Sequence) ([]Row, error) {
	rows, err := from.queries().ChangedRows(ctx, int64(after))

	return rowsFrom(convert(rows), err)
}

func convert[R ~struct {
	ID        id.Chat
	Title     string
	Folder    string
	Parent    *id.Chat
	UpdatedAt string
	Sequence  int64
	Status    string
	Waiting   int64
}](rows []R) []db.RootRowsRow {
	same := make([]db.RootRowsRow, len(rows))

	for i, row := range rows {
		same[i] = db.RootRowsRow(row)
	}

	return same
}

func rowsFrom(rows []db.RootRowsRow, err error) ([]Row, error) {
	if err != nil {
		return nil, err
	}

	listed := make([]Row, len(rows))

	for i, row := range rows {
		updated, err := time.Parse(time.RFC3339Nano, row.UpdatedAt)
		if err != nil {
			return nil, fmt.Errorf("chat %s: %w", row.ID, err)
		}

		listed[i] = Row{ID: row.ID, Title: row.Title, Folder: row.Folder, Parent: row.Parent, UpdatedAt: updated, Sequence: Sequence(row.Sequence), Status: RunStatus(row.Status), Waiting: int(row.Waiting)}
	}

	return listed, nil
}
