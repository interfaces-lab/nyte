package store

import (
	"context"
	"database/sql"
	"errors"
	"uuid"

	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Blob is a value kept by name, with the version its last write gave it.
type Blob struct {
	Value   string
	Version string
}

// GetBlob reads the blob name, or reports there is none.
func GetBlob(ctx context.Context, from Reader, name string) (Blob, bool, error) {
	row, err := from.queries().GetBlob(ctx, name)
	if errors.Is(err, sql.ErrNoRows) {
		return Blob{}, false, nil
	}
	return Blob{Value: row.Value, Version: row.Version}, err == nil, err
}

// PutBlob keeps value as the blob name and answers with its new version.
func PutBlob(ctx context.Context, tx *Tx, name, value string) (string, error) {
	version := uuid.NewV7().String()
	return version, tx.write.PutBlob(ctx, db.PutBlobParams{Name: name, Value: value, Version: version})
}

// DeleteBlob deletes the blob name.
func DeleteBlob(ctx context.Context, tx *Tx, name string) error {
	return tx.write.DeleteBlob(ctx, name)
}
