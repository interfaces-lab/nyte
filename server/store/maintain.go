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

// WithSentFiles calls prune with every file a message, a waiting message or
// one taken back names, read on the writer so no write is half done, and
// runs prune once the writer is free again: walking the uploads takes long.
// A message sent meanwhile names an upload it just made, which prune keeps
// for being new.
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
// the writer free between chunks: on a 2 GB database 2,048 hold it about
// 200 ms. reclaimPass is the most it gives back in one call, 256 MiB.
const (
	reclaimChunk = 2048
	reclaimPass  = 32 * reclaimChunk
)

// Checkpoint gives back free pages, up to reclaimPass, and truncates the
// write-ahead log, a chunk of pages at a time with the writer free between
// chunks. A reader still on the log keeps it from being truncated; giving
// back more would only grow it, so Checkpoint stops there and the next one
// goes on. It first rebuilds a database a failed rebuild left without
// pages to give back.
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
			var err error
			if busy, err = s.truncateLog(ctx); err != nil {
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

// truncateLog checkpoints the write-ahead log into the database and
// truncates it, and reports when a reader still on it kept that from
// finishing. It never waits for the reader, so the writer doesn't either.
func (s *Store) truncateLog(ctx context.Context) (busy bool, err error) {
	if _, err := s.wconn.ExecContext(ctx, "PRAGMA busy_timeout = 0"); err != nil {
		return false, err
	}
	var pages, moved int64
	checkpointed := s.wconn.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &pages, &moved)
	_, restored := s.wconn.ExecContext(ctx, "PRAGMA busy_timeout = 5000")
	return busy, errors.Join(checkpointed, restored)
}
