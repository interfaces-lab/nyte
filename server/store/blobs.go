package store

import (
	"context"
	"database/sql"
	"errors"
	"uuid"

	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Blob is a named value the engine keeps in the store. Version names this
// value of it and no other, so a writer can say which value it replaces.
type Blob struct {
	Value   string
	Version string
}

func GetBlob(ctx context.Context, from Reader, name string) (Blob, bool, error) {
	row, err := from.queries().GetBlob(ctx, name)
	if errors.Is(err, sql.ErrNoRows) {
		return Blob{}, false, nil
	}

	return Blob{Value: row.Value, Version: row.Version}, err == nil, err
}

// PutBlob keeps a value under a name and returns the version it made.
func PutBlob(ctx context.Context, tx *Tx, name, value string) (string, error) {
	version := uuid.NewV7().String()

	return version, tx.write.PutBlob(ctx, db.PutBlobParams{Name: name, Value: value, Version: version})
}

func DeleteBlob(ctx context.Context, tx *Tx, name string) error {
	return tx.write.DeleteBlob(ctx, name)
}
