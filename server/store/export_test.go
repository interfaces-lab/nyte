package store

import (
	"context"
	"runtime"
	"unsafe"

	"modernc.org/libc"
	sqlite3 "modernc.org/sqlite/lib"
)

func (s *Store) WaitQueued(n int) {
	for {
		s.writeMu.Lock()
		queued := len(s.writeQueue)
		s.writeMu.Unlock()
		if queued >= n {
			return
		}
		runtime.Gosched()
	}
}

// ReadEveryEntry reads the body of every entry on a reader from the pool, as
// reading transcripts does, and answers with their length.
func (s *Store) ReadEveryEntry(ctx context.Context) (int64, error) {
	rc, err := s.getReadConn(ctx)
	if err != nil {
		return 0, err
	}
	defer s.putReadConn(rc)

	var read int64
	err = rc.conn.QueryRowContext(ctx, "SELECT coalesce(sum(length(body)), 0) FROM entries").Scan(&read)
	return read, err
}

// Pragma reads a pragma on the writer and on a reader from the pool.
func (s *Store) Pragma(ctx context.Context, name string) (writer, reader int64, err error) {
	if err := s.wconn.QueryRowContext(ctx, "PRAGMA "+name).Scan(&writer); err != nil {
		return 0, 0, err
	}
	rc, err := s.getReadConn(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer s.putReadConn(rc)
	err = rc.conn.QueryRowContext(ctx, "PRAGMA "+name).Scan(&reader)
	return writer, reader, err
}

// ReadersKept is how many readers the store keeps open between reads.
func (s *Store) ReadersKept() int { return readersKept }

// ResetSQLitePeak starts SQLite's peak again from what it holds now.
func ResetSQLitePeak() {
	tls := libc.NewTLS()
	defer tls.Close()

	var counts [2]int64
	var pinned runtime.Pinner
	pinned.Pin(&counts)
	defer pinned.Unpin()

	at := uintptr(unsafe.Pointer(&counts))
	sqlite3.Xsqlite3_status64(tls, sqlite3.SQLITE_STATUS_MEMORY_USED, at, at+8, 1)
}

// Step is a line of a query plan: its node, the node it is under, and what
// SQLite does there.
type Step struct {
	ID, Parent int
	Detail     string
}

// Explain reads the plan of query on the writer, with its params null.
func (s *Store) Explain(ctx context.Context, query string, params int) (plan []Step, err error) {
	err = s.execRaw(ctx, func(ctx context.Context) error {
		rows, err := s.wconn.QueryContext(ctx, "EXPLAIN QUERY PLAN "+query, make([]any, params)...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var step Step
			var unused int
			if err := rows.Scan(&step.ID, &step.Parent, &unused, &step.Detail); err != nil {
				return err
			}
			plan = append(plan, step)
		}
		return rows.Err()
	})
	return plan, err
}
