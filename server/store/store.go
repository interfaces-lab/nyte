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
	maxCachedStmts        = 128
	maxWriteBatch         = 64
	sharedPragmas         = "_pragma=busy_timeout(5000)&_pragma=cache_size(-32000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(67108864)"
)

type Store struct {
	lock          *os.File
	writer        *sql.DB
	wconn         *sql.Conn
	writeStmts    *stmtCache
	writeQueries  *db.Queries
	reader        *sql.DB
	readStmts     *stmtCache
	read          *db.Queries
	id            string
	seq           atomic.Int64
	chatWatchers  waiters[id.Chat]
	listWatchers  waiters[struct{}]
	queueWatchers waiters[struct{}]

	writeMu      sync.Mutex
	writeActive  bool
	writeClosed  bool
	writeQueue   []*writeReq
	writeDrained chan struct{}

	deleteMu        sync.Mutex
	deleteNext      uint64
	deleteListeners map[uint64]func([]id.Chat)

	rebuilt error
}

type writeReq struct {
	ctx      context.Context
	fn       func(*Tx) error
	raw      func(context.Context) error
	done     chan writeResult
	canceled bool
	claimed  bool
}

type writeResult struct {
	promote  bool
	err      error
	panicked bool
	panicVal any
}

type batchOutcome struct {
	tx       Tx
	res      writeResult
	executed bool
}

type Tx struct {
	write        *db.Queries
	sequence     Sequence
	firstTouched id.Chat
	hasTouched   bool
	moreTouched  map[id.Chat]struct{}
	deleted      []id.Chat
	queuedRun    bool
	listed       bool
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

	wstmts := newStmtCache(wconn)
	rstmts := newStmtCache(reader)
	s := &Store{
		lock:         held,
		writer:       writer,
		wconn:        wconn,
		writeStmts:   wstmts,
		writeQueries: db.New(writeDBTX{inner: wstmts}),
		reader:       reader,
		readStmts:    rstmts,
		read:         db.New(rstmts),
		rebuilt:      rebuilt,
	}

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
	var drained chan struct{}
	if s.writeActive {
		drained = make(chan struct{})
		s.writeDrained = drained
	}
	s.writeMu.Unlock()

	if drained != nil {
		<-drained
	}

	_, ckptErr := s.wconn.ExecContext(context.Background(), "PRAGMA wal_checkpoint(TRUNCATE)")

	return errors.Join(
		ckptErr,
		s.writeStmts.close(),
		s.wconn.Close(),
		s.writer.Close(),
		s.readStmts.close(),
		s.reader.Close(),
		unlock(s.lock),
	)
}

func (s *Store) Write(ctx context.Context, write func(*Tx) error) error {
	return s.submit(ctx, write, nil)
}

func (s *Store) execRaw(ctx context.Context, raw func(context.Context) error) error {
	return s.submit(ctx, nil, raw)
}

func (s *Store) submit(ctx context.Context, write func(*Tx) error, raw func(context.Context) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	s.writeMu.Lock()
	if s.writeClosed {
		s.writeMu.Unlock()
		return sql.ErrConnDone
	}
	if !s.writeActive {
		s.writeActive = true
		s.writeMu.Unlock()
		if raw != nil {
			defer s.releaseOrPromote()
			return raw(ctx)
		}
		return s.runSingle(ctx, write)
	}

	req := &writeReq{ctx: ctx, fn: write, raw: raw, done: make(chan writeResult, 1)}
	s.writeQueue = append(s.writeQueue, req)
	s.writeMu.Unlock()

	select {
	case res := <-req.done:
		return s.finishWait(req, res)
	case <-ctx.Done():
		s.writeMu.Lock()
		if !req.claimed {
			req.canceled = true
			s.writeMu.Unlock()
			return ctx.Err()
		}
		s.writeMu.Unlock()
		return s.finishWait(req, <-req.done)
	}
}

func (s *Store) finishWait(req *writeReq, res writeResult) error {
	if res.promote {
		return s.runLeader(req)
	}
	if res.panicked {
		panic(res.panicVal)
	}
	return res.err
}

func (s *Store) releaseOrPromote() {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	for len(s.writeQueue) > 0 {
		next := s.writeQueue[0]
		s.writeQueue[0] = nil
		s.writeQueue = s.writeQueue[1:]
		if next.canceled {
			continue
		}
		next.claimed = true
		next.done <- writeResult{promote: true}
		return
	}

	s.writeQueue = nil
	s.writeActive = false
	if s.writeDrained != nil {
		close(s.writeDrained)
		s.writeDrained = nil
	}
}

func (s *Store) runLeader(first *writeReq) error {
	if first.raw != nil {
		defer s.releaseOrPromote()
		if err := first.ctx.Err(); err != nil {
			return err
		}
		return first.raw(first.ctx)
	}

	more := s.claimQueued(maxWriteBatch - 1)
	if len(more) == 0 {
		if err := first.ctx.Err(); err != nil {
			s.releaseOrPromote()
			return err
		}
		return s.runSingle(first.ctx, first.fn)
	}

	batch := make([]*writeReq, 1+len(more))
	batch[0] = first
	copy(batch[1:], more)
	return s.runBatch(batch)
}

func (s *Store) claimQueued(limit int) []*writeReq {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if len(s.writeQueue) == 0 || limit <= 0 {
		return nil
	}

	var batch []*writeReq
	i := 0
	for i < len(s.writeQueue) && len(batch) < limit {
		r := s.writeQueue[i]
		if r.canceled {
			s.writeQueue[i] = nil
			i++
			continue
		}
		if r.raw != nil {
			break
		}
		if batch == nil {
			batch = make([]*writeReq, 0, min(len(s.writeQueue)-i, limit))
		}
		r.claimed = true
		batch = append(batch, r)
		s.writeQueue[i] = nil
		i++
	}

	if i == len(s.writeQueue) {
		s.writeQueue = nil
	} else {
		s.writeQueue = s.writeQueue[i:]
	}
	return batch
}

func (s *Store) runSingle(ctx context.Context, write func(*Tx) error) error {
	if err := ctx.Err(); err != nil {
		s.releaseOrPromote()
		return err
	}
	if _, err := s.wconn.ExecContext(context.Background(), "BEGIN IMMEDIATE"); err != nil {
		s.releaseOrPromote()
		return err
	}

	txOpen := true
	released := false
	var pendingFollowers []*writeReq

	defer func() {
		if txOpen {
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
		}
		for _, req := range pendingFollowers {
			req.done <- writeResult{err: sql.ErrTxDone}
		}
		if !released {
			s.releaseOrPromote()
		}
	}()

	writing := Tx{write: s.writeQueries}
	if err := write(&writing); err != nil {
		return err
	}
	if writing.hasTouched {
		if err := writing.touchAll(ctx, timestamp(time.Now())); err != nil {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	more := s.claimQueued(maxWriteBatch - 1)
	if len(more) == 0 {
		if _, err := s.wconn.ExecContext(context.Background(), "COMMIT"); err != nil {
			return err
		}
		txOpen = false
		s.advanceSeq(writing.sequence)
		s.releaseOrPromote()
		released = true
		s.notify(&writing)
		return nil
	}

	pendingFollowers = more
	now := timestamp(time.Now())
	outcomes := make([]batchOutcome, 1+len(more))
	outcomes[0] = batchOutcome{tx: writing, executed: true}
	var abortErr error
	for i, req := range more {
		if abortErr != nil {
			outcomes[i+1] = batchOutcome{res: writeResult{err: abortErr}}
			continue
		}
		tx, res, fatal := s.execSavepoint(req, now)
		if fatal != nil {
			abortErr = fatal
			outcomes[i+1] = batchOutcome{res: res}
			continue
		}
		outcomes[i+1] = batchOutcome{tx: tx, res: res, executed: res.err == nil && !res.panicked}
	}

	pendingFollowers = nil
	return s.commitBatch(outcomes, more, abortErr == nil, abortErr, &txOpen, &released)
}

func (s *Store) runBatch(batch []*writeReq) error {
	txOpen := false
	released := false
	pendingFollowers := batch[1:]

	defer func() {
		if txOpen {
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
		}
		for _, req := range pendingFollowers {
			req.done <- writeResult{err: sql.ErrTxDone}
		}
		if !released {
			s.releaseOrPromote()
		}
	}()

	if _, err := s.wconn.ExecContext(context.Background(), "BEGIN IMMEDIATE"); err != nil {
		pendingFollowers = nil
		s.releaseOrPromote()
		released = true
		for _, req := range batch[1:] {
			req.done <- writeResult{err: err}
		}
		return err
	}
	txOpen = true

	now := timestamp(time.Now())
	outcomes := make([]batchOutcome, 0, len(batch))
	anyOK := false
	var abortErr error
	execAll := func(reqs []*writeReq) {
		for _, req := range reqs {
			if abortErr != nil {
				outcomes = append(outcomes, batchOutcome{res: writeResult{err: abortErr}})
				continue
			}
			tx, res, fatal := s.execSavepoint(req, now)
			if fatal != nil {
				abortErr = fatal
				outcomes = append(outcomes, batchOutcome{res: res})
				continue
			}
			ok := res.err == nil && !res.panicked
			outcomes = append(outcomes, batchOutcome{tx: tx, res: res, executed: ok})
			anyOK = anyOK || ok
		}
	}

	execAll(batch)
	if abortErr == nil && len(batch) < maxWriteBatch {
		if more := s.claimQueued(maxWriteBatch - len(batch)); len(more) > 0 {
			batch = append(batch, more...)
			pendingFollowers = batch[1:]
			execAll(more)
		}
	}

	pendingFollowers = nil
	return s.commitBatch(outcomes, batch[1:], abortErr == nil && anyOK, abortErr, &txOpen, &released)
}

func (s *Store) commitBatch(outcomes []batchOutcome, followers []*writeReq, shouldCommit bool, abortErr error, txOpen, released *bool) error {
	commitErr := abortErr
	if shouldCommit {
		if _, err := s.wconn.ExecContext(context.Background(), "COMMIT"); err != nil {
			commitErr = err
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
		}
	} else {
		_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
	}
	*txOpen = false

	if commitErr != nil {
		s.releaseOrPromote()
		*released = true
		for i := range outcomes {
			if outcomes[i].executed {
				outcomes[i].res.err = commitErr
			}
		}
		for i, req := range followers {
			req.done <- outcomes[i+1].res
		}
	} else {
		var maxSeq Sequence
		hasDeletes := false
		for i := range outcomes {
			if !outcomes[i].executed {
				continue
			}
			if outcomes[i].tx.sequence > maxSeq {
				maxSeq = outcomes[i].tx.sequence
			}
			hasDeletes = hasDeletes || len(outcomes[i].tx.deleted) > 0
		}
		s.advanceSeq(maxSeq)

		if hasDeletes {
			s.releaseOrPromote()
			*released = true
		}

		listWake, queueWake := false, false
		for i := range outcomes {
			if !outcomes[i].executed {
				continue
			}
			tx := &outcomes[i].tx
			tx.wakeChats(&s.chatWatchers)
			listWake = listWake || tx.hasTouched || tx.listed
			queueWake = queueWake || tx.queuedRun
			if len(tx.deleted) > 0 {
				s.notifyDelete(tx.deleted)
			}
		}
		if listWake {
			s.listWatchers.wake(struct{}{})
		}
		if queueWake {
			s.queueWatchers.wake(struct{}{})
		}

		for i, req := range followers {
			req.done <- outcomes[i+1].res
		}

		if !hasDeletes {
			s.releaseOrPromote()
			*released = true
		}
	}

	if outcomes[0].res.panicked {
		panic(outcomes[0].res.panicVal)
	}
	return outcomes[0].res.err
}

func (s *Store) execSavepoint(req *writeReq, now string) (tx Tx, res writeResult, fatal error) {
	if err := req.ctx.Err(); err != nil {
		return Tx{}, writeResult{err: err}, nil
	}
	if _, err := s.wconn.ExecContext(context.Background(), "SAVEPOINT w"); err != nil {
		return Tx{}, writeResult{err: err}, err
	}

	tx = Tx{write: s.writeQueries}
	completed := false

	defer func() {
		if !completed {
			res = writeResult{panicked: true, panicVal: recover()}
			tx = Tx{}
			fatal = s.rollbackSavepoint()
		}
	}()

	err := req.fn(&tx)
	if err == nil && tx.hasTouched {
		err = tx.touchAll(req.ctx, now)
	}
	if err == nil {
		err = req.ctx.Err()
	}
	completed = true

	if err != nil {
		return Tx{}, writeResult{err: err}, s.rollbackSavepoint()
	}
	if _, relErr := s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w"); relErr != nil {
		return Tx{}, writeResult{err: relErr}, errors.Join(relErr, s.rollbackSavepoint())
	}
	return tx, writeResult{}, nil
}

func (s *Store) rollbackSavepoint() error {
	_, rbErr := s.wconn.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT w")
	_, relErr := s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w")
	return errors.Join(rbErr, relErr)
}

func (s *Store) advanceSeq(seq Sequence) {
	for seen := s.seq.Load(); int64(seq) > seen && !s.seq.CompareAndSwap(seen, int64(seq)); seen = s.seq.Load() {
	}
}

func (s *Store) notify(tx *Tx) {
	tx.wakeChats(&s.chatWatchers)
	if tx.hasTouched || tx.listed {
		s.listWatchers.wake(struct{}{})
	}
	if tx.queuedRun {
		s.queueWatchers.wake(struct{}{})
	}
	if len(tx.deleted) > 0 {
		s.notifyDelete(tx.deleted)
	}
}

func (s *Store) Read(ctx context.Context, read func(*Snapshot) error) error {
	tx, err := s.reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	return read(&Snapshot{read: db.New(&txStmts{tx: tx, cache: s.readStmts})})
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

type writeDBTX struct {
	inner db.DBTX
}

func (w writeDBTX) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.inner.ExecContext(context.Background(), query, args...)
}

func (w writeDBTX) PrepareContext(_ context.Context, query string) (*sql.Stmt, error) {
	return w.inner.PrepareContext(context.Background(), query)
}

func (w writeDBTX) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.inner.QueryContext(context.Background(), query, args...)
}

func (w writeDBTX) QueryRowContext(_ context.Context, query string, args ...any) *sql.Row {
	return w.inner.QueryRowContext(context.Background(), query, args...)
}

type stmtCache struct {
	db     db.DBTX
	mu     sync.RWMutex
	closed bool
	stmts  map[string]*sql.Stmt
}

func newStmtCache(raw db.DBTX) *stmtCache {
	return &stmtCache{db: raw, stmts: make(map[string]*sql.Stmt, 32)}
}

func cacheable(query string) bool {
	return !strings.Contains(query, ",?") && !strings.Contains(query, "/*SLICE:")
}

func (c *stmtCache) get(query string) (*sql.Stmt, error) {
	c.mu.RLock()
	s, ok := c.stmts[query]
	closed := c.closed
	c.mu.RUnlock()
	if ok || closed || !cacheable(query) {
		return s, nil
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil, nil
	}
	if existing, found := c.stmts[query]; found {
		return existing, nil
	}
	if len(c.stmts) >= maxCachedStmts {
		return nil, nil
	}
	prepared, err := c.db.PrepareContext(context.Background(), query)
	if err != nil {
		return nil, err
	}
	c.stmts[query] = prepared
	return prepared, nil
}

func (c *stmtCache) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	s, err := c.get(query)
	if err != nil {
		return nil, err
	}
	if s != nil {
		return s.ExecContext(ctx, args...)
	}
	return c.db.ExecContext(ctx, query, args...)
}

func (c *stmtCache) PrepareContext(ctx context.Context, query string) (*sql.Stmt, error) {
	return c.db.PrepareContext(ctx, query)
}

func (c *stmtCache) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	s, err := c.get(query)
	if err != nil {
		return nil, err
	}
	if s != nil {
		return s.QueryContext(ctx, args...)
	}
	return c.db.QueryContext(ctx, query, args...)
}

func (c *stmtCache) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	if s, err := c.get(query); err == nil && s != nil {
		return s.QueryRowContext(ctx, args...)
	}
	return c.db.QueryRowContext(ctx, query, args...)
}

func (c *stmtCache) close() error {
	c.mu.Lock()
	c.closed = true
	stmts := c.stmts
	c.stmts = nil
	c.mu.Unlock()

	var errs []error
	for _, s := range stmts {
		errs = append(errs, s.Close())
	}
	return errors.Join(errs...)
}

type txStmts struct {
	tx    *sql.Tx
	cache *stmtCache
}

func (t *txStmts) stmt(ctx context.Context, query string) *sql.Stmt {
	if s, err := t.cache.get(query); err == nil && s != nil {
		return t.tx.StmtContext(ctx, s)
	}
	return nil
}

func (t *txStmts) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if s := t.stmt(ctx, query); s != nil {
		return s.ExecContext(ctx, args...)
	}
	return t.tx.ExecContext(ctx, query, args...)
}

func (t *txStmts) PrepareContext(ctx context.Context, query string) (*sql.Stmt, error) {
	return t.tx.PrepareContext(ctx, query)
}

func (t *txStmts) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if s := t.stmt(ctx, query); s != nil {
		return s.QueryContext(ctx, args...)
	}
	return t.tx.QueryContext(ctx, query, args...)
}

func (t *txStmts) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	if s := t.stmt(ctx, query); s != nil {
		return s.QueryRowContext(ctx, args...)
	}
	return t.tx.QueryRowContext(ctx, query, args...)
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
