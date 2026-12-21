package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Canvas is a version of a canvas an agent drew in a chat, compiled to an ES
// module and shown at the tool call that drew it. A canvas keeps every
// version, numbered from 1; Latest is the canvas's newest when it was read.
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
	// State is what the owner left set in this version, as JSON, or nil.
	State []byte
	// Error is what failed as the version compiled or drew, or empty.
	Error string
}

// PutCanvas saves c as version 1 of a new canvas, or, when adds is set, as
// the next version of the canvas of that ID, which starts from the state the
// owner left in the version before it. It answers with the version it saved,
// 0 when the canvas to add to isn't in the chat.
func PutCanvas(ctx context.Context, tx *Tx, c Canvas, adds bool) (int, error) {
	if err := tx.touch(ctx, c.Chat); err != nil {
		return 0, err
	}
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

// GetCanvas reads a version of a chat's canvas with its code and state; a
// version of 0 reads the latest.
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

// ChatCanvases lists every version of a chat's canvases without their code
// or state, by ID and then version.
func ChatCanvases(ctx context.Context, from Reader, chat id.Chat) ([]Canvas, error) {
	rows, err := from.queries().ChatCanvasVersions(ctx, chat)
	if err != nil {
		return nil, err
	}
	canvases := make([]Canvas, len(rows))
	for i, row := range rows {
		canvases[i] = Canvas{Chat: chat, ID: row.Canvas, Version: int(row.Version), Call: row.Call, Title: row.Title, Runtime: int(row.Runtime), Height: int(row.Height), Error: row.Error}
	}
	// Rows come by version within a canvas, so a canvas's last row is its
	// latest.
	for i := len(canvases) - 1; i >= 0; i-- {
		canvases[i].Latest = canvases[i].Version
		if i+1 < len(canvases) && canvases[i+1].ID == canvases[i].ID {
			canvases[i].Latest = canvases[i+1].Latest
		}
	}
	return canvases, nil
}

// SetCanvasState keeps state, JSON or nil, as what the owner left set in a
// version of a chat's canvas. It answers false when the chat has no such
// version. It doesn't touch the chat: a slider's value is no news to the
// chat's row or its watchers.
func SetCanvasState(ctx context.Context, tx *Tx, chat id.Chat, canvas string, version int, state []byte) (bool, error) {
	saved := sql.NullString{String: string(state), Valid: state != nil}
	n, err := tx.write.SetCanvasState(ctx, db.SetCanvasStateParams{Chat: chat, Canvas: canvas, Version: int64(version), State: saved})
	return n == 1, err
}

// SetCanvasError keeps what failed as a version of a chat's canvas drew. It
// answers false when the chat has no such version.
func SetCanvasError(ctx context.Context, tx *Tx, chat id.Chat, canvas string, version int, failed string) (bool, error) {
	n, err := tx.write.SetCanvasError(ctx, db.SetCanvasErrorParams{Chat: chat, Canvas: canvas, Version: int64(version), Error: failed})
	return n == 1, err
}

// SetCanvasHeight keeps the height a version of a chat's canvas drew at. It
// answers false when the chat has no such version.
func SetCanvasHeight(ctx context.Context, tx *Tx, chat id.Chat, canvas string, version, height int) (bool, error) {
	n, err := tx.write.SetCanvasHeight(ctx, db.SetCanvasHeightParams{Chat: chat, Canvas: canvas, Version: int64(version), Height: int64(height)})
	return n == 1, err
}
