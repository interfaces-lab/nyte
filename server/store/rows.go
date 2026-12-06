package store

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Row is a chat as a list shows it: what names it, where it sits, when it
// last changed, its newest run's status, empty when it has had none, and how
// many messages wait in its inbox and questions on the owner. Sequence is the
// latest write that changed it, which orders a list.
type Row struct {
	ID        id.Chat
	Title     string
	Folder    string
	Parent    *id.Chat
	UpdatedAt time.Time
	Sequence  Sequence
	Status    RunStatus
	Waiting   int
	Asking    int
}

// Mark is a place in a list: a chat's sequence and ID, which order it.
type Mark struct {
	Sequence Sequence
	Chat     id.Chat
}

// Top is before every chat, for the first page of a list.
var Top = Mark{Sequence: Sequence(1<<63 - 1)}

// RootRows reads up to count of the chats no agent started that come after
// the mark, newest change first.
func RootRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	return rowsFrom(from.queries().RootRows(ctx, db.RootRowsParams{Before: int64(after.Sequence), BeforeID: after.Chat.String(), Count: int64(count)}))
}

// ChildRows reads up to count of the chats parent delegated to that come
// after the mark, newest change first.
func ChildRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Count: int64(count)})

	return rowsFrom(convert(rows), err)
}

// BusyChildRows reads every chat an agent started that has a run going or a
// question open, newest change first.
func BusyChildRows(ctx context.Context, from Reader) ([]Row, error) {
	rows, err := from.queries().BusyChildRows(ctx)

	return rowsFrom(convert(rows), err)
}

// ChangedRows reads every chat that changed after the given position, newest
// change first.
func ChangedRows(ctx context.Context, from Reader, after Sequence) ([]Row, error) {
	rows, err := from.queries().ChangedRows(ctx, int64(after))

	return rowsFrom(convert(rows), err)
}

// convert turns the rows of a query that selects what RootRows does into
// RootRows's own, which sqlc names apart.
func convert[R ~struct {
	ID        id.Chat
	Title     string
	Folder    string
	Parent    *id.Chat
	UpdatedAt string
	Sequence  int64
	Status    string
	Waiting   int64
	Asking    int64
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

		listed[i] = Row{ID: row.ID, Title: row.Title, Folder: row.Folder, Parent: row.Parent, UpdatedAt: updated, Sequence: Sequence(row.Sequence), Status: RunStatus(row.Status), Waiting: int(row.Waiting), Asking: int(row.Asking)}
	}

	return listed, nil
}
