package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Canvas struct {
	Chat    id.Chat
	ID      string
	Version int
	Latest  int
	Call    string
	Title   string
	Code    string
	Runtime int
	Height  int
	State   []byte
	Error   string
}

func PutCanvas(ctx context.Context, tx *Tx, c Canvas, adds bool) (int, error) {
	tx.touch(c.Chat)
	version, state := 1, sql.NullString{}
	if adds {
		before, err := tx.write.LatestCanvasVersion(ctx, db.LatestCanvasVersionParams{Chat: c.Chat, Canvas: c.ID})
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}
		version, state = int(before.Version)+1, before.State
	}
	return version, tx.write.InsertCanvasVersion(ctx, db.InsertCanvasVersionParams{
		Chat:    c.Chat,
		Canvas:  c.ID,
		Version: int64(version),
		Call:    c.Call,
		Title:   c.Title,
		Code:    c.Code,
		Runtime: int64(c.Runtime),
		Height:  int64(c.Height),
		State:   state,
		Error:   c.Error,
	})
}

func GetCanvas(ctx context.Context, from Reader, chat id.Chat, canvas string, version int) (Canvas, bool, error) {
	latest, err := from.queries().LatestCanvasVersion(ctx, db.LatestCanvasVersionParams{Chat: chat, Canvas: canvas})
	if errors.Is(err, sql.ErrNoRows) {
		return Canvas{}, false, nil
	}
	if err != nil {
		return Canvas{}, false, err
	}
	if version == 0 {
		version = int(latest.Version)
	}
	row, err := from.queries().GetCanvasVersion(ctx, db.GetCanvasVersionParams{Chat: chat, Canvas: canvas, Version: int64(version)})
	if errors.Is(err, sql.ErrNoRows) {
		return Canvas{}, false, nil
	}
	if err != nil {
		return Canvas{}, false, err
	}
	c := Canvas{
		Chat:    row.Chat,
		ID:      row.Canvas,
		Version: int(row.Version),
		Latest:  int(latest.Version),
		Call:    row.Call,
		Title:   row.Title,
		Code:    row.Code,
		Runtime: int(row.Runtime),
		Height:  int(row.Height),
		Error:   row.Error,
	}
	if row.State.Valid {
		c.State = []byte(row.State.String)
	}
	return c, true, nil
}

func ChatCanvases(ctx context.Context, from Reader, chat id.Chat) ([]Canvas, error) {
	rows, err := from.queries().ChatCanvasVersions(ctx, chat)
	if err != nil {
		return nil, err
	}
	canvases := make([]Canvas, len(rows))
	for i, row := range rows {
		canvases[i] = Canvas{Chat: chat, ID: row.Canvas, Version: int(row.Version), Call: row.Call, Title: row.Title, Runtime: int(row.Runtime), Height: int(row.Height), Error: row.Error}
	}
	for i := len(canvases) - 1; i >= 0; i-- {
		canvases[i].Latest = canvases[i].Version
		if i+1 < len(canvases) && canvases[i+1].ID == canvases[i].ID {
			canvases[i].Latest = canvases[i+1].Latest
		}
	}
	return canvases, nil
}

func SetCanvasState(ctx context.Context, tx *Tx, chat id.Chat, canvas string, version int, state []byte) (bool, error) {
	saved := sql.NullString{String: string(state), Valid: state != nil}
	n, err := tx.write.SetCanvasState(ctx, db.SetCanvasStateParams{Chat: chat, Canvas: canvas, Version: int64(version), State: saved})
	return n == 1, err
}

func ReportCanvas(ctx context.Context, tx *Tx, chat id.Chat, canvas string, version, height int, failed string) (bool, error) {
	n, err := tx.write.ReportCanvas(ctx, db.ReportCanvasParams{Chat: chat, Canvas: canvas, Version: int64(version), Height: int64(height), Error: failed})
	return n == 1, err
}
