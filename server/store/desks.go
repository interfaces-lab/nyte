package store

import (
	"context"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Desk struct {
	ID       string
	Label    string
	Position int
	Revision int64
	Body     string
}

type Gone struct {
	Chats     []id.Chat
	Terminals []id.Terminal
}

func Desks(ctx context.Context, from Reader) ([]Desk, error) {
	rows, err := from.queries().Desks(ctx)
	if err != nil {
		return nil, err
	}
	desks := make([]Desk, len(rows))
	for i, row := range rows {
		desks[i] = Desk{ID: row.ID, Label: row.Label, Position: int(row.Position), Revision: row.Revision, Body: row.Body}
	}
	return desks, nil
}

func PutDesk(ctx context.Context, tx *Tx, d Desk) error {
	tx.desks = true
	return tx.write.PutDesk(ctx, db.PutDeskParams{ID: d.ID, Label: d.Label, Position: int64(d.Position), Revision: d.Revision, Body: d.Body})
}

func (s *Store) WatchDesks() (<-chan struct{}, func()) {
	return s.deskWatchers.add(struct{}{})
}

func (t *Tx) forget(ctx context.Context, gone Gone) error {
	if t.forgetting == nil {
		return nil
	}
	return t.forgetting(ctx, t, gone)
}
