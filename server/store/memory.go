package store

import (
	"errors"
	"fmt"
	"runtime"
	"unsafe"

	"modernc.org/libc"
	sqlite3 "modernc.org/sqlite/lib"
)

const SQLiteBudget = 64 << 20

// errBudget is why SQLite runs without its budget. SQLite only enforces a
// heap limit while it counts its memory, which this build of it doesn't by
// default, and counting has to be turned on before it starts.
var errBudget = budgetSQLite()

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

type SQLiteMemory struct {
	Used  int64
	Peak  int64
	Limit int64
}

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

func (s *Store) Connections() int {
	return 1 + s.reader.Stats().OpenConnections
}

func (s *Store) Watchers() map[string]int {
	return map[string]int{"chat": s.chatWatchers.count(), "list": s.followers.count(), "queue": s.queueWatchers.count(), "desks": s.deskWatchers.count()}
}

func (w *waiters[K]) count() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	n := 0
	for _, waiting := range w.byKey {
		n += len(waiting.wakes)
	}
	return n
}
