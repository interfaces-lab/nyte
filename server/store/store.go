package store

import (
	"cmp"
	"context"
	"database/sql"
	"embed"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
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

const (
	applicationID         = 0x4e595441
	autoVacuumIncremental = 2
	maxWriteBatch         = 64
	sharedPragmas         = "_pragma=busy_timeout(5000)&_pragma=cache_size(-32000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(67108864)"
)

type Store struct {
	lock          *os.File
	writer        *sql.DB
	wconn         *sql.Conn
	writeQueries  *db.Queries
	reader        *sql.DB
	read          *db.Queries
	id            string
	seq           atomic.Int64
	chatWatchers  waiters[id.Chat]
	listWatchers  waiters[struct{}]
	queueWatchers waiters[struct{}]
	deskWatchers  waiters[struct{}]

	// Writes queue for the one goroutine that commits them; see writeLoop.
	writeMu     sync.Mutex
	writeQueued *sync.Cond
	writeClosed bool
	writeQueue  []*writeReq
	written     chan struct{}

	deleteMu        sync.Mutex
	deleteNext      uint64
	deleteListeners map[uint64]func([]id.Chat)

	// Ended, when set, is told each run a write ended, once the write has
	// committed: completed, failed or stopped, with its reason. It runs on the
	// writing goroutine, so it must not block or write.
	Ended func(Run)

	// Forget, when set, is told what a write took away for good, inside that
	// write: what it changes commits with the write, and its error fails it.
	// Set it before the first write.
	Forget func(context.Context, *Tx, Gone) error

	rebuilt error
}

// A writeReq is a write waiting for the writer: a transaction's part in fn,
// or raw work that needs the writer idle and outside any transaction.
type writeReq struct {
	ctx context.Context
	fn  func(*Tx) error
	raw func(context.Context) error

	tx       Tx
	err      error
	panicked bool
	panicVal any
	done     chan struct{}
}

type Tx struct {
	write        *db.Queries
	sequence     Sequence
	firstTouched id.Chat
	hasTouched   bool
	moreTouched  map[id.Chat]struct{}
	deleted      []id.Chat
	ended        []Run
	queuedRun    bool
	listed       bool
	desks        bool
	forgetting   func(context.Context, *Tx, Gone) error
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
		return nil, errors.Join(err, unlock(held))
	}
	if closeErr := created.Close(); closeErr != nil {
		return nil, errors.Join(closeErr, unlock(held))
	}

	file := "file:" + (&url.URL{Path: path}).EscapedPath()

	writer, err := sql.Open("sqlite", file+"?_pragma=auto_vacuum(INCREMENTAL)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=fullfsync(1)&_pragma=foreign_keys(1)&"+sharedPragmas+"&_txlock=immediate")
	if err != nil {
		return nil, errors.Join(err, unlock(held))
	}
	writer.SetMaxOpenConns(1)

	if migrateErr := migrate(ctx, writer); migrateErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, migrateErr), writer.Close(), unlock(held))
	}
	rebuilt := vacuumIncrementally(ctx, writer)

	reader, err := sql.Open("sqlite", file+"?_pragma=query_only(1)&"+sharedPragmas)
	if err != nil {
		return nil, errors.Join(err, writer.Close(), unlock(held))
	}
	reader.SetMaxIdleConns(max(4, runtime.NumCPU()))

	wconn, err := writer.Conn(ctx)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), reader.Close(), writer.Close(), unlock(held))
	}

	s := &Store{
		lock:         held,
		writer:       writer,
		wconn:        wconn,
		writeQueries: db.New(writeDBTX{wconn}),
		reader:       reader,
		read:         db.New(reader),
		written:      make(chan struct{}),
		rebuilt:      rebuilt,
	}
	s.writeQueued = sync.NewCond(&s.writeMu)
	go s.writeLoop()

	saved, idErr := s.writeQueries.ServerID(ctx)
	if errors.Is(idErr, sql.ErrNoRows) {
		saved = "server_" + uuid.NewV7().String()
		idErr = s.writeQueries.InsertServer(ctx, saved)
	}
	if idErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, idErr), s.Close())
	}
	s.id = saved

	latest, seqErr := s.writeQueries.LatestSequence(ctx)
	if seqErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, seqErr), s.Close())
	}
	s.seq.Store(latest)

	return s, nil
}

func (s *Store) ID() string    { return s.id }
func (s *Store) Seq() Sequence { return Sequence(s.seq.Load()) }

func InUse(path string) bool {
	held, err := lock(path)
	if err == nil {
		_ = unlock(held)
	}
	return errors.Is(err, unix.EWOULDBLOCK)
}

func unlock(file *os.File) error {
	return errors.Join(unix.Flock(int(file.Fd()), unix.LOCK_UN), file.Close())
}

func lock(path string) (*os.File, error) {
	file, err := os.OpenFile(filepath.Clean(path)+".lock", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}

	if flockErr := unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB); flockErr != nil {
		holder, _ := io.ReadAll(io.LimitReader(file, 256))
		return nil, errors.Join(fmt.Errorf("another nyte server (%s) is using %s: %w", cmp.Or(strings.Join(strings.Fields(string(holder)), " on "), "unknown"), path, flockErr), file.Close())
	}

	host, _ := os.Hostname()
	truncated := file.Truncate(0)
	_, wrote := file.WriteAt(fmt.Appendf(nil, "%d\n%s\n", os.Getpid(), host), 0)
	if writeErr := errors.Join(truncated, wrote); writeErr != nil {
		return nil, errors.Join(writeErr, unlock(file))
	}

	return file, nil
}

func (s *Store) Close() error {
	s.writeMu.Lock()
	if s.writeClosed {
		s.writeMu.Unlock()
		return nil
	}
	s.writeClosed = true
	s.writeQueued.Signal()
	s.writeMu.Unlock()
	<-s.written

	_, ckptErr := s.wconn.ExecContext(context.Background(), "PRAGMA wal_checkpoint(TRUNCATE)")

	return errors.Join(
		ckptErr,
		s.wconn.Close(),
		s.writer.Close(),
		s.reader.Close(),
		unlock(s.lock),
	)
}

// Write runs write in a transaction and returns once it is committed to disk,
// waking the watchers of what it changed first. Writes queued while another
// commits share the next transaction, each in a savepoint of its own: a write
// that fails or panics undoes only its own changes, and every write in the
// transaction returns only after their shared COMMIT. A panic in write panics
// in the caller.
func (s *Store) Write(ctx context.Context, write func(*Tx) error) error {
	req := &writeReq{ctx: ctx, fn: write}
	if err := s.submit(req); err != nil {
		return err
	}
	if req.panicked {
		panic(req.panicVal)
	}
	if req.err != nil {
		return req.err
	}
	tx := &req.tx
	tx.wakeChats(&s.chatWatchers)
	if tx.hasTouched || tx.listed {
		s.listWatchers.wake(struct{}{})
	}
	if tx.queuedRun {
		s.queueWatchers.wake(struct{}{})
	}
	if tx.desks {
		s.deskWatchers.wake(struct{}{})
	}
	if len(tx.deleted) > 0 {
		s.notifyDelete(tx.deleted)
	}
	if s.Ended != nil {
		for _, run := range tx.ended {
			s.Ended(run)
		}
	}
	return nil
}

// execRaw runs raw on the writer while no transaction is open.
func (s *Store) execRaw(ctx context.Context, raw func(context.Context) error) error {
	req := &writeReq{ctx: ctx, raw: raw}
	if err := s.submit(req); err != nil {
		return err
	}
	return req.err
}

func (s *Store) submit(req *writeReq) error {
	if err := req.ctx.Err(); err != nil {
		return err
	}
	req.done = make(chan struct{})
	s.writeMu.Lock()
	if s.writeClosed {
		s.writeMu.Unlock()
		return sql.ErrConnDone
	}
	s.writeQueue = append(s.writeQueue, req)
	s.writeQueued.Signal()
	s.writeMu.Unlock()
	<-req.done
	return nil
}

// writeLoop is the store's one writer. It commits what is queued until the
// store closes and nothing is left.
func (s *Store) writeLoop() {
	defer close(s.written)
	for {
		s.writeMu.Lock()
		for len(s.writeQueue) == 0 && !s.writeClosed {
			s.writeQueued.Wait()
		}
		if len(s.writeQueue) == 0 {
			s.writeMu.Unlock()
			return
		}
		first := s.writeQueue[0]
		s.writeQueue = s.writeQueue[1:]
		s.writeMu.Unlock()

		if first.raw == nil {
			s.commit(first)
			continue
		}
		if first.err = first.ctx.Err(); first.err == nil {
			first.err = first.raw(first.ctx)
		}
		close(first.done)
	}
}

// join takes the next queued write when it can join the open transaction.
func (s *Store) join() *writeReq {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if len(s.writeQueue) == 0 || s.writeQueue[0].raw != nil {
		return nil
	}
	next := s.writeQueue[0]
	s.writeQueue = s.writeQueue[1:]
	return next
}

// commit runs first, and the writes queued while it ran, in one transaction.
func (s *Store) commit(first *writeReq) {
	batch := []*writeReq{first}
	_, failed := s.wconn.ExecContext(context.Background(), "BEGIN IMMEDIATE")
	if failed == nil {
		now := timestamp(time.Now())
		failed = s.savepoint(first, now)
		for len(batch) < maxWriteBatch && failed == nil {
			next := s.join()
			if next == nil {
				break
			}
			batch = append(batch, next)
			failed = s.savepoint(next, now)
		}
		if failed == nil {
			_, failed = s.wconn.ExecContext(context.Background(), "COMMIT")
		}
		if failed != nil {
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
		}
	}

	for _, req := range batch {
		switch {
		case req.err != nil || req.panicked:
		case failed != nil:
			req.err = failed
		case int64(req.tx.sequence) > s.seq.Load():
			s.seq.Store(int64(req.tx.sequence))
		}
		close(req.done)
	}
}

// savepoint runs one write in a savepoint of the open transaction, keeping its
// changes when it succeeds and undoing them when it fails or panics. It answers
// an error only when the transaction itself can't go on.
func (s *Store) savepoint(req *writeReq, now string) error {
	if req.err = req.ctx.Err(); req.err != nil {
		return nil
	}
	if _, err := s.wconn.ExecContext(context.Background(), "SAVEPOINT w"); err != nil {
		req.err = err
		return err
	}
	req.tx = Tx{write: s.writeQueries, forgetting: s.Forget}
	func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				req.panicked, req.panicVal = true, recovered
			}
		}()
		req.err = req.fn(&req.tx)
		if req.err == nil && req.tx.hasTouched {
			req.err = req.tx.touchAll(req.ctx, now)
		}
		if req.err == nil {
			req.err = req.ctx.Err()
		}
	}()
	if req.err == nil && !req.panicked {
		if _, req.err = s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w"); req.err == nil {
			return nil
		}
	}
	_, rolledBack := s.wconn.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT w")
	_, released := s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w")
	return errors.Join(rolledBack, released)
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

// WakeList wakes the list's watchers for a change the store doesn't hold,
// such as a run that is waiting to try again.
func (s *Store) WakeList() {
	s.listWatchers.wake(struct{}{})
}

func (s *Store) WakeQueue() {
	s.queueWatchers.wake(struct{}{})
}

func (s *Store) WatchQueue() (<-chan struct{}, func()) {
	return s.queueWatchers.add(struct{}{})
}

func (s *Store) OnDelete(fn func([]id.Chat)) func() {
	s.deleteMu.Lock()
	defer s.deleteMu.Unlock()

	if s.deleteListeners == nil {
		s.deleteListeners = map[uint64]func([]id.Chat){}
	}
	key := s.deleteNext
	s.deleteNext++
	s.deleteListeners[key] = fn

	return func() {
		s.deleteMu.Lock()
		defer s.deleteMu.Unlock()
		delete(s.deleteListeners, key)
	}
}

func (s *Store) notifyDelete(chats []id.Chat) {
	s.deleteMu.Lock()
	listeners := make([]func([]id.Chat), 0, len(s.deleteListeners))
	for _, fn := range s.deleteListeners {
		listeners = append(listeners, fn)
	}
	s.deleteMu.Unlock()

	for _, fn := range listeners {
		fn(slices.Clone(chats))
	}
}

func decodeJSON[T any](raw string) (*T, error) {
	if raw == "" {
		return nil, nil
	}
	var value T
	if err := json.Unmarshal([]byte(raw), &value); err != nil {
		return nil, err
	}
	return &value, nil
}

func ptrs[T any](values []T) []*T {
	out := make([]*T, len(values))
	for i := range values {
		out[i] = &values[i]
	}
	return out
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

func (s *Store) queries() *db.Queries    { return s.read }
func (t *Tx) queries() *db.Queries       { return t.write }
func (s *Snapshot) queries() *db.Queries { return s.read }

func (t *Tx) touch(ctx context.Context, chat id.Chat) error {
	_, err := t.stamp(ctx, chat)
	return err
}

func (t *Tx) stamp(ctx context.Context, chat id.Chat) (int64, error) {
	if !t.hasTouched {
		t.firstTouched = chat
		t.hasTouched = true
	} else if chat != t.firstTouched {
		if t.moreTouched == nil {
			t.moreTouched = map[id.Chat]struct{}{}
		}
		t.moreTouched[chat] = struct{}{}
	}
	return t.bump(ctx)
}

func (t *Tx) bump(ctx context.Context) (int64, error) {
	if t.sequence != 0 {
		return int64(t.sequence), nil
	}
	next, err := t.write.BumpSequence(ctx)
	t.sequence = Sequence(next)
	return next, err
}

func (t *Tx) touchAll(ctx context.Context, now string) error {
	if err := t.write.TouchChat(ctx, db.TouchChatParams{ID: t.firstTouched, Sequence: int64(t.sequence), UpdatedAt: now}); err != nil {
		return err
	}
	for chat := range t.moreTouched {
		if err := t.write.TouchChat(ctx, db.TouchChatParams{ID: chat, Sequence: int64(t.sequence), UpdatedAt: now}); err != nil {
			return err
		}
	}
	return nil
}

func (t *Tx) wakeChats(w *waiters[id.Chat]) {
	if !t.hasTouched {
		return
	}
	w.wake(t.firstTouched)
	for chat := range t.moreTouched {
		w.wake(chat)
	}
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

// writeDBTX runs the writer's statements unaffected by a write's context, which
// would otherwise interrupt a statement of the transaction other writes share.
// A write whose context ends fails before its next statement instead.
type writeDBTX struct {
	conn *sql.Conn
}

func (w writeDBTX) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.conn.ExecContext(context.Background(), query, args...)
}

func (w writeDBTX) PrepareContext(_ context.Context, query string) (*sql.Stmt, error) {
	return w.conn.PrepareContext(context.Background(), query)
}

func (w writeDBTX) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.conn.QueryContext(context.Background(), query, args...)
}

func (w writeDBTX) QueryRowContext(_ context.Context, query string, args ...any) *sql.Row {
	return w.conn.QueryRowContext(context.Background(), query, args...)
}

// vacuumIncrementally rebuilds a database made before auto_vacuum was set, so
// maintenance can return its free pages. It runs once, before anything reads.
// The rebuild goes through a temporary file rather than memory, and a failed
// one, such as on a full disk, leaves the database as it was and is tried
// again on the next start.
func vacuumIncrementally(ctx context.Context, writer *sql.DB) error {
	conn, err := writer.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	var mode int
	if err = conn.QueryRowContext(ctx, "PRAGMA auto_vacuum").Scan(&mode); err != nil || mode == autoVacuumIncremental {
		return err
	}
	_, err = conn.ExecContext(ctx, "PRAGMA temp_store = FILE; PRAGMA auto_vacuum = INCREMENTAL; VACUUM")
	_, restored := conn.ExecContext(ctx, "PRAGMA temp_store = MEMORY")
	if err = errors.Join(err, restored); err != nil {
		return fmt.Errorf("the database couldn't be rebuilt to give back its free space, and it tries again on the next start: %w", err)
	}
	return nil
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
		statements, readErr := fs.ReadFile(migrations, step)
		if readErr != nil {
			return readErr
		}
		if _, execErr := tx.ExecContext(ctx, string(statements)); execErr != nil {
			return fmt.Errorf("%s: %w", step, execErr)
		}
	}

	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d; PRAGMA application_id = %d", len(steps), applicationID)); err != nil {
		return err
	}

	return tx.Commit()
}
