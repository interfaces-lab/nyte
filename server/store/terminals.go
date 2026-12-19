package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Terminal is a terminal as the store keeps it: what it runs and where, its
// size, and its process.
type Terminal struct {
	ID        id.Terminal
	Chat      *id.Chat
	Folder    string
	Command   string
	Title     string
	Columns   uint16
	Rows      uint16
	PID       int
	StartedAt int64
	Code      *int
	Resume    *Resume
}

// Resume is the command that takes a terminal's program up again, and the
// folder it runs in.
type Resume struct {
	Argv []string
	Dir  string
}

// InsertTerminal adds term with its process running.
func InsertTerminal(ctx context.Context, tx *Tx, term Terminal) error {
	return tx.write.InsertTerminal(ctx, db.InsertTerminalParams{
		ID: term.ID, Chat: term.Chat, Folder: term.Folder, Command: term.Command, Title: term.Title,
		Columns: int64(term.Columns), Rows: int64(term.Rows), Pid: int64(term.PID), StartedAt: term.StartedAt,
	})
}

// ExitTerminal records that term's process exited with code, and forgets how
// to resume it. A terminal that isn't running stays as it is.
func ExitTerminal(ctx context.Context, tx *Tx, term id.Terminal, code int) error {
	return tx.write.ExitTerminal(ctx, db.ExitTerminalParams{ID: term, Code: sql.NullInt64{Int64: int64(code), Valid: true}})
}

// SetTerminalResume sets how term takes its program up again, or that it
// can't when resume is nil.
func SetTerminalResume(ctx context.Context, tx *Tx, term id.Terminal, resume *Resume) error {
	set := db.SetTerminalResumeParams{ID: term}
	if resume != nil {
		argv, err := json.Marshal(resume.Argv)
		if err != nil {
			return err
		}
		set.Resume = sql.NullString{String: string(argv), Valid: true}
		set.ResumeDir = sql.NullString{String: resume.Dir, Valid: true}
	}
	return tx.write.SetTerminalResume(ctx, set)
}

// RelaunchTerminal records the process term runs after a relaunch: its pid
// and when it started.
func RelaunchTerminal(ctx context.Context, tx *Tx, term id.Terminal, pid int, startedAt int64) error {
	return tx.write.RelaunchTerminal(ctx, db.RelaunchTerminalParams{ID: term, Pid: int64(pid), StartedAt: startedAt})
}

// RenameTerminal gives term title.
func RenameTerminal(ctx context.Context, tx *Tx, term id.Terminal, title string) error {
	return tx.write.RenameTerminal(ctx, db.RenameTerminalParams{ID: term, Title: title})
}

// ResizeTerminal records term's size.
func ResizeTerminal(ctx context.Context, tx *Tx, term id.Terminal, columns, rows uint16) error {
	return tx.write.ResizeTerminal(ctx, db.ResizeTerminalParams{ID: term, Columns: int64(columns), Rows: int64(rows)})
}

// DeleteTerminal deletes term.
func DeleteTerminal(ctx context.Context, tx *Tx, term id.Terminal) error {
	return tx.write.DeleteTerminal(ctx, term)
}

// RemoveTerminal deletes a terminal for good, where DeleteTerminal makes room
// for the same terminal to start again.
func RemoveTerminal(ctx context.Context, tx *Tx, term id.Terminal) error {
	if err := tx.write.DeleteTerminal(ctx, term); err != nil {
		return err
	}
	return tx.forget(ctx, Gone{Terminals: []id.Terminal{term}})
}

// RecoverTerminals marks the terminals a server that stopped left running as
// lost, and reads every terminal.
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
			ID: row.ID, Chat: row.Chat, Folder: row.Folder, Command: row.Command, Title: row.Title,
			Columns: uint16(row.Columns), Rows: uint16(row.Rows), PID: int(row.Pid), StartedAt: row.StartedAt, //nolint:gosec // G115: written from uint16 and int.
		}
		if row.Code.Valid {
			terms[i].Code = new(int(row.Code.Int64))
		}
		if row.Resume.Valid {
			var argv []string
			if err := json.Unmarshal([]byte(row.Resume.String), &argv); err != nil {
				return nil, err
			}
			terms[i].Resume = &Resume{Argv: argv, Dir: row.ResumeDir.String}
		}
	}
	return terms, nil
}
