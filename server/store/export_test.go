package store

import (
	"context"
	"database/sql"
	"errors"
	"runtime"
	"unsafe"

	"modernc.org/libc"
	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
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

func (s *Store) ReadersKept() int { return readersKept }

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

type Step struct {
	ID, Parent int
	Detail     string
}

func (s *Store) Explain(ctx context.Context, query string, params int) (plan []Step, err error) {
	err = s.execRaw(ctx, "test", func(ctx context.Context) error {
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

func (s *Store) Count(ctx context.Context, query string, args ...any) (n int64, err error) {
	err = s.execRaw(ctx, "test", func(ctx context.Context) error {
		return s.wconn.QueryRowContext(ctx, query, args...).Scan(&n)
	})
	return n, err
}

func (s *Store) LimitParameters(ctx context.Context, n int) error {
	rc, err := s.getReadConn(ctx)
	if err != nil {
		return err
	}
	defer s.putReadConn(rc)
	_, reader := sqlite.Limit(rc.conn, sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, n)
	_, writer := sqlite.Limit(s.wconn, sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, n)
	return errors.Join(reader, writer)
}

func (s *Store) Exec(ctx context.Context, statements string) error {
	return s.execRaw(ctx, "test", func(ctx context.Context) error {
		_, err := s.wconn.ExecContext(ctx, statements)
		return err
	})
}

func (s *Store) HoldRead(ctx context.Context) (release func(), err error) {
	rc, err := s.getReadConn(ctx)
	if err != nil {
		return nil, err
	}
	var n int64
	if _, err := rc.ExecContext(ctx, "BEGIN"); err != nil {
		return nil, errors.Join(err, rc.close())
	}
	if err := rc.conn.QueryRowContext(ctx, "SELECT count(*) FROM chats").Scan(&n); err != nil {
		return nil, errors.Join(err, rc.close())
	}
	return func() {
		_, _ = rc.ExecContext(context.Background(), "ROLLBACK")
		s.putReadConn(rc)
	}, nil
}

func (s *Store) HoldWriter(name string, until <-chan struct{}) <-chan error {
	held, done := make(chan struct{}), make(chan error, 1)
	go func() {
		done <- s.execRaw(context.Background(), name, func(context.Context) error {
			close(held)
			<-until
			return nil
		})
	}()
	<-held
	return done
}

func (s *Store) FailedRebuild(why error) {
	_ = s.execRaw(context.Background(), "test", func(context.Context) error {
		s.rebuilt = why
		return nil
	})
}

// ReadOutlineTail is OutlineTail without the outlines held in memory.
func ReadOutlineTail(ctx context.Context, from Reader, chat id.Chat, tip id.Entry, maxTurns int) ([]Outlined, bool, error) {
	return readOutlineTail(ctx, from, chat, tip, maxTurns)
}

// CountChatsByFolder is ChatsByFolder without the counts held in memory.
func CountChatsByFolder(ctx context.Context, from Reader) (map[string]int, error) {
	rows, err := from.queries().ChatsByFolder(ctx)
	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Project] = int(row.Chats)
	}
	return counts, err
}

type afterQuery struct {
	db.DBTX
	do func()
}

func (a afterQuery) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	rows, err := a.DBTX.QueryContext(ctx, query, args...)
	a.do()
	return rows, err
}

// AfterQuery runs do each time the store itself, outside a snapshot, has begun
// to read rows and not yet used them.
func (s *Store) AfterQuery(do func()) { s.read = db.New(afterQuery{s.readStmts, do}) }

func (s *Store) OutlinesHeld(chat id.Chat) (ofChat, total int) {
	s.outlines.mu.Lock()
	defer s.outlines.mu.Unlock()
	if held := s.outlines.chats[chat]; held != nil {
		ofChat = len(held.ids)
	}
	return ofChat, s.outlines.total
}

const OutlinesHeldMost = outlinesHeld

func (s *Store) HoldOutline(chat id.Chat, entries int) {
	s.outlines.reader().put(chat, columns{ids: make([]id.Entry, entries)}, false)
}

// CopyPathInOneWrite is how CopyPath was: it reads the path, and each run on
// it, in the write that copies them.
func CopyPathInOneWrite(ctx context.Context, tx *Tx, from id.Chat, tip id.Entry, to id.Chat) error {
	rows, err := tx.write.Path(ctx, db.PathParams{Chat: from, Tip: tip})
	if err != nil {
		return err
	}
	sequence := tx.touch(to)
	tx.outlines.from.wrote(to, 1)

	entries, runs := map[id.Entry]id.Entry{}, map[id.Run]id.Run{}
	var originals []id.Run
	var parent *id.Entry
	for i, row := range rows {
		copied := id.NewEntry()
		entries[row.ID] = copied
		if _, seen := runs[row.Run]; !seen {
			runs[row.Run] = id.NewRun()
			originals = append(originals, row.Run)
		}
		if err := tx.write.InsertEntry(ctx, db.InsertEntryParams{ID: copied, Chat: to, Number: int64(i) + 1, Parent: parent, At: row.At, Body: row.Body, Sequence: sequence, Run: runs[row.Run]}); err != nil {
			return err
		}
		parent = &copied
	}
	for _, run := range originals {
		original, err := tx.write.GetRun(ctx, run)
		if err != nil {
			return err
		}
		input, found := entries[original.Input]
		if !found {
			input = *parent
		}
		if err := tx.write.CopyRun(ctx, db.CopyRunParams{ID: runs[run], Chat: to, Input: input, Sequence: sequence, Original: run}); err != nil {
			return err
		}
	}
	if err := tx.write.CopyCanvases(ctx, db.CopyCanvasesParams{Copy: to, Original: from}); err != nil {
		return err
	}
	return MoveHead(ctx, tx, to, *parent)
}
