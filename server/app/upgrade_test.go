package app_test

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// atVersion8 builds a store the way a server at migration 0008 left it, before
// stores were made with auto_vacuum, with a chat, a blob and pages a removed
// blob left free.
func atVersion8(t *testing.T, path, server, chat string) {
	t.Helper()

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for n := 1; n <= 8; n++ {
		steps, err := filepath.Glob(filepath.Join("..", "store", "migrations", fmt.Sprintf("%04d_*.sql", n)))
		if err != nil || len(steps) != 1 {
			t.Fatalf("migration %d is %v (%v)", n, steps, err)
		}
		statements, err := os.ReadFile(steps[0])
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(t.Context(), string(statements)); err != nil {
			t.Fatalf("%s: %v", steps[0], err)
		}
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	for _, statement := range []string{
		"PRAGMA journal_mode = WAL",
		"PRAGMA user_version = 8",
		"PRAGMA application_id = 1314477121",
		fmt.Sprintf("INSERT INTO server (one, id, sequence) VALUES (1, '%s', 1)", server),
		fmt.Sprintf("INSERT INTO chats (id, title, folder, created_at, updated_at, sequence) VALUES ('%s', 'kept through the upgrade', '', '%s', '%s', 1)", chat, now, now),
		fmt.Sprintf("INSERT INTO blobs (name, value, version) VALUES ('kept', '%s', 'v1'), ('removed', '%s', 'v1')", strings.Repeat("k", 64<<10), strings.Repeat("r", 1<<20)),
		"DELETE FROM blobs WHERE name = 'removed'",
	} {
		if _, err := db.ExecContext(t.Context(), statement); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}
}

func pragma(t *testing.T, path, name string) int {
	t.Helper()

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var value int
	if err := db.QueryRowContext(t.Context(), "PRAGMA "+name).Scan(&value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestAStoreFromBeforeAutoVacuumIsRebuiltWithItsRows(t *testing.T) {
	t.Parallel()

	h := nytetest.New(t)
	h.Close()

	path := filepath.Join(h.Home(), "nyte.db")
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if err := os.Remove(path + suffix); err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
	}

	server, chat := "server_0197a0c4-7d5e-7b4a-9c1d-2f3e4a5b6c7d", nytetest.NewID("chat")
	atVersion8(t, path, server, chat)

	if mode, free := pragma(t, path, "auto_vacuum"), pragma(t, path, "freelist_count"); mode != 0 || free == 0 {
		t.Fatalf("the fixture has auto_vacuum %d and %d free pages, want none set and some free", mode, free)
	}

	h.Restart()

	h.Owner().Call("server.version", nil).JSON().Equals("id", server)
	h.Owner().Call("chats.read", params{"chat": chat}).JSON().Equals("chat.title", "kept through the upgrade")

	h.Close()

	if mode := pragma(t, path, "auto_vacuum"); mode != 2 {
		t.Errorf("the upgraded store has auto_vacuum %d, want 2, incremental", mode)
	}
	if free := pragma(t, path, "freelist_count"); free != 0 {
		t.Errorf("the upgraded store keeps %d free pages, want the rebuild to have given them back", free)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var kept int
	if err := db.QueryRowContext(t.Context(), "SELECT length(value) FROM blobs WHERE name = 'kept'").Scan(&kept); err != nil || kept != 64<<10 {
		t.Errorf("the blob kept before the upgrade reads %d bytes (%v), want %d", kept, err, 64<<10)
	}
}
