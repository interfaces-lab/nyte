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

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

//go:embed migrations/*.sql
var migrations embed.FS

const (
	applicationID         = 0x4e595441
	autoVacuumIncremental = 2
	maxWriteBatch         = 64
	sharedPragmas         = "_pragma=busy_timeout(5000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(67108864)"

	// Every commit empties a reader's cache, so a big one barely speeds up reads, and the
	// allocator SQLite runs on here rounds each 4 KB page it caches up to
	// 8 KB: a pool of readers at 32 MB each held a gigabyte.
	writerCache = "_pragma=cache_size(-32000)"
	readerCache = "_pragma=cache_size(-2000)"

	readersKept = 8

	writerLog = "_pragma=journal_size_limit(67108864)&_pragma=checkpoint_fullfsync(1)"

	slowHold = 250 * time.Millisecond

	lockWait = 250 * time.Millisecond
)

type Store struct {
	lock         *os.File
	lockPath     string
	writer       *sql.DB
	wconn        *sql.Conn
	wdb          *stmtConn
	writeQueries *db.Queries
	reader       *sql.DB
	readStmts    *statements
	read         *db.Queries
	readMu       sync.Mutex
	readClosed   bool
	readConns    []*stmtConn
	maxReadConns int
	id           string
	seq          atomic.Int64

	chatSeqMu sync.RWMutex
	chatSeq   map[id.Chat]Sequence

	outlines *outlines
	folders  folderCounts
	costs    *costs

	chatWatchers  waiters[id.Chat]
	queueWatchers waiters[struct{}]
	deskWatchers  waiters[struct{}]
	followers     followers

	writeMu     sync.Mutex
	writeQueued *sync.Cond
	writeClosed bool
	writeQueue  []*writeReq
	written     chan struct{}

	deleteMu        sync.Mutex
	deleteNext      uint64
	deleteListeners map[uint64]func([]id.Chat)

	Forget func(context.Context, *Tx, Gone) error

	Log *slog.Logger

	rebuilt error
}

type writeReq struct {
	ctx  context.Context
	fn   func(*Tx) error
	name string
	raw  func(context.Context) error

	tx       Tx
	err      error
	panicked bool
	panicVal any
	done     chan struct{}

	callers [8]uintptr
}

type Tx struct {
	write    *db.Queries
	costs    *costs
	outlines outlineReader
	at       time.Time
	now      string
	latest   Sequence
	sequence Sequence
	// touched are the chats the write changed, marked those only read, which
	// moves no chat up the list, and deleted those it removed.
	touched     []touched
	marked      []id.Chat
	deleted     []id.Chat
	queuedRun   bool
	desks       bool
	recount     bool
	forgetting  func(context.Context, *Tx, Gone) error
	afterCommit []func()
}

type touched struct {
	chat id.Chat
	// stamped says the chat's row already carries the write's sequence.
	stamped bool
	// grew says an entry was added, and more that something beside its entries,
	// its head and what its run used changed.
	grew, more bool
}

type Snapshot struct {
	read     *db.Queries
	costs    *costs
	outlines outlineReader
}

type Sequence int64

type waiters[K comparable] struct {
	mu    sync.Mutex
	byKey map[K]*waiting
}

type waiting struct {
	wakes map[chan struct{}]struct{}
	woken int
}

type Reader interface {
	queries() *db.Queries
	// outlined says whether the reader sees writes not committed yet.
	outlined() (from outlineReader, uncommitted bool)
	// readBodies counts the bytes of entries' bodies the reader read.
	readBodies(bytes int)
}

func Open(ctx context.Context, path string) (*Store, error) {
	if errBudget != nil {
		return nil, errBudget
	}
	s, err := open(ctx, path)
	if corrupt(err) {
		return nil, fmt.Errorf("the database %s is damaged, so the server can't open it: %w. Move %s, %s-wal and %s-shm aside, together, and start the server again: it starts with an empty database, and the files moved aside keep what can still be recovered", path, err, path, path, path)
	}
	return s, err
}

func corrupt(err error) bool {
	var failed *sqlite.Error
	return errors.As(err, &failed) && (failed.Code()&0xff == sqlite3.SQLITE_CORRUPT || failed.Code()&0xff == sqlite3.SQLITE_NOTADB)
}

func open(ctx context.Context, path string) (*Store, error) {
	held, err := lock(path)
	if err != nil {
		return nil, err
	}

	names := migrationNames()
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
	wconn, err := writer.Conn(ctx)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), writer.Close(), unlock(held))
	}

	if err := migrate(ctx, wconn, names); err != nil {
		return nil, errors.Join(fmt.Errorf("open store %s: %w", path, err), wconn.Close(), writer.Close(), unlock(held))
	}
	rebuilt := rebuild(ctx, wconn)
	if corrupt(rebuilt) {
		return nil, errors.Join(rebuilt, wconn.Close(), writer.Close(), unlock(held))
	}

	reader, err := sql.Open("sqlite", file+"?_pragma=query_only(1)&"+readerCache+"&"+sharedPragmas)
	if err != nil {
		return nil, errors.Join(err, wconn.Close(), writer.Close(), unlock(held))
	}
	reader.SetMaxIdleConns(readersKept / 2)

	spent := &costs{}
	wdb, readStmts := newStmtConn(wconn, spent), prepares(reader, spent)
	s := &Store{
		lock:         held,
		lockPath:     filepath.Clean(path) + ".lock",
		writer:       writer,
		wconn:        wconn,
		wdb:          wdb,
		writeQueries: db.New(writeDBTX{wdb}),
		reader:       reader,
		readStmts:    readStmts,
		read:         db.New(readStmts),
		maxReadConns: readersKept - readersKept/2,
		chatSeq:      map[id.Chat]Sequence{},
		outlines:     newOutlines(),
		costs:        spent,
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

func (s *Store) ID() string { return s.id }

func (s *Store) ChatSequence(chat id.Chat) (Sequence, bool) {
	s.chatSeqMu.RLock()
	seq, ok := s.chatSeq[chat]
	s.chatSeqMu.RUnlock()
	return seq, ok
}

func InUse(path string) bool {
	file, err := os.Open(filepath.Clean(path) + ".lock")
	if err != nil {
		return false
	}
	defer file.Close()
	return errors.Is(unix.Flock(int(file.Fd()), unix.LOCK_SH|unix.LOCK_NB), unix.EWOULDBLOCK)
}

// Holder reads which process has the database, from the lock it holds on it.
// lock is nil when no process holds one: what the file names then is of a
// process that is gone, and its ID may be another's by now. pid is 0 when the
// lock names no process. The holder writes the name after it takes the lock, so
// the process named has yet to be found with the lock open.
func Holder(path string) (pid int, lock fs.FileInfo, err error) {
	file, err := os.Open(filepath.Clean(path) + ".lock")
	if errors.Is(err, fs.ErrNotExist) {
		return 0, nil, nil
	}
	if err != nil {
		return 0, nil, err
	}
	defer file.Close()
	if err := unix.Flock(int(file.Fd()), unix.LOCK_SH|unix.LOCK_NB); !errors.Is(err, unix.EWOULDBLOCK) {
		return 0, nil, err
	}
	if lock, err = file.Stat(); err != nil {
		return 0, nil, err
	}
	named, err := io.ReadAll(io.LimitReader(file, 256))
	if err != nil {
		return 0, nil, err
	}
	first, _, _ := strings.Cut(string(named), "\n")
	if pid, err = strconv.Atoi(first); err != nil || pid <= 1 {
		return 0, lock, nil
	}
	return pid, lock, nil
}

func unlock(file *os.File) error {
	return errors.Join(unix.Flock(int(file.Fd()), unix.LOCK_UN), file.Close())
}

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

func claim(file *os.File) error {
	host, _ := os.Hostname()
	truncated := file.Truncate(0)
	_, wrote := file.WriteAt(fmt.Appendf(nil, "%d\n%s\n", os.Getpid(), host), 0)
	if err := errors.Join(truncated, wrote); err != nil && !errors.Is(err, unix.ENOSPC) && !errors.Is(err, unix.EDQUOT) {
		return err
	}
	return nil
}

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

func (s *Store) keepLock() error {
	if at, err := sameFile(s.lock, s.lockPath); err != nil || at {
		return err
	}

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
	_ = unlock(s.lock)
	s.lock = file
	return nil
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

	s.readMu.Lock()
	s.readClosed = true
	pooled := s.readConns
	s.readConns = nil
	s.readMu.Unlock()
	var err error
	for _, rc := range pooled {
		err = errors.Join(err, rc.close())
	}
	readerErr := errors.Join(s.readStmts.close(), s.reader.Close())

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
	for _, chat := range tx.changed() {
		s.chatWatchers.wake(chat)
	}
	s.wakeList(tx)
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

func (s *Store) execRaw(ctx context.Context, name string, raw func(context.Context) error) error {
	req := &writeReq{ctx: ctx, name: name, raw: raw}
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

func (s *Store) held(began time.Time, reqs ...*writeReq) {
	took := time.Since(began)
	s.costs.hold(took)
	if took < slowHold || s.Log == nil {
		return
	}
	by := make([]string, 0, len(reqs))
	for _, req := range reqs[:min(len(reqs), 4)] {
		frames := runtime.CallersFrames(req.callers[:])
		var named []string
		if req.name != "" {
			named = append(named, req.name)
		}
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

func (s *Store) commit(first *writeReq) {
	if first.err = first.ctx.Err(); first.err != nil {
		close(first.done)
		return
	}
	defer s.outlines.settle()
	batch := []*writeReq{first}
	began := time.Now()
	_, failed := s.wdb.ExecContext(context.Background(), "BEGIN IMMEDIATE")
	if failed == nil {
		now := time.Now().UTC().Round(0)
		latest := Sequence(s.seq.Load())
		s.execReq(first, now, latest)
		if first.err != nil || first.panicked {
			_, _ = s.wdb.ExecContext(context.Background(), "ROLLBACK")
			s.held(began, first)
			close(first.done)
			return
		}
		for len(batch) < maxWriteBatch && failed == nil {
			if last := batch[len(batch)-1]; last.err == nil && !last.panicked {
				latest = last.tx.Position()
			}
			next := s.join()
			if next == nil {
				break
			}
			batch = append(batch, next)
			failed = s.savepoint(next, now, latest)
		}
		if failed == nil {
			_, failed = s.wdb.ExecContext(context.Background(), "COMMIT")
			s.costs.commits.Add(1)
		}
		if failed != nil {
			_, _ = s.wdb.ExecContext(context.Background(), "ROLLBACK")
		}
	}

	for _, req := range batch {
		if failed != nil || req.err != nil || req.panicked {
			continue
		}
		tx := &req.tx
		for _, saved := range tx.afterCommit {
			saved()
		}
		s.seq.Store(int64(tx.Position()))
		s.chatSeqMu.Lock()
		for _, chat := range tx.changed() {
			s.chatSeq[chat] = tx.sequence
		}
		for _, chat := range tx.deleted {
			delete(s.chatSeq, chat)
		}
		s.chatSeqMu.Unlock()
		s.outlines.forget(tx.deleted)
		if tx.recount {
			s.folders.forget()
		}
	}

	s.held(began, batch...)
	for _, req := range batch {
		if req.err == nil && !req.panicked && failed != nil {
			req.err = failed
		}
		close(req.done)
	}
}

func (s *Store) execReq(req *writeReq, now time.Time, latest Sequence) {
	req.tx = Tx{write: s.writeQueries, costs: s.costs, outlines: s.outlines.reader(), at: now, now: timestamp(now), latest: latest, forgetting: s.Forget}
	defer func() {
		if recovered := recover(); recovered != nil {
			req.panicked, req.panicVal = true, recovered
		}
	}()
	req.err = req.fn(&req.tx)
	if req.err == nil {
		req.err = req.tx.stamp(req.ctx)
	}
	if req.err == nil {
		req.err = req.ctx.Err()
	}
}

func (s *Store) savepoint(req *writeReq, now time.Time, latest Sequence) error {
	if req.err = req.ctx.Err(); req.err != nil {
		return nil
	}
	if _, err := s.wdb.ExecContext(context.Background(), "SAVEPOINT w"); err != nil {
		req.err = err
		return err
	}
	s.execReq(req, now, latest)
	if req.err == nil && !req.panicked {
		if _, req.err = s.wdb.ExecContext(context.Background(), "RELEASE SAVEPOINT w"); req.err == nil {
			return nil
		}
	}
	_, rolledBack := s.wdb.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT w")
	_, released := s.wdb.ExecContext(context.Background(), "RELEASE SAVEPOINT w")
	return errors.Join(rolledBack, released)
}

func (s *Store) Read(ctx context.Context, read func(*Snapshot) error) error {
	outlines := s.outlines.reader()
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

	s.costs.snapshots.Add(1)
	return read(&Snapshot{read: db.New(rc), costs: s.costs, outlines: outlines})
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
	return newStmtConn(conn, s.costs), nil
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

func (s *Store) WatchChat(chat id.Chat) (<-chan struct{}, func()) {
	return s.chatWatchers.add(chat)
}

func (s *Store) WatchList() (<-chan struct{}, func()) {
	follower, forget := s.followers.add(nil)
	return follower.C, forget
}

func (s *Store) Wake(chat id.Chat) {
	s.chatWatchers.wake(chat)
}

// Woken counts how often a chat's watchers were woken since the first of them
// came. While it stands still they have nothing new to see.
func (s *Store) Woken(chat id.Chat) int {
	s.chatWatchers.mu.Lock()
	defer s.chatWatchers.mu.Unlock()
	if waits := s.chatWatchers.byKey[chat]; waits != nil {
		return waits.woken
	}
	return 0
}

// WakeList says that the row of a chat may have changed.
func (s *Store) WakeList(chat id.Chat) {
	s.followers.wake(map[id.Chat]Growth{chat: {}})
}

func (s *Store) wakeList(tx *Tx) {
	changed := tx.changed()
	if len(changed) == 0 {
		return
	}
	rows := make(map[id.Chat]Growth, len(changed))
	for _, chat := range changed {
		rows[chat] = Growth{}
	}
	for _, chat := range tx.touched {
		if chat.grew && !chat.more {
			rows[chat.chat] = Growth{Sequence: tx.sequence, At: tx.at}
		}
	}
	s.followers.wake(rows)
}

// FollowList is WatchList for one who keeps the list: Changed says which chats
// changed since it was last asked, and how.
func (s *Store) FollowList() (*Follower, func()) { return s.followers.add(map[id.Chat]Growth{}) }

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

// AfterCommit runs saved once the write is on disk, before Write returns and
// before anyone is told.
func (t *Tx) AfterCommit(saved func()) { t.afterCommit = append(t.afterCommit, saved) }

func (t *Tx) Position() Sequence { return max(t.sequence, t.latest) }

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

func (s *Store) outlined() (outlineReader, bool)    { return s.outlines.reader(), false }
func (t *Tx) outlined() (outlineReader, bool)       { return t.outlines, true }
func (s *Snapshot) outlined() (outlineReader, bool) { return s.outlines, false }

func (t *Tx) bump() Sequence {
	t.sequence = t.latest + 1
	return t.sequence
}

func (t *Tx) touching(chat id.Chat) *touched {
	at := slices.IndexFunc(t.touched, func(known touched) bool { return known.chat == chat })
	if at < 0 {
		at = len(t.touched)
		t.touched = append(t.touched, touched{chat: chat})
	}
	return &t.touched[at]
}

func (t *Tx) touch(chat id.Chat) (sequence int64) {
	t.touching(chat).more = true
	return int64(t.bump())
}

// grow is touch for what an agent's step writes.
func (t *Tx) grow(chat id.Chat) (sequence int64) {
	t.touching(chat)
	return int64(t.bump())
}

func (t *Tx) stamp(ctx context.Context) error {
	for _, chat := range t.touched {
		if chat.stamped {
			continue
		}
		if err := t.write.TouchChat(ctx, db.TouchChatParams{ID: chat.chat, Sequence: int64(t.sequence), UpdatedAt: t.now}); err != nil {
			return err
		}
	}
	return nil
}

func (t *Tx) changed() []id.Chat {
	chats := make([]id.Chat, 0, len(t.touched)+len(t.marked)+len(t.deleted))
	for _, chat := range t.touched {
		chats = append(chats, chat.chat)
	}
	for _, chat := range slices.Concat(t.marked, t.deleted) {
		if !slices.Contains(chats[:len(t.touched)], chat) {
			chats = append(chats, chat)
		}
	}
	return chats
}

func (w *waiters[K]) add(key K) (<-chan struct{}, func()) {
	wake := make(chan struct{}, 1)

	w.mu.Lock()
	defer w.mu.Unlock()

	if w.byKey == nil {
		w.byKey = map[K]*waiting{}
	}
	if w.byKey[key] == nil {
		w.byKey[key] = &waiting{wakes: map[chan struct{}]struct{}{}}
	}
	w.byKey[key].wakes[wake] = struct{}{}

	return wake, func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		delete(w.byKey[key].wakes, wake)
		if len(w.byKey[key].wakes) == 0 {
			delete(w.byKey, key)
		}
	}
}

func (w *waiters[K]) wake(key K) {
	w.mu.Lock()
	defer w.mu.Unlock()

	waits := w.byKey[key]
	if waits == nil {
		return
	}
	waits.woken++
	for wake := range waits.wakes {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
}

const maxCachedStmts = 128

// statements prepares each query once on what it runs over: a connection, or
// the pool, which prepares it again on each connection it uses.
type statements struct {
	over     db.DBTX
	costs    *costs
	mu       sync.Mutex
	prepared map[string]*sql.Stmt
}

type stmtConn struct {
	*statements
	conn *sql.Conn
}

func prepares(over db.DBTX, spent *costs) *statements {
	return &statements{over: over, costs: spent, prepared: map[string]*sql.Stmt{}}
}

func newStmtConn(conn *sql.Conn, spent *costs) *stmtConn {
	return &stmtConn{statements: prepares(conn, spent), conn: conn}
}

func (c *stmtConn) close() error { return errors.Join(c.statements.close(), c.conn.Close()) }

func (c *statements) stmt(ctx context.Context, query string) (*sql.Stmt, error) {
	c.costs.statements.Add(1)
	c.mu.Lock()
	defer c.mu.Unlock()
	if s, ok := c.prepared[query]; ok {
		return s, nil
	}
	if len(c.prepared) >= maxCachedStmts || strings.Contains(query, " IN (?") {
		return nil, nil
	}
	s, err := c.over.PrepareContext(ctx, query)
	if err != nil {
		return nil, err
	}
	c.prepared[query] = s
	return s, nil
}

func (c *statements) close() (err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, s := range c.prepared {
		err = errors.Join(err, s.Close())
	}
	return err
}

func (c *statements) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if s, err := c.stmt(ctx, query); err != nil {
		return nil, err
	} else if s != nil {
		return s.ExecContext(ctx, args...)
	}
	return c.over.ExecContext(ctx, query, args...)
}

func (c *statements) PrepareContext(ctx context.Context, query string) (*sql.Stmt, error) {
	return c.over.PrepareContext(ctx, query)
}

func (c *statements) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if s, err := c.stmt(ctx, query); err != nil {
		return nil, err
	} else if s != nil {
		return s.QueryContext(ctx, args...)
	}
	return c.over.QueryContext(ctx, query, args...)
}

func (c *statements) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	if s, err := c.stmt(ctx, query); err == nil && s != nil {
		return s.QueryRowContext(ctx, args...)
	}
	return c.over.QueryRowContext(ctx, query, args...)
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
