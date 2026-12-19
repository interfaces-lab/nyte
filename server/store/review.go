package store

import (
	"context"
	"encoding/json/v2"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// ReviewFile is a file agents changed that the owner hasn't reviewed all of.
type ReviewFile struct {
	Path    string
	Base    *string
	Created bool
	Chats   []id.Chat
	Version int64
}

// ReviewFiles reads every file waiting for review, by path.
func ReviewFiles(ctx context.Context, from Reader) ([]ReviewFile, error) {
	rows, err := from.queries().ReviewFiles(ctx)
	if err != nil {
		return nil, err
	}
	files := make([]ReviewFile, len(rows))
	for i, row := range rows {
		files[i] = ReviewFile{Path: row.Path, Base: row.Base, Created: row.Created, Version: row.Version}
		if err := json.Unmarshal([]byte(row.Chats), &files[i].Chats); err != nil {
			return nil, err
		}
	}
	return files, nil
}

// PutReviewFile saves f, adding it or replacing the entry of its path.
func PutReviewFile(ctx context.Context, tx *Tx, f ReviewFile) error {
	chats, err := json.Marshal(f.Chats)
	if err != nil {
		return err
	}
	return tx.write.PutReviewFile(ctx, db.PutReviewFileParams{Path: f.Path, Base: f.Base, Created: f.Created, Chats: string(chats), Version: f.Version, CreatedAt: tx.now, UpdatedAt: tx.now})
}

// DeleteReviewFile deletes the entry of path, if there is one.
func DeleteReviewFile(ctx context.Context, tx *Tx, path string) error {
	return tx.write.DeleteReviewFile(ctx, path)
}
