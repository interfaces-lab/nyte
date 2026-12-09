package store

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
	"uuid"

	"github.com/google/jsonschema-go/jsonschema"
	"golang.org/x/sys/unix"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

//go:embed migrations/*.sql
var migrations embed.FS

const applicationID = 0x4e595441

type Store struct {
	lock          *os.File
	writer        *sql.DB
	reader        *sql.DB
	read          *db.Queries
	id            string
	seq           atomic.Int64
	chatWatchers  waiters[id.Chat]
	listWatchers  waiters[struct{}]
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

type Sequence int64

type waiters[K comparable] struct {
	mu    sync.Mutex
	byKey map[K]map[chan struct{}]struct{}
}

type Reader interface {
	queries() *db.Queries
}

func Open(ctx context.Context, path string) (*Store, error) {
	held, err := lock(path)
	if err != nil {
		return nil, err
	}

	created, err := os.OpenFile(filepath.Clean(path), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, errors.Join(err, held.Close())
	}

	if closeErr := created.Close(); closeErr != nil {
		return nil, errors.Join(closeErr, held.Close())
	}

	file := "file:" + (&url.URL{Path: path}).EscapedPath()

	writer, err := sql.Open("sqlite", file+"?_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=fullfsync(1)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate")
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

	s := &Store{lock: held, writer: writer, reader: reader, read: db.New(reader)}

	queries := db.New(writer)

	saved, idErr := queries.ServerID(ctx)
	if errors.Is(idErr, sql.ErrNoRows) {
		saved = "server_" + uuid.NewV7().String()
		idErr = queries.InsertServer(ctx, saved)
	}

	if idErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, idErr), s.Close())
	}

	s.id = saved

	latest, seqErr := queries.LatestSequence(ctx)
	if seqErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, seqErr), s.Close())
	}

	s.seq.Store(latest)

	return s, nil
}

func (s *Store) ID() string {
	return s.id
}

func (s *Store) Seq() Sequence {
	return Sequence(s.seq.Load())
}

func InUse(path string) bool {
	held, err := lock(path)
	if err == nil {
		_ = held.Close()
	}

	return errors.Is(err, unix.EWOULDBLOCK)
}

func lock(path string) (*os.File, error) {
	file, err := os.OpenFile(filepath.Clean(path)+".lock", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}

	if err := unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		return nil, errors.Join(fmt.Errorf("another nyte server is using %s: %w", path, err), file.Close())
	}

	return file, nil
}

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

	now := timestamp(time.Now())

	for chat := range writing.touched {
		if err := writing.write.TouchChat(ctx, db.TouchChatParams{ID: chat, Sequence: int64(writing.sequence), UpdatedAt: now}); err != nil {
			return errors.Join(err, tx.Rollback())
		}
	}

	if err := tx.Commit(); err != nil {
		return err
	}

	if writing.sequence != 0 {
		s.seq.Store(int64(writing.sequence))
	}

	for chat := range writing.touched {
		s.chatWatchers.wake(chat)
	}

	if len(writing.touched) > 0 {
		s.listWatchers.wake(struct{}{})
	}

	if writing.queuedRun {
		s.queueWatchers.wake(struct{}{})
	}

	return nil
}

func (s *Store) Read(ctx context.Context, read func(*Snapshot) error) error {
	tx, err := s.reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	return read(&Snapshot{read: db.New(tx)})
}

func (s *Store) WatchChat(chat id.Chat) (<-chan struct{}, func()) {
	return s.chatWatchers.add(chat)
}

func (s *Store) WatchList() (<-chan struct{}, func()) {
	return s.listWatchers.add(struct{}{})
}

func (s *Store) Wake(chat id.Chat) {
	s.chatWatchers.wake(chat)
}

func (s *Store) WatchQueue() (<-chan struct{}, func()) {
	return s.queueWatchers.add(struct{}{})
}

func (t *Tx) Position(ctx context.Context) (Sequence, error) {
	if t.sequence != 0 {
		return t.sequence, nil
	}

	latest, err := t.write.LatestSequence(ctx)

	return Sequence(latest), err
}

func (s *Snapshot) Position(ctx context.Context) (Sequence, error) {
	latest, err := s.read.LatestSequence(ctx)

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

func (s *Store) queries() *db.Queries {
	return s.read
}

func (t *Tx) queries() *db.Queries {
	return t.write
}

func (s *Snapshot) queries() *db.Queries {
	return s.read
}

func (t *Tx) touch(ctx context.Context, chat id.Chat) error {
	_, err := t.stamp(ctx, chat)

	return err
}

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
		return fmt.Errorf("it wasn't created by this Nyte server (application_id %d); move it aside to start a new one", application)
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
