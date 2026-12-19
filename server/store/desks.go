package store

import (
	"context"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Desk is a desk as stored: the desks package owns what body holds.
type Desk struct {
	ID       string
	Label    string
	Position int
	Revision int64
	Body     string
}

// Gone is what a write took away for good: the chats it deleted or archived
// and the terminals it removed.
type Gone struct {
	Chats     []id.Chat
	Terminals []id.Terminal
}

// Desks reads every desk in its order.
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

// PutDesk saves d whole, adding it or replacing the desk of its ID.
func PutDesk(ctx context.Context, tx *Tx, d Desk) error {
	tx.desks = true
	return tx.write.PutDesk(ctx, db.PutDeskParams{ID: d.ID, Label: d.Label, Position: int64(d.Position), Revision: d.Revision, Body: d.Body})
}

// DeleteDesk deletes the desk whose ID is desk.
func DeleteDesk(ctx context.Context, tx *Tx, desk string) error {
	tx.desks = true
	return tx.write.DeleteDesk(ctx, desk)
}

// WatchDesks returns a channel that a write to the desks wakes, and the func
// that stops the watch. It folds wakes as [Store.WatchChat] does.
func (s *Store) WatchDesks() (<-chan struct{}, func()) {
	return s.deskWatchers.add(struct{}{})
}

// forget tells the store's Forget what tx took away for good.
func (t *Tx) forget(ctx context.Context, gone Gone) error {
	if t.forgetting == nil {
		return nil
	}
	return t.forgetting(ctx, t, gone)
}
