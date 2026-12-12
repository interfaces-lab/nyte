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

type Mark struct {
	Query    string
	Sequence Sequence
	Chat     id.Chat
}

var Top = Mark{Sequence: Sequence(1<<63 - 1)}

func RootRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().RootRows(ctx, db.RootRowsParams{Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(ctx, from, rows, err)
}

func ArchivedRows(ctx context.Context, from Reader, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().RootRows(ctx, db.RootRowsParams{Archived: true, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(ctx, from, rows, err)
}

// ChildRows lists parent's children: its subagents and its side chats.
func ChildRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(ctx, from, rows, err)
}

// SideRows lists parent's side chats alone.
func SideRows(ctx context.Context, from Reader, parent id.Chat, after Mark, count int) ([]Row, error) {
	rows, err := from.queries().ChildRows(ctx, db.ChildRowsParams{Parent: &parent, SidesOnly: true, Before: int64(after.Sequence), BeforeID: after.Chat.String(), Search: after.Query, Count: int64(count)})
	return rowsFrom(ctx, from, rows, err)
}

func BusyChildRows(ctx context.Context, from Reader) ([]Row, error) {
	rows, err := from.queries().BusyChildRows(ctx)
	return rowsFrom(ctx, from, rows, err)
}

// rowsFrom reads the live run of a row that is stopping, which says whether
// it is unresponsive.
func rowsFrom(ctx context.Context, from Reader, rows []db.ChatRow, err error) ([]Row, error) {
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
		if listed[i].Status == RunStopping {
			run, found, err := LiveRun(ctx, from, row.ID)
			if err != nil {
				return nil, err
			}
			if found {
				listed[i].Status = run.Status
			}
		}
	}

	return listed, nil
}

func PinnedRows(ctx context.Context, from Reader, count int) ([]Row, error) {
	rows, err := from.queries().PinnedRows(ctx, int64(count))
	return rowsFrom(ctx, from, rows, err)
}
