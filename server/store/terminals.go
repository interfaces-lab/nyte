package store

import (
	"context"
	"database/sql"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Terminal is a terminal's record. Code is the exit code of one whose
// process the server saw end.
type Terminal struct {
	ID        id.Terminal
	Chat      *id.Chat
	Folder    string
	Command   string
	Columns   uint16
	Rows      uint16
	PID       int
	StartedAt int64
	Code      *int
}

// InsertTerminal records a terminal whose process has started.
func InsertTerminal(ctx context.Context, tx *Tx, term Terminal) error {
	return tx.write.InsertTerminal(ctx, db.InsertTerminalParams{
		ID: term.ID, Chat: term.Chat, Folder: term.Folder, Command: term.Command,
		Columns: int64(term.Columns), Rows: int64(term.Rows), Pid: int64(term.PID), StartedAt: term.StartedAt,
	})
}

// ExitTerminal records how a running terminal's process ended. A terminal
// that isn't running is left as it is.
func ExitTerminal(ctx context.Context, tx *Tx, term id.Terminal, code int) error {
	return tx.write.ExitTerminal(ctx, db.ExitTerminalParams{ID: term, Code: sql.NullInt64{Int64: int64(code), Valid: true}})
}

func ResizeTerminal(ctx context.Context, tx *Tx, term id.Terminal, columns, rows uint16) error {
	return tx.write.ResizeTerminal(ctx, db.ResizeTerminalParams{ID: term, Columns: int64(columns), Rows: int64(rows)})
}

// DeleteTerminal removes a terminal that has ended. A running one stays.
func DeleteTerminal(ctx context.Context, tx *Tx, term id.Terminal) error {
	return tx.write.DeleteTerminal(ctx, term)
}

// RecoverTerminals marks every terminal still running as lost, because the
// server that ran it went down and nothing saw its process end, and returns
// every record. Each has ended: Code is set for one that exited and absent
// for one that was lost.
func RecoverTerminals(ctx context.Context, tx *Tx) ([]Terminal, error) {
	if err := tx.write.LoseTerminals(ctx); err != nil {
		return nil, err
	}

	rows, err := tx.write.Terminals(ctx)
	if err != nil {
		return nil, err
	}

	terms := make([]Terminal, len(rows))

	for i, row := range rows {
		terms[i] = Terminal{
			ID: row.ID, Chat: row.Chat, Folder: row.Folder, Command: row.Command,
			Columns: uint16(row.Columns), Rows: uint16(row.Rows), PID: int(row.Pid), StartedAt: row.StartedAt, //nolint:gosec // G115: written from uint16 and int.
		}

		if row.Code.Valid {
			terms[i].Code = new(int(row.Code.Int64))
		}
	}

	return terms, nil
}
