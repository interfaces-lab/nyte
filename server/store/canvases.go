package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Canvas is a canvas an agent drew in a chat, compiled to an ES module and
// shown at the tool call that first drew it. Revision counts its draws.
type Canvas struct {
	Chat     id.Chat
	ID       string
	Call     string
	Title    string
	Code     string
	Runtime  int
	Height   int
	Revision int
}

// PutCanvas saves c as a new canvas, or, when replaces is set, draws it over
// the canvas of that ID, which stays at its call. It answers false when the
// canvas to replace isn't in the chat.
func PutCanvas(ctx context.Context, tx *Tx, c Canvas, replaces bool) (bool, error) {
	if err := tx.touch(ctx, c.Chat); err != nil {
		return false, err
	}
	if !replaces {
		return true, tx.write.InsertCanvas(ctx, db.InsertCanvasParams{Chat: c.Chat, ID: c.ID, Call: c.Call, Title: c.Title, Code: c.Code, Runtime: int64(c.Runtime), Height: int64(c.Height)})
	}
	replaced, err := tx.write.ReplaceCanvas(ctx, db.ReplaceCanvasParams{Chat: c.Chat, ID: c.ID, Title: c.Title, Code: c.Code, Runtime: int64(c.Runtime), Height: int64(c.Height)})
	return replaced == 1, err
}

// GetCanvas reads a chat's canvas with its code.
func GetCanvas(ctx context.Context, from Reader, chat id.Chat, canvas string) (Canvas, bool, error) {
	row, err := from.queries().GetCanvas(ctx, db.GetCanvasParams{Chat: chat, ID: canvas})
	if errors.Is(err, sql.ErrNoRows) {
		return Canvas{}, false, nil
	}
	if err != nil {
		return Canvas{}, false, err
	}
	return Canvas{Chat: row.Chat, ID: row.ID, Call: row.Call, Title: row.Title, Code: row.Code, Runtime: int(row.Runtime), Height: int(row.Height), Revision: int(row.Revision)}, true, nil
}

// ChatCanvases lists a chat's canvases without their code, by ID.
func ChatCanvases(ctx context.Context, from Reader, chat id.Chat) ([]Canvas, error) {
	rows, err := from.queries().ChatCanvases(ctx, chat)
	if err != nil {
		return nil, err
	}
	canvases := make([]Canvas, len(rows))
	for i, row := range rows {
		canvases[i] = Canvas{Chat: chat, ID: row.ID, Call: row.Call, Title: row.Title, Runtime: int(row.Runtime), Height: int(row.Height), Revision: int(row.Revision)}
	}
	return canvases, nil
}
