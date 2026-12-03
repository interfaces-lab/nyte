// Package store saves the server's state in one SQLite file.
//
// Every write goes through a single connection and is on disk before Write
// returns. Each write that changes a chat takes the next number in one
// sequence, which is what a client's cursor counts.
package store

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

//go:embed migrations/*.sql
var migrations embed.FS

const applicationID = 0x4e595445

type Store struct {
	lock          *os.File
	writer        *sql.DB
	reader        *sql.DB
	read          *db.Queries
	chatWatchers  waiters[id.Chat]
	queueWatchers waiters[struct{}]
}

type Tx struct {
	write     *db.Queries
	sequence  Sequence
	touched   map[id.Chat]struct{}
	queuedRun bool
}

type Snapshot struct {
	read *db.Queries
}

// Sequence is a position in the order of writes. It travels as a decimal
// string, because a JSON number loses precision above 2^53.
type Sequence int64

type waiters[K comparable] struct {
	mu    sync.Mutex
	byKey map[K]map[chan struct{}]struct{}
}

type Reader interface {
	queries() *db.Queries
}

func Open(ctx context.Context, path string) (*Store, error) {
	held, err := lock(lockPath(path))
	if err != nil {
		return nil, err
	}

	// SQLite reads the path as a URI, so a "?" or "#" in a folder name would
	// otherwise cut it short and open a different file than the one locked.
	file := "file:" + (&url.URL{Path: path}).EscapedPath()

	writer, err := sql.Open("sqlite", file+"?_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate")
	if err != nil {
		return nil, errors.Join(err, held.Close())
	}

	writer.SetMaxOpenConns(1)

	if migrateErr := migrate(ctx, writer); migrateErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, migrateErr), writer.Close(), held.Close())
	}

	reader, err := sql.Open("sqlite", file+"?_pragma=query_only(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, errors.Join(err, writer.Close(), held.Close())
	}

	return &Store{lock: held, writer: writer, reader: reader, read: db.New(reader)}, nil
}

// InUse reports whether a server holds the store at path. A stopping server
// closes its sockets first and its store last, so this is how to tell it has
// finished.
func InUse(path string) bool {
	held, err := lock(lockPath(path))
	if err != nil {
		return true
	}

	_ = held.Close()

	return false
}

func lockPath(path string) string {
	return path + ".lock"
}

// Close closes the writer first, so nothing can be written once closing has
// begun, then the readers, and lets go of the lock last.
func (s *Store) Close() error {
	return errors.Join(s.writer.Close(), s.reader.Close(), s.lock.Close())
}

func (s *Store) Write(ctx context.Context, write func(*Tx) error) error {
	tx, err := s.writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}

	writing := &Tx{write: db.New(tx), touched: map[id.Chat]struct{}{}}

	if err := write(writing); err != nil {
		return errors.Join(err, tx.Rollback())
	}

	if err := tx.Commit(); err != nil {
		return err
	}

	for chat := range writing.touched {
		s.chatWatchers.wake(chat)
	}

	if writing.queuedRun {
		s.queueWatchers.wake(struct{}{})
	}

	return nil
}

// Read runs read against one moment of the store, so several queries agree
// with each other even while writes go on.
func (s *Store) Read(ctx context.Context, read func(*Snapshot) error) error {
	tx, err := s.reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	return read(&Snapshot{read: db.New(tx)})
}

// WatchChat returns a channel that is signalled after every write that changes
// the chat, and a function to stop listening. Signals don't queue: several
// writes may arrive as one, so read the chat's state after each.
func (s *Store) WatchChat(chat id.Chat) (<-chan struct{}, func()) {
	return s.chatWatchers.add(chat)
}

// WatchQueue is WatchChat for the set of queued runs: it is signalled after a write
// that queues one.
func (s *Store) WatchQueue() (<-chan struct{}, func()) {
	return s.queueWatchers.add(struct{}{})
}

// Position is the sequence number of the write in progress if it has changed
// a chat, or of the latest write otherwise.
func Position(ctx context.Context, from Reader) (Sequence, error) {
	if tx, writing := from.(*Tx); writing && tx.sequence != 0 {
		return tx.sequence, nil
	}

	latest, err := from.queries().LatestSequence(ctx)

	return Sequence(latest), err
}

func (s Sequence) MarshalText() ([]byte, error) {
	return strconv.AppendInt(nil, int64(s), 10), nil
}

func (s *Sequence) UnmarshalText(text []byte) error {
	value, err := strconv.ParseUint(string(text), 10, 63)
	if err != nil {
		return fmt.Errorf("%q isn't a cursor; it should be the decimal digits a frame or result carried", text)
	}

	*s = Sequence(value)

	return nil
}

func (Sequence) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[0-9]+$"}
}

func Insert[K id.Kind, T any](ctx context.Context, tx *Tx, key id.ID[K], value T) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}

	return tx.write.InsertRecord(ctx, db.InsertRecordParams{Key: key.String(), Value: string(encoded)})
}

func Get[T any, K id.Kind](ctx context.Context, from Reader, key id.ID[K]) (T, bool, error) {
	var value T

	encoded, err := from.queries().GetRecord(ctx, key.String())
	if errors.Is(err, sql.ErrNoRows) {
		return value, false, nil
	}

	if err != nil {
		return value, false, err
	}

	if err := json.Unmarshal([]byte(encoded), &value); err != nil {
		return value, false, fmt.Errorf("record %s: %w", key, err)
	}

	return value, true, nil
}

func List[T any, K id.Kind](ctx context.Context, from Reader, before *id.ID[K], limit int) ([]T, error) {
	var kind id.ID[K]

	prefix := kind.Kind() + "_"
	high := prefix + "~"

	if before != nil {
		high = before.String()
	}

	encoded, err := from.queries().ListRecords(ctx, db.ListRecordsParams{Low: prefix, High: high, Limit: int64(limit)})
	if err != nil {
		return nil, err
	}

	values := make([]T, len(encoded))

	for i, value := range encoded {
		if err := json.Unmarshal([]byte(value), &values[i]); err != nil {
			return nil, fmt.Errorf("a %s record: %w", prefix, err)
		}
	}

	return values, nil
}

func (s *Store) queries() *db.Queries {
	return s.read
}

func (t *Tx) queries() *db.Queries {
	return t.write
}

func (s *Snapshot) queries() *db.Queries {
	return s.read
}

// stamp gives the write its sequence number, the first time it is asked, and
// notes that the write changes the chat so its watchers are woken on commit.
func (t *Tx) stamp(ctx context.Context, chat id.Chat) (int64, error) {
	t.touched[chat] = struct{}{}

	if t.sequence != 0 {
		return int64(t.sequence), nil
	}

	next, err := t.write.BumpSequence(ctx)
	t.sequence = Sequence(next)

	return next, err
}

func (w *waiters[K]) add(key K) (<-chan struct{}, func()) {
	wake := make(chan struct{}, 1)

	w.mu.Lock()
	defer w.mu.Unlock()

	if w.byKey == nil {
		w.byKey = map[K]map[chan struct{}]struct{}{}
	}

	if w.byKey[key] == nil {
		w.byKey[key] = map[chan struct{}]struct{}{}
	}

	w.byKey[key][wake] = struct{}{}

	return wake, func() {
		w.mu.Lock()
		defer w.mu.Unlock()

		delete(w.byKey[key], wake)

		if len(w.byKey[key]) == 0 {
			delete(w.byKey, key)
		}
	}
}

func (w *waiters[K]) wake(key K) {
	w.mu.Lock()
	defer w.mu.Unlock()

	for wake := range w.byKey[key] {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
}

func migrate(ctx context.Context, writer *sql.DB) error {
	steps, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}

	tx, err := writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	var version int

	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}

	var application int64

	if err := tx.QueryRowContext(ctx, "PRAGMA application_id").Scan(&application); err != nil {
		return err
	}

	if version > 0 && application != applicationID {
		return fmt.Errorf("it wasn't created by a Nyte server (application_id %d); move it aside to start a new one", application)
	}

	if version > len(steps) {
		return fmt.Errorf("its schema version %d is newer than this nyte server reads", version)
	}

	for _, step := range steps[version:] {
		statements, err := fs.ReadFile(migrations, step)
		if err != nil {
			return err
		}

		if _, err := tx.ExecContext(ctx, string(statements)); err != nil {
			return fmt.Errorf("%s: %w", step, err)
		}
	}

	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d; PRAGMA application_id = %d", len(steps), applicationID)); err != nil {
		return err
	}

	return tx.Commit()
}
