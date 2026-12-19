package store

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Row is a chat as the list of chats shows it.
type Row struct {
	ID        id.Chat
	Title     string
	Folder    string
	Parent    *id.Chat
	CreatedAt time.Time
	Pinned    bool
	UpdatedAt time.Time
	Sequence  Sequence
	Status    RunStatus
	Waiting   int
	Archived  bool
	Unread    bool
	Side      bool
	Tools     []string
	Model     *Model

	// RunCreatedAt, Error and Failure are the newest run's, which Status
	// names; RunCreatedAt is zero when the chat has no run.
	RunCreatedAt time.Time
	Error        string
	Failure      Failure
}

// Mark is where a page of rows ends, and the text its titles must hold.
type Mark struct {
	Query    string
	Sequence Sequence
	Chat     id.Chat
}

// Top is the mark of the first page.
var Top = Mark{Sequence: Sequence(1<<63 - 1)}

// RootRows lists up to count chats the owner started past after, newest
// change first, leaving archived chats out.
func RootRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().RootRows(ctx, db.RootRowsParams{Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(rows, err)
}

// ArchivedRows lists up to count archived chats the owner started past after,
// newest change first.
func ArchivedRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().RootRows(ctx, db.RootRowsParams{Archived: true, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(rows, err)
}

// ChildRows lists parent's children: its subagents and its side chats.
func ChildRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(rows, err)
}

// SideRows lists parent's side chats alone.
func SideRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, SidesOnly: true, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(rows, err)
}

// BusyChildRows lists the subagents and side chats with a run queued or
// going, newest change first.
func BusyChildRows(ctx context.Context, from Reader) ([]Row, error) {
	rows, err := from.queries().BusyChildRows(ctx)
	return rowsFrom(rows, err)
}

// ChangedRows lists the chats that changed, or were marked read, past after,
// newest change first.
func ChangedRows(ctx context.Context, from Reader, after Sequence) ([]Row, error) {
	rows, err := from.queries().ChangedRows(ctx, int64(after))
	return rowsFrom(rows, err)
}

func rowsFrom(rows []db.ChatRow, err error) ([]Row, error) {
	if err != nil {
		return nil, err
	}

	listed := make([]Row, len(rows))
	for i, row := range rows {
		updated, err := time.Parse(time.RFC3339Nano, row.UpdatedAt)
		if err != nil {
			return nil, fmt.Errorf("chat %s: %w", row.ID, err)
		}

		created, err := time.Parse(time.RFC3339Nano, row.CreatedAt)
		if err != nil {
			return nil, fmt.Errorf("chat %s: %w", row.ID, err)
		}
		listed[i] = Row{
			CreatedAt: created, Pinned: row.Pinned,
			ID: row.ID, Title: row.Title, Folder: row.Folder, Parent: row.Parent,
			UpdatedAt: updated, Sequence: Sequence(row.Sequence), Status: RunStatus(row.Status),
			Waiting: int(row.Waiting), Archived: row.Archived, Unread: row.Unread, Side: row.Side,
		}
		if listed[i].Tools, err = toolsFrom(row.Tools); err != nil {
			return nil, fmt.Errorf("chat %s: %w", row.ID, err)
		}
		if row.Model != "" {
			listed[i].Model = &Model{Provider: row.Provider, ID: row.Model}
		}
		if row.RunCreatedAt != "" {
			if listed[i].RunCreatedAt, err = time.Parse(time.RFC3339Nano, row.RunCreatedAt); err != nil {
				return nil, fmt.Errorf("chat %s: %w", row.ID, err)
			}
		}
		listed[i].Error, listed[i].Failure = row.Error, Failure(row.Failure)
		if listed[i].Status == RunStopping && listed[i].Error != "" {
			listed[i].Status = RunUnresponsive
		}
	}

	return listed, nil
}

// PinnedRows lists up to count pinned chats the owner started, newest change
// first, leaving archived chats out.
func PinnedRows(ctx context.Context, from Reader, count int) ([]Row, error) {
	rows, err := from.queries().PinnedRows(ctx, int64(count))
	return rowsFrom(rows, err)
}
