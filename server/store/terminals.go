package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"slices"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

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
	Lost      bool
}

type Resume struct {
	Argv []string
	Dir  string
}

func InsertTerminal(ctx context.Context, tx *Tx, term Terminal) error {
	return tx.write.InsertTerminal(ctx, db.InsertTerminalParams{
		ID: term.ID, Chat: term.Chat, Folder: term.Folder, Command: term.Command, Title: term.Title,
		Columns: int64(term.Columns), Rows: int64(term.Rows), Pid: int64(term.PID), StartedAt: term.StartedAt,
	})
}

func ExitTerminal(ctx context.Context, tx *Tx, term id.Terminal, code int) error {
	return tx.write.ExitTerminal(ctx, db.ExitTerminalParams{ID: term, Code: sql.NullInt64{Int64: int64(code), Valid: true}})
}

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

func RelaunchTerminal(ctx context.Context, tx *Tx, term id.Terminal, pid int, startedAt int64) error {
	return tx.write.RelaunchTerminal(ctx, db.RelaunchTerminalParams{ID: term, Pid: int64(pid), StartedAt: startedAt})
}

func RenameTerminal(ctx context.Context, tx *Tx, term id.Terminal, title string) error {
	return tx.write.RenameTerminal(ctx, db.RenameTerminalParams{ID: term, Title: title})
}

func ResizeTerminal(ctx context.Context, tx *Tx, term id.Terminal, columns, rows uint16) error {
	return tx.write.ResizeTerminal(ctx, db.ResizeTerminalParams{ID: term, Columns: int64(columns), Rows: int64(rows)})
}

func DeleteTerminal(ctx context.Context, tx *Tx, term id.Terminal) error {
	return tx.write.DeleteTerminal(ctx, term)
}

func RemoveTerminal(ctx context.Context, tx *Tx, term id.Terminal) error {
	if err := tx.write.DeleteTerminal(ctx, term); err != nil {
		return err
	}
	return tx.forget(ctx, Gone{Terminals: []id.Terminal{term}})
}

// Jobs lists the commands that agents of the chats have running in terminals.
func Jobs(ctx context.Context, from Reader, chats []id.Chat) ([]id.Terminal, error) {
	rows, err := from.queries().Terminals(ctx)
	if err != nil {
		return nil, err
	}
	var jobs []id.Terminal
	for _, row := range rows {
		if row.Command != "" && row.Status == "running" && row.Chat != nil && slices.Contains(chats, *row.Chat) {
			jobs = append(jobs, row.ID)
		}
	}
	return jobs, nil
}

func RecoverTerminals(ctx context.Context, tx *Tx) ([]Terminal, error) {
	rows, err := tx.write.Terminals(ctx)
	if err != nil {
		return nil, err
	}
	if err := tx.write.LoseTerminals(ctx); err != nil {
		return nil, err
	}

	terms := make([]Terminal, len(rows))
	for i, row := range rows {
		terms[i] = Terminal{
			ID: row.ID, Chat: row.Chat, Folder: row.Folder, Command: row.Command, Title: row.Title,
			Columns: uint16(row.Columns), Rows: uint16(row.Rows), PID: int(row.Pid), StartedAt: row.StartedAt, //nolint:gosec // G115: written from uint16 and int.
			Lost: row.Status == "running",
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
