package store

import "context"

func SnapshotRoots(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().SnapshotRoots(ctx)
}

func SentFiles(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().SentFiles(ctx)
}

func (s *Store) Checkpoint(ctx context.Context) error {
	return s.execRaw(ctx, func(ctx context.Context) error {
		_, err := s.wconn.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
		return err
	})
}
