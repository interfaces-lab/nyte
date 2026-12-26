package storetest

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/store"
)

var migrated = sync.OnceValues(func() ([]byte, error) {
	dir, err := os.MkdirTemp("", "nyte-store-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)

	path := filepath.Join(dir, "nyte.db")
	s, err := store.Open(context.Background(), path)
	if err != nil {
		return nil, err
	}
	if err := s.Close(); err != nil {
		return nil, err
	}

	// WARNING: each copy has to make its own server ID, or two servers in one test pass for the same one.
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		return nil, err
	}
	if _, err := db.ExecContext(context.Background(), "DELETE FROM server"); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	if err := db.Close(); err != nil {
		return nil, err
	}
	return os.ReadFile(filepath.Clean(path))
})

// Database returns the path of a new, empty database that is already migrated.
// SQLite allocates under one lock, so tests that each migrate their own wait on
// each other.
func Database(tb testing.TB) string {
	tb.Helper()

	database, err := migrated()
	if err != nil {
		tb.Fatal(err)
	}
	path := filepath.Join(tb.TempDir(), "nyte.db")
	if err := os.WriteFile(path, database, 0o600); err != nil {
		tb.Fatal(err)
	}
	return path
}

// Open opens a new, empty database until the test ends.
func Open(tb testing.TB) *store.Store {
	tb.Helper()

	s, err := store.Open(context.Background(), Database(tb))
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() {
		if err := s.Close(); err != nil {
			tb.Error(err)
		}
	})
	return s
}

// Overtake holds the writer until the write call asks for is in line behind
// it, runs first in the write it holds, and returns what call then answers.
// A call that answers without a write runs without first.
func Overtake(tb testing.TB, s *store.Store, call func() error, first func(*store.Tx) error) error {
	tb.Helper()

	answered := make(chan error, 1)
	if err := s.Write(tb.Context(), func(tx *store.Tx) error {
		started := make(chan string)
		go func() {
			header := make([]byte, 64)
			name, _, _ := strings.Cut(string(header[:runtime.Stack(header, false)]), " [")
			started <- name + " [chan receive"
			answered <- call()
		}()
		for caller, stacks := <-started, make([]byte, 8<<20); len(answered) == 0; runtime.Gosched() {
			_, stack, _ := strings.Cut(string(stacks[:runtime.Stack(stacks, true)]), caller)
			stack, _, _ = strings.Cut(stack, "\n\n")
			if strings.Contains(stack, "store.(*Store).submit(") {
				return first(tx)
			}
		}
		return nil
	}); err != nil {
		tb.Fatal(err)
	}
	return <-answered
}
