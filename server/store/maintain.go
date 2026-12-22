package store

import (
	"context"
	"errors"
	"fmt"
	"time"
)

func SnapshotRoots(ctx context.Context, from Reader, since time.Time) ([]string, error) {
	return from.queries().SnapshotRoots(ctx, timestamp(since))
}

func SentFiles(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().SentFiles(ctx)
}

const (
	reclaimChunk = 2048
	reclaimPass  = 32 * reclaimChunk
)

func (s *Store) Checkpoint(ctx context.Context) error {
	if err := s.execRaw(ctx, "rebuild", func(ctx context.Context) error {
		if s.rebuilt != nil {
			s.rebuilt = rebuild(ctx, s.wconn)
		}
		return s.rebuilt
	}); err != nil {
		return err
	}
	for given := 0; given < reclaimPass; given += reclaimChunk {
		var free int64
		var busy bool
		err := s.execRaw(ctx, "vacuum and checkpoint", func(ctx context.Context) error {
			if _, err := s.wconn.ExecContext(ctx, fmt.Sprintf("PRAGMA incremental_vacuum(%d)", reclaimChunk)); err != nil {
				return err
			}
			// Checkpoint the log into the database and truncate it, never
			// waiting for a reader still on it, so the writer doesn't
			// either: busy says the reader kept it from finishing.
			if _, err := s.wconn.ExecContext(ctx, "PRAGMA busy_timeout = 0"); err != nil {
				return err
			}
			var pages, moved int64
			checkpointed := s.wconn.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &pages, &moved)
			_, restored := s.wconn.ExecContext(ctx, "PRAGMA busy_timeout = 5000")
			if err := errors.Join(checkpointed, restored); err != nil {
				return err
			}
			return s.wconn.QueryRowContext(ctx, "PRAGMA freelist_count").Scan(&free)
		})
		if err != nil || free == 0 || busy {
			return err
		}
	}
	return nil
}
