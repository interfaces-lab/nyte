package store

import (
	"errors"
	"fmt"
	"runtime"
	"unsafe"

	"modernc.org/libc"
	sqlite3 "modernc.org/sqlite/lib"
)

// SQLiteBudget is the most memory, in bytes, that SQLite aims to hold across
// the whole process. Past it, SQLite reuses the pages it caches instead of
// taking more. It covers the writer's page cache and every reader's, with
// room for statements and schemas. SQLite counts what it asks for, and the
// allocator it runs on here takes about twice that from the system.
const SQLiteBudget = 64 << 20

// errBudget is why SQLite runs without its budget. SQLite only enforces a
// heap limit while it counts its memory, which this build of it doesn't by
// default, and counting has to be turned on before it starts.
var errBudget = budgetSQLite()

// budgetSQLite turns on SQLite's memory counting and sets its soft heap limit
// to SQLiteBudget. It runs once, as the package starts, before anything
// opens a database.
func budgetSQLite() error {
	tls := libc.NewTLS()
	defer tls.Close()

	args := libc.Xmalloc(tls, 8)
	if args == 0 {
		return errors.New("store: no memory to configure SQLite")
	}
	defer libc.Xfree(tls, args)

	if rc := sqlite3.Xsqlite3_config(tls, sqlite3.SQLITE_CONFIG_MEMSTATUS, libc.VaList(args, int32(1))); rc != sqlite3.SQLITE_OK {
		return fmt.Errorf("store: SQLite started before it could count its memory (sqlite3_config = %d), so it would run without a budget", rc)
	}
	sqlite3.Xsqlite3_soft_heap_limit64(tls, SQLiteBudget)

	return nil
}

// SQLiteMemory is what SQLite holds across the process.
type SQLiteMemory struct {
	// Used is what SQLite holds now, Peak the most it has held since the
	// process started, and Limit the budget it keeps to.
	Used  int64
	Peak  int64
	Limit int64
}

// ReadSQLiteMemory reads what SQLite holds now, its peak and its budget. It
// is safe to call from any goroutine.
func ReadSQLiteMemory() SQLiteMemory {
	tls := libc.NewTLS()
	defer tls.Close()

	var counts [2]int64
	var pinned runtime.Pinner
	pinned.Pin(&counts)
	defer pinned.Unpin()

	at := uintptr(unsafe.Pointer(&counts)) //nolint:gosec // G103: SQLite writes what it holds now and at its peak into the pinned array.
	sqlite3.Xsqlite3_status64(tls, sqlite3.SQLITE_STATUS_MEMORY_USED, at, at+8, 0)
	return SQLiteMemory{Used: counts[0], Peak: counts[1], Limit: sqlite3.Xsqlite3_soft_heap_limit64(tls, -1)}
}

// Connections is how many connections the store has open: the writer and
// the readers, idle or reading.
func (s *Store) Connections() int {
	return 1 + s.reader.Stats().OpenConnections
}

// Watchers counts the waits on the store's changes by what they wait on: a
// chat, the list of chats, the queue of runs or the desks.
func (s *Store) Watchers() map[string]int {
	return map[string]int{"chat": s.chatWatchers.count(), "list": s.listWatchers.count(), "queue": s.queueWatchers.count(), "desks": s.deskWatchers.count()}
}

func (w *waiters[K]) count() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	n := 0
	for _, waiting := range w.byKey {
		n += len(waiting)
	}
	return n
}
