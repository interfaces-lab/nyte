package storetest

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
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
