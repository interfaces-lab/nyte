// Package store keeps the server's state in one SQLite database: chats, their
// entries and runs, the inbox, terminals, desks and settings. One goroutine
// commits every write, and readers read snapshots beside it.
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
	"log/slog"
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

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

//go:embed migrations/*.sql
var migrations embed.FS

const (
	applicationID         = 0x4e595441
	autoVacuumIncremental = 2
	maxWriteBatch         = 64
	sharedPragmas         = "_pragma=busy_timeout(5000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(67108864)"

	// The writer keeps a 32 MB page cache and each reader 2 MB. Every commit
	// empties a reader's cache, so a big one barely speeds up reads, and the
	// allocator SQLite runs on here rounds each 4 KB page it caches up to
	// 8 KB: a pool of readers at 32 MB each held a gigabyte.
	writerCache = "_pragma=cache_size(-32000)"
	readerCache = "_pragma=cache_size(-2000)"

	// readersKept is how many readers stay open between reads: half kept
	// ready with their statements for Read, half idle in database/sql's pool
	// for the reads that go to it. A heavy owner's desktop, phone and engine
	// read on 8 at once at most; a burst past that opens readers it closes.
	readersKept = 8

	// The writer truncates the write-ahead log back to 64 MB after a
	// checkpoint, and checkpoints with F_FULLFSYNC on macOS, so losing power
	// while the log is copied into the database can't damage it.
	writerLog = "_pragma=journal_size_limit(67108864)&_pragma=checkpoint_fullfsync(1)"

	// slowHold is how long a write or a job may hold the writer before the
	// store logs who held it.
	slowHold = 250 * time.Millisecond

	// lockWait is how long Open waits for the lock: InUse holds it shared
	// for a moment while it checks.
	lockWait = 250 * time.Millisecond
)

// Store is the server's database.
type Store struct {
	lock          *os.File
	lockPath      string
	writer        *sql.DB
	wconn         *sql.Conn
	wdb           *stmtConn
	writeQueries  *db.Queries
	reader        *sql.DB
	read          *db.Queries
	readMu        sync.Mutex
	readClosed    bool
	readConns     []*stmtConn
	maxReadConns  int
	id            string
	seq           atomic.Int64
	lastDeleteSeq atomic.Int64
	chatSeqMu     sync.RWMutex
	chatSeq       map[id.Chat]Sequence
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

	// Forget, when set, is told what a write took away for good, inside that
	// write: what it changes commits with the write, and its error fails it.
	// Set it before the first write.
	Forget func(context.Context, *Tx, Gone) error

	// Log, when set, is told of every write and job that held the writer
	// longer than slowHold, with who asked for it. Set it before the first
	// write.
	Log *slog.Logger

	// rebuilt is why rebuilding a database made before the store gave pages
	// back failed, until Checkpoint, which tries again, succeeds. Only the
	// writer's goroutine touches it once Open returns.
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

	// callers is where the write was asked for, named only when it held
	// the writer too long.
	callers [8]uintptr
}

// Tx is a write, in the transaction it commits in.
type Tx struct {
	write        *db.Queries
	now          string
	nowTime      time.Time
	sequence     Sequence
	firstTouched id.Chat
	hasTouched   bool
	firstUpdated bool
	moreTouched  map[id.Chat]bool
	marked       []id.Chat
	deleted      []id.Chat
	queuedRun    bool
	listed       bool
	desks        bool
	forgetting   func(context.Context, *Tx, Gone) error
	afterCommit  []func(prevChat, prevGlobal Sequence)
}

// Snapshot is a read of one consistent state of the database.
type Snapshot struct {
	read *db.Queries
}

// Sequence orders the store's changes: each write that changes a chat takes
// the next one.
type Sequence int64

type waiters[K comparable] struct {
	mu    sync.Mutex
	byKey map[K]map[chan struct{}]struct{}
}

// Reader is what the store's reads read from: a Store, a Snapshot or a Tx.
type Reader interface {
	queries() *db.Queries
}

// Open opens the database at path, creating and migrating it as needed. It
// refuses one another server holds.
func Open(ctx context.Context, path string) (*Store, error) {
	if errBudget != nil {
		return nil, errBudget
	}
	s, err := open(ctx, path)
	return s, damaged(path, err)
}

// damaged names the files to move aside when err says the database at path
// isn't one or is corrupt, which a server can't repair by itself.
func damaged(path string, err error) error {
	if !corrupt(err) {
		return err
	}
	return fmt.Errorf("the database %s is damaged, so the server can't open it: %w. Move %s, %s-wal and %s-shm aside, together, and start the server again: it starts with an empty database, and the files moved aside keep what can still be recovered", path, err, path, path, path)
}

// corrupt reports whether err says a database isn't one or is corrupt.
func corrupt(err error) bool {
	var failed *sqlite.Error
	return errors.As(err, &failed) && (failed.Code()&0xff == sqlite3.SQLITE_CORRUPT || failed.Code()&0xff == sqlite3.SQLITE_NOTADB)
}

func open(ctx context.Context, path string) (*Store, error) {
	held, err := lock(path)
	if err != nil {
		return nil, err
	}

	names, err := migrationNames()
	if err != nil {
		return nil, errors.Join(err, unlock(held))
	}
	if err := refuseNewer(ctx, filepath.Clean(path), names); err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), unlock(held))
	}

	created, err := os.OpenFile(filepath.Clean(path), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, errors.Join(err, unlock(held))
	}
	if err := created.Close(); err != nil {
		return nil, errors.Join(err, unlock(held))
	}

	file := "file:" + (&url.URL{Path: path}).EscapedPath()

	writer, err := sql.Open("sqlite", file+"?_pragma=auto_vacuum(INCREMENTAL)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=foreign_keys(1)&"+writerCache+"&"+writerLog+"&"+sharedPragmas+"&_txlock=immediate")
	if err != nil {
		return nil, errors.Join(err, unlock(held))
	}
	writer.SetMaxOpenConns(1)

	if err := migrate(ctx, writer, names); err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), writer.Close(), unlock(held))
	}
	// A rebuild that fails is tried again on the next start, unless it
	// failed on a damaged database, which no start repairs.
	rebuilt := vacuumIncrementally(ctx, writer)
	if corrupt(rebuilt) {
		return nil, errors.Join(rebuilt, writer.Close(), unlock(held))
	}

	reader, err := sql.Open("sqlite", file+"?_pragma=query_only(1)&"+readerCache+"&"+sharedPragmas)
	if err != nil {
		return nil, errors.Join(err, writer.Close(), unlock(held))
	}
	reader.SetMaxIdleConns(readersKept / 2)

	wconn, err := writer.Conn(ctx)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), reader.Close(), writer.Close(), unlock(held))
	}

	wdb := newStmtConn(wconn)
	s := &Store{
		lock:         held,
		lockPath:     filepath.Clean(path) + ".lock",
		writer:       writer,
		wconn:        wconn,
		wdb:          wdb,
		writeQueries: db.New(writeDBTX{wdb}),
		reader:       reader,
		read:         db.New(reader),
		maxReadConns: readersKept - readersKept/2,
		chatSeq:      map[id.Chat]Sequence{},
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

	chatSeqs, chatSeqErr := s.writeQueries.ChatSequences(ctx)
	if chatSeqErr != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, chatSeqErr), s.Close())
	}
	for _, row := range chatSeqs {
		s.chatSeq[row.ID] = Sequence(row.Sequence)
	}

	return s, nil
}

// ID names the server the database belongs to.
func (s *Store) ID() string { return s.id }

// Seq is the latest sequence a write committed.
func (s *Store) Seq() Sequence { return Sequence(s.seq.Load()) }

// LastDeleteSeq is the sequence of the latest write that deleted a chat.
func (s *Store) LastDeleteSeq() Sequence { return Sequence(s.lastDeleteSeq.Load()) }

// ChatSequence returns the chat's latest committed sequence in memory, or
// false when the chat doesn't exist.
func (s *Store) ChatSequence(chat id.Chat) (Sequence, bool) {
	s.chatSeqMu.RLock()
	seq, ok := s.chatSeq[chat]
	s.chatSeqMu.RUnlock()
	return seq, ok
}

// InUse reports whether a server holds the database at path. It takes the
// lock shared for a moment, and never creates or writes the lock file.
func InUse(path string) bool {
	file, err := os.Open(filepath.Clean(path) + ".lock")
	if err != nil {
		return false
	}
	defer file.Close()
	return errors.Is(unix.Flock(int(file.Fd()), unix.LOCK_SH|unix.LOCK_NB), unix.EWOULDBLOCK)
}

func unlock(file *os.File) error {
	return errors.Join(unix.Flock(int(file.Fd()), unix.LOCK_UN), file.Close())
}

// lock takes the lock file beside the database at path, waiting lockWait
// for a check by InUse to end, and writes the pid and the host into it.
func lock(path string) (*os.File, error) {
	name := filepath.Clean(path) + ".lock"
	deadline := time.Now().Add(lockWait)
	for {
		file, err := os.OpenFile(filepath.Clean(name), os.O_CREATE|os.O_RDWR, 0o600)
		if err != nil {
			return nil, err
		}

		err = unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if errors.Is(err, unix.EWOULDBLOCK) && time.Now().Before(deadline) {
			_ = file.Close()
			time.Sleep(5 * time.Millisecond)
			continue
		}
		if err != nil {
			holder, _ := io.ReadAll(io.LimitReader(file, 256))
			return nil, errors.Join(fmt.Errorf("another nyte server (%s) is using %s: %w", cmp.Or(strings.Join(strings.Fields(string(holder)), " on "), "unknown"), path, err), file.Close())
		}

		// A server that found the file removed may have put its own in its
		// place between the open and the lock.
		if at, err := sameFile(file, name); err != nil || !at {
			if err := errors.Join(err, unlock(file)); err != nil {
				return nil, err
			}
			continue
		}

		if err := claim(file); err != nil {
			return nil, errors.Join(err, unlock(file))
		}
		return file, nil
	}
}

// claim writes the pid and the host into a lock file just taken. They only
// name the holder, so a full disk mustn't keep the server from starting.
func claim(file *os.File) error {
	host, _ := os.Hostname()
	truncated := file.Truncate(0)
	_, wrote := file.WriteAt(fmt.Appendf(nil, "%d\n%s\n", os.Getpid(), host), 0)
	if err := errors.Join(truncated, wrote); err != nil && !errors.Is(err, unix.ENOSPC) && !errors.Is(err, unix.EDQUOT) {
		return err
	}
	return nil
}

// sameFile reports whether name is file, and not removed or replaced.
func sameFile(file *os.File, name string) (bool, error) {
	var held, at unix.Stat_t
	if err := unix.Fstat(int(file.Fd()), &held); err != nil {
		return false, err
	}
	if err := unix.Stat(name, &at); errors.Is(err, unix.ENOENT) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	return held.Dev == at.Dev && held.Ino == at.Ino, nil
}

// keepLock checks, before each write, that the lock file beside the
// database is still the one the store holds. One removed while the server
// runs is put back. One another server made in its place means that server
// may have opened the database too, and the write is refused: two servers
// writing one database undo each other's work.
func (s *Store) keepLock() error {
	if at, err := sameFile(s.lock, s.lockPath); err != nil || at {
		return err
	}

	// A new lock file, taken before it is linked where the old one was, so
	// a server that opens it meanwhile finds it held.
	file, err := os.CreateTemp(filepath.Dir(s.lockPath), filepath.Base(s.lockPath)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if err := errors.Join(unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB), claim(file)); err != nil {
		return errors.Join(err, unlock(file))
	}
	if err := os.Link(file.Name(), s.lockPath); err != nil {
		closed := unlock(file)
		if errors.Is(err, os.ErrExist) {
			return errors.Join(fmt.Errorf("another nyte server may be using %s: its lock file %s was replaced while this server held it, so this server stops writing. Stop every nyte server and start one", strings.TrimSuffix(s.lockPath, ".lock"), s.lockPath), closed)
		}
		return errors.Join(err, closed)
	}
	// The old file is gone from the folder, so letting it go can't fail a
	// write.
	_ = unlock(s.lock)
	s.lock = file
	return nil
}

// Close waits for the writes queued, then closes the database.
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

	s.readMu.Lock()
	s.readClosed = true
	pooled := s.readConns
	s.readConns = nil
	s.readMu.Unlock()
	var err error
	for _, rc := range pooled {
		err = errors.Join(err, rc.close())
	}
	readerErr := s.reader.Close()

	_, ckptErr := s.wconn.ExecContext(context.Background(), "PRAGMA wal_checkpoint(TRUNCATE)")

	return errors.Join(
		err,
		readerErr,
		ckptErr,
		s.wdb.close(),
		s.writer.Close(),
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
	runtime.Callers(3, req.callers[:])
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

		if first.err = s.keepLock(); first.err != nil {
			close(first.done)
			continue
		}
		if first.raw == nil {
			s.commit(first)
			continue
		}
		began := time.Now()
		if first.err = first.ctx.Err(); first.err == nil {
			first.err = first.raw(first.ctx)
		}
		s.held(began, first)
		close(first.done)
	}
}

// held logs the writes that held the writer since began, when that was
// longer than slowHold, each named by the first three functions outside the
// store that asked for it, innermost first.
func (s *Store) held(began time.Time, reqs ...*writeReq) {
	took := time.Since(began)
	if took < slowHold || s.Log == nil {
		return
	}
	by := make([]string, 0, len(reqs))
	for _, req := range reqs[:min(len(reqs), 4)] {
		frames := runtime.CallersFrames(req.callers[:])
		var named []string
		for frame, more := frames.Next(); len(named) < 3; frame, more = frames.Next() {
			name := frame.Function[strings.LastIndex(frame.Function, "/")+1:]
			if name, _, _ = strings.Cut(name, "["); name != "" && !strings.HasPrefix(name, "store.") {
				named = append(named, name)
			}
			if !more {
				break
			}
		}
		by = append(by, strings.Join(named, " < "))
	}
	s.Log.Warn("a write held the database's writer, so every other write waited", "for", took.Round(time.Millisecond), "writes", len(reqs), "by", strings.Join(by, "; "))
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
	if first.err = first.ctx.Err(); first.err != nil {
		close(first.done)
		return
	}
	batch := []*writeReq{first}
	began := time.Now()
	_, failed := s.wconn.ExecContext(context.Background(), "BEGIN IMMEDIATE")
	if failed == nil {
		nowTime := time.Now().UTC().Round(0)
		now := timestamp(nowTime)
		s.execReq(first, nowTime, now)
		if first.err != nil || first.panicked {
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
			s.held(began, first)
			close(first.done)
			return
		}
		for len(batch) < maxWriteBatch && failed == nil {
			next := s.join()
			if next == nil {
				break
			}
			batch = append(batch, next)
			failed = s.savepoint(next, nowTime, now)
		}
		if failed == nil {
			_, failed = s.wconn.ExecContext(context.Background(), "COMMIT")
		}
		if failed != nil {
			_, _ = s.wconn.ExecContext(context.Background(), "ROLLBACK")
		}
	}

	curGlobal := Sequence(s.seq.Load())
	for _, req := range batch {
		if failed != nil || req.err != nil || req.panicked {
			continue
		}
		tx := &req.tx
		if len(tx.deleted) > 0 && int64(tx.sequence) > s.lastDeleteSeq.Load() {
			s.lastDeleteSeq.Store(int64(tx.sequence))
		}
		// Each write's callbacks see the sequences the writes before it in
		// the batch left, and its own become visible once they have run.
		if len(tx.afterCommit) > 0 {
			var prevChat Sequence
			if tx.hasTouched {
				prevChat, _ = s.ChatSequence(tx.firstTouched)
			}
			for _, fn := range tx.afterCommit {
				fn(prevChat, curGlobal)
			}
		}
		curGlobal = max(curGlobal, tx.sequence)
		if !tx.hasTouched && len(tx.marked) == 0 && len(tx.deleted) == 0 {
			continue
		}
		s.chatSeqMu.Lock()
		if tx.hasTouched {
			s.chatSeq[tx.firstTouched] = max(s.chatSeq[tx.firstTouched], tx.sequence)
			for chat := range tx.moreTouched {
				s.chatSeq[chat] = max(s.chatSeq[chat], tx.sequence)
			}
		}
		for _, chat := range tx.marked {
			if prev, ok := s.chatSeq[chat]; ok {
				s.chatSeq[chat] = max(prev, tx.sequence)
			}
		}
		for _, chat := range tx.deleted {
			delete(s.chatSeq, chat)
		}
		s.chatSeqMu.Unlock()
	}
	if failed == nil && int64(curGlobal) > s.seq.Load() {
		s.seq.Store(int64(curGlobal))
	}

	s.held(began, batch...)
	for _, req := range batch {
		if req.err == nil && !req.panicked && failed != nil {
			req.err = failed
		}
		close(req.done)
	}
}

func (s *Store) execReq(req *writeReq, nowTime time.Time, now string) {
	req.tx = Tx{write: s.writeQueries, now: now, nowTime: nowTime, forgetting: s.Forget}
	defer func() {
		if recovered := recover(); recovered != nil {
			req.panicked, req.panicVal = true, recovered
		}
	}()
	req.err = req.fn(&req.tx)
	if req.err == nil && req.tx.hasTouched {
		req.err = req.tx.touchAll(req.ctx)
	}
	if req.err == nil {
		req.err = req.ctx.Err()
	}
}

// savepoint runs one write in a savepoint of the open transaction, keeping its
// changes when it succeeds and undoing them when it fails or panics. It answers
// an error only when the transaction itself can't go on.
func (s *Store) savepoint(req *writeReq, nowTime time.Time, now string) error {
	if req.err = req.ctx.Err(); req.err != nil {
		return nil
	}
	if _, err := s.wconn.ExecContext(context.Background(), "SAVEPOINT w"); err != nil {
		req.err = err
		return err
	}
	s.execReq(req, nowTime, now)
	if req.err == nil && !req.panicked {
		if _, req.err = s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w"); req.err == nil {
			return nil
		}
	}
	_, rolledBack := s.wconn.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT w")
	_, released := s.wconn.ExecContext(context.Background(), "RELEASE SAVEPOINT w")
	return errors.Join(rolledBack, released)
}

// Read calls read with a snapshot of the database.
func (s *Store) Read(ctx context.Context, read func(*Snapshot) error) error {
	rc, err := s.getReadConn(ctx)
	if err != nil {
		return err
	}
	if _, err := rc.ExecContext(ctx, "BEGIN"); err != nil {
		_ = rc.close()
		return err
	}
	defer func() {
		if _, err := rc.ExecContext(context.Background(), "ROLLBACK"); err != nil {
			_ = rc.close()
			return
		}
		s.putReadConn(rc)
	}()

	return read(&Snapshot{read: db.New(rc)})
}

func (s *Store) getReadConn(ctx context.Context) (*stmtConn, error) {
	s.readMu.Lock()
	if n := len(s.readConns); n > 0 {
		rc := s.readConns[n-1]
		s.readConns[n-1] = nil
		s.readConns = s.readConns[:n-1]
		s.readMu.Unlock()
		return rc, nil
	}
	s.readMu.Unlock()

	conn, err := s.reader.Conn(ctx)
	if err != nil {
		return nil, err
	}
	return newStmtConn(conn), nil
}

func (s *Store) putReadConn(rc *stmtConn) {
	s.readMu.Lock()
	if s.readClosed || len(s.readConns) >= s.maxReadConns {
		s.readMu.Unlock()
		_ = rc.close()
		return
	}
	s.readConns = append(s.readConns, rc)
	s.readMu.Unlock()
}

// WatchChat returns a channel that a change to chat wakes, and the func that
// stops it.
func (s *Store) WatchChat(chat id.Chat) (<-chan struct{}, func()) {
	return s.chatWatchers.add(chat)
}

// WatchList returns a channel that a change to the list of chats wakes, and
// the func that stops it.
func (s *Store) WatchList() (<-chan struct{}, func()) {
	return s.listWatchers.add(struct{}{})
}

// Wake wakes chat's watchers for a change the store doesn't hold.
func (s *Store) Wake(chat id.Chat) {
	s.chatWatchers.wake(chat)
}

// WakeList wakes the list's watchers for a change the store doesn't hold,
// such as a run that is waiting to try again.
func (s *Store) WakeList() {
	s.listWatchers.wake(struct{}{})
}

// WakeQueue wakes the queue's watchers.
func (s *Store) WakeQueue() {
	s.queueWatchers.wake(struct{}{})
}

// WatchQueue returns a channel that a queued run wakes, and the func that
// stops it.
func (s *Store) WatchQueue() (<-chan struct{}, func()) {
	return s.queueWatchers.add(struct{}{})
}

// OnDelete calls fn with the chats each write deletes, once it commits, until
// the func it returns is called.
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

// Sequence is the sequence t's changes take, 0 until it changes a chat.
func (t *Tx) Sequence() Sequence { return t.sequence }

// NowTime is the time t's changes take.
func (t *Tx) NowTime() time.Time { return t.nowTime }

// AfterCommit runs fn on the writer goroutine once the transaction has
// committed and before the store publishes the new sequences. Callbacks must
// not call back into the store.
func (t *Tx) AfterCommit(fn func(prevChat, prevGlobal Sequence)) {
	t.afterCommit = append(t.afterCommit, fn)
}

// Position is the latest sequence, t's own when it has one.
func (t *Tx) Position(ctx context.Context) (Sequence, error) {
	if t.sequence != 0 {
		return t.sequence, nil
	}
	latest, err := t.write.LatestSequence(ctx)
	return Sequence(latest), err
}

// Position is the latest sequence s holds.
func (s *Snapshot) Position(ctx context.Context) (Sequence, error) {
	latest, err := s.read.LatestSequence(ctx)
	return Sequence(latest), err
}

// MarshalText writes s in decimal.
func (s Sequence) MarshalText() ([]byte, error) {
	return strconv.AppendInt(nil, int64(s), 10), nil
}

// UnmarshalText reads s in decimal.
func (s *Sequence) UnmarshalText(text []byte) error {
	value, err := strconv.ParseUint(string(text), 10, 63)
	if err != nil {
		return fmt.Errorf("%q isn't a cursor; it should be the decimal digits a frame or result carried", text)
	}
	*s = Sequence(value)
	return nil
}

// JSONSchema returns the schema of a Sequence: a string of digits.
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
			t.moreTouched = map[id.Chat]bool{}
		}
		if _, ok := t.moreTouched[chat]; !ok {
			t.moreTouched[chat] = false
		}
	}
	return t.bump(ctx)
}

// stampUpdated marks chat as touched whose sequence and updated_at are being
// written directly by the caller (e.g., MoveHead), so touchAll skips a second
// UPDATE on the same chat row.
func (t *Tx) stampUpdated(ctx context.Context, chat id.Chat) (int64, error) {
	seq, err := t.stamp(ctx, chat)
	if err != nil {
		return 0, err
	}
	if chat == t.firstTouched {
		t.firstUpdated = true
	} else {
		t.moreTouched[chat] = true
	}
	return seq, nil
}

func (t *Tx) bump(ctx context.Context) (int64, error) {
	if t.sequence != 0 {
		return int64(t.sequence), nil
	}
	next, err := t.write.BumpSequence(ctx)
	t.sequence = Sequence(next)
	return next, err
}

func (t *Tx) touchAll(ctx context.Context) error {
	if !t.firstUpdated {
		if err := t.write.TouchChat(ctx, db.TouchChatParams{ID: t.firstTouched, Sequence: int64(t.sequence), UpdatedAt: t.now}); err != nil {
			return err
		}
	}
	for chat, updated := range t.moreTouched {
		if updated {
			continue
		}
		if err := t.write.TouchChat(ctx, db.TouchChatParams{ID: chat, Sequence: int64(t.sequence), UpdatedAt: t.now}); err != nil {
			return err
		}
	}
	return nil
}

func (t *Tx) wakeChats(w *waiters[id.Chat]) {
	if t.hasTouched {
		w.wake(t.firstTouched)
		for chat := range t.moreTouched {
			w.wake(chat)
		}
	}
	for i, chat := range t.marked {
		if t.hasTouched {
			if chat == t.firstTouched {
				continue
			}
			if _, touched := t.moreTouched[chat]; touched {
				continue
			}
		}
		if slices.Contains(t.marked[:i], chat) {
			continue
		}
		w.wake(chat)
	}
	for _, chat := range t.deleted {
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

const maxCachedStmts = 128

// stmtConn runs statements on one connection, preparing each query once,
// up to maxCachedStmts of them. A query with a slice's IN list changes with
// its length, so it runs unprepared.
type stmtConn struct {
	conn  *sql.Conn
	stmts map[string]*sql.Stmt
}

func newStmtConn(conn *sql.Conn) *stmtConn {
	return &stmtConn{conn: conn, stmts: map[string]*sql.Stmt{}}
}

func (c *stmtConn) stmt(ctx context.Context, query string) (*sql.Stmt, error) {
	if s, ok := c.stmts[query]; ok {
		return s, nil
	}
	if len(c.stmts) >= maxCachedStmts || strings.Contains(query, " IN (?") {
		return nil, nil
	}
	s, err := c.conn.PrepareContext(ctx, query)
	if err != nil {
		return nil, err
	}
	c.stmts[query] = s
	return s, nil
}

func (c *stmtConn) close() error {
	var err error
	for _, s := range c.stmts {
		err = errors.Join(err, s.Close())
	}
	c.stmts = nil
	return errors.Join(err, c.conn.Close())
}

func (c *stmtConn) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if s, err := c.stmt(ctx, query); err != nil {
		return nil, err
	} else if s != nil {
		return s.ExecContext(ctx, args...)
	}
	return c.conn.ExecContext(ctx, query, args...)
}

func (c *stmtConn) PrepareContext(ctx context.Context, query string) (*sql.Stmt, error) {
	return c.conn.PrepareContext(ctx, query)
}

func (c *stmtConn) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if s, err := c.stmt(ctx, query); err != nil {
		return nil, err
	} else if s != nil {
		return s.QueryContext(ctx, args...)
	}
	return c.conn.QueryContext(ctx, query, args...)
}

func (c *stmtConn) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	if s, err := c.stmt(ctx, query); err == nil && s != nil {
		return s.QueryRowContext(ctx, args...)
	}
	return c.conn.QueryRowContext(ctx, query, args...)
}

// writeDBTX runs the writer's statements unaffected by a write's context, which
// would otherwise interrupt a statement of the transaction other writes share.
// A write whose context ends fails before its next statement instead.
type writeDBTX struct {
	*stmtConn
}

func (w writeDBTX) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.stmtConn.ExecContext(context.Background(), query, args...)
}

func (w writeDBTX) PrepareContext(_ context.Context, query string) (*sql.Stmt, error) {
	return w.stmtConn.PrepareContext(context.Background(), query)
}

func (w writeDBTX) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return w.stmtConn.QueryContext(context.Background(), query, args...)
}

func (w writeDBTX) QueryRowContext(_ context.Context, query string, args ...any) *sql.Row {
	return w.stmtConn.QueryRowContext(context.Background(), query, args...)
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
	return rebuild(ctx, conn)
}

// rebuild rebuilds a database made before the store gave pages back, so it
// can. It needs no reader on the database, so it can fail on a busy one;
// Checkpoint tries it again.
func rebuild(ctx context.Context, conn *sql.Conn) error {
	var mode int
	if err := conn.QueryRowContext(ctx, "PRAGMA auto_vacuum").Scan(&mode); err != nil || mode == autoVacuumIncremental {
		return err
	}
	_, err := conn.ExecContext(ctx, "PRAGMA temp_store = FILE; PRAGMA auto_vacuum = INCREMENTAL; VACUUM")
	_, restored := conn.ExecContext(ctx, "PRAGMA temp_store = MEMORY")
	if err = errors.Join(err, restored); err != nil {
		return fmt.Errorf("the database couldn't be rebuilt to give back its free space, and maintenance tries again: %w", err)
	}
	return nil
}
