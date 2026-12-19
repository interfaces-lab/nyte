package store

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// SnapshotRoots names the snapshot objects of live runs, of runs that ended
// since then, and of the edits saved since then.
func SnapshotRoots(ctx context.Context, from Reader, since time.Time) ([]string, error) {
	return from.queries().SnapshotRoots(ctx, timestamp(since))
}

// WithSentFiles calls prune with the path of every file that a message, a
// waiting message or a withdrawn message names. It reads them on the writer,
// between writes, so no write is half done. It calls prune once the writer
// is free again, because walking the uploads takes long. An upload sent
// after the read isn't in the list, so prune must keep uploads that are
// new.
func (s *Store) WithSentFiles(ctx context.Context, prune func([]string) error) error {
	var sent []string
	if err := s.execRaw(ctx, func(ctx context.Context) (err error) {
		sent, err = s.writeQueries.SentFiles(ctx)
		return err
	}); err != nil {
		return err
	}
	return prune(sent)
}

// reclaimChunk is how many free pages Checkpoint gives back at a time, with
// the writer free between chunks. On a 2 GB database, 2,048 pages hold the
// writer about 200 ms. reclaimPass is the most pages it gives back in one
// call, 256 MiB.
const (
	reclaimChunk = 2048
	reclaimPass  = 32 * reclaimChunk
)

// Checkpoint gives the database's free pages back to the file system and
// truncates the write-ahead log. It works reclaimChunk pages at a time,
// freeing the writer between chunks, and gives back reclaimPass pages at
// most per call. It stops early when a reader still on the log keeps it
// from being truncated, since giving back more would only grow the log. The
// next call goes on.
//
// When the rebuild at [Open] failed, Checkpoint tries it again first, and
// returns its error while it keeps failing.
func (s *Store) Checkpoint(ctx context.Context) error {
	if err := s.execRaw(ctx, func(ctx context.Context) error {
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
		err := s.execRaw(ctx, func(ctx context.Context) error {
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
