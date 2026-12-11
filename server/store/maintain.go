package store

import (
	"context"
	"errors"
	"time"
)

// SnapshotRoots names the snapshot objects of live runs, of runs that ended
// since then, and of the edits saved since then.
func SnapshotRoots(ctx context.Context, from Reader, since time.Time) ([]string, error) {
	return from.queries().SnapshotRoots(ctx, timestamp(since))
}

// WithSentFiles keeps the writer idle while prune removes unreferenced uploads.
// A pending deletion may roll back, so prune must never join a group commit.
func (s *Store) WithSentFiles(ctx context.Context, prune func([]string) error) error {
	return s.execRaw(ctx, func(ctx context.Context) error {
		sent, err := s.writeQueries.SentFiles(ctx)
		if err != nil {
			return err
		}
		return prune(sent)
	})
}

// Checkpoint gives back free pages and truncates the write-ahead log. It also
// reports a rebuild that failed when the store opened, until one succeeds.
func (s *Store) Checkpoint(ctx context.Context) error {
	return errors.Join(s.rebuilt, s.execRaw(ctx, func(ctx context.Context) error {
		// Limit page moves so one maintenance pass cannot monopolize the writer.
		if _, err := s.wconn.ExecContext(ctx, "PRAGMA incremental_vacuum(1024)"); err != nil {
			return err
		}
		_, err := s.wconn.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
		return err
	}))
}
