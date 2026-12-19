package store_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/store"
)

// sharedPrefix is the one prefix two migrations share. Both shipped before
// the store recorded migrations by name, and builds applied them in either
// order, so they keep their names; the ledger tells them apart.
const sharedPrefix = 17

// migrationFiles lists the names of the migration files, sorted.
func migrationFiles(t *testing.T) []string {
	t.Helper()

	files, err := filepath.Glob("migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for i, file := range files {
		files[i] = filepath.Base(file)
	}
	slices.Sort(files)
	return files
}

func TestMigrationsAreNumberedOnceAndInTurn(t *testing.T) {
	t.Parallel()

	numbered := regexp.MustCompile(`^(\d{4})_[a-z0-9_]+\.sql$`)
	byNumber := map[int][]string{}
	last := 0
	for _, file := range migrationFiles(t) {
		match := numbered.FindStringSubmatch(file)
		if match == nil {
			t.Errorf("migration %s isn't named NNNN_what_it_does.sql", file)
			continue
		}
		n, _ := strconv.Atoi(match[1])
		byNumber[n] = append(byNumber[n], file)
		last = max(last, n)
	}
	for n := 1; n <= last; n++ {
		files := byNumber[n]
		switch {
		case len(files) == 0:
			t.Errorf("no migration is numbered %04d, between %04d and %04d: number them in turn", n, n-1, n+1)
		case len(files) > 1 && n != sharedPrefix:
			t.Errorf("migrations %s share the number %04d. Give the one that isn't committed yet the next free number, %04d: the store applies migrations by name in the order of their names, and two of a number apply in an order nobody chose", strings.Join(files, " and "), n, last+1)
		}
	}
}

// orderings are the migrations each released build applied, in its order,
// before the store recorded them by name: it counted them in user_version.
func orderings(t *testing.T) map[string][]string {
	t.Helper()

	files := migrationFiles(t)
	shared := files[:16]
	with := func(names ...string) []string { return append(slices.Clone(shared), names...) }
	return map[string][]string{
		"605c10056c": slices.Clone(shared),
		"84e7768a90": with("0018_inbox_source.sql"),
		"ae7e95c64e": with("0018_inbox_source.sql", "0019_run_resets_at.sql"),
		"d58bf8c4a1": with("0017_desks.sql", "0018_inbox_source.sql", "0019_run_resets_at.sql"),
		"040d20e6b5": with("0017_dead_columns.sql", "0017_desks.sql", "0018_inbox_source.sql", "0019_run_resets_at.sql"),
		"73d040bb18": with("0017_dead_columns.sql", "0017_desks.sql", "0018_inbox_source.sql", "0019_run_resets_at.sql", "0021_review_files.sql"),
	}
}

// oldDatabase writes a database as a build that applied applied, counting
// them in user_version, left it.
func oldDatabase(ctx context.Context, t *testing.T, path string, applied []string) {
	t.Helper()

	old, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	tx, err := old.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, name := range applied {
		statements, err := os.ReadFile(filepath.Join("migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.ExecContext(ctx, string(statements)); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d; PRAGMA application_id = %d", len(applied), 0x4e595441)); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

// schemaOf reads what a database is made of: every table, index, view and
// trigger as SQLite keeps it, and the migrations its ledger names.
func schemaOf(ctx context.Context, t *testing.T, path string) (schema, ledger string) {
	t.Helper()

	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	queries := map[string]*string{
		"SELECT type || ' ' || name || ': ' || coalesce(sql, '') FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name": &schema,
	}
	var ledgered bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'schema_migrations')").Scan(&ledgered); err != nil {
		t.Fatal(err)
	}
	if ledgered {
		queries["SELECT name FROM schema_migrations ORDER BY name"] = &ledger
	}
	for query, into := range queries {
		rows, err := db.QueryContext(ctx, query)
		if err != nil {
			t.Fatal(err)
		}
		var lines []string
		for rows.Next() {
			var line string
			if err := rows.Scan(&line); err != nil {
				t.Fatal(err)
			}
			lines = append(lines, line)
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
		*into = strings.Join(lines, "\n")
	}
	return schema, ledger
}

func TestEveryDatabaseAReleasedBuildLeftOpensToTheSameSchema(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	fresh := filepath.Join(t.TempDir(), "nyte.db")
	s, err := store.Open(ctx, fresh)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	wantSchema, wantLedger := schemaOf(ctx, t, fresh)

	tried := map[string]bool{}
	for build, applied := range orderings(t) {
		for version := 1; version <= len(applied); version++ {
			key := strings.Join(applied[:version], ",")
			if tried[key] {
				continue
			}
			tried[key] = true
			path := filepath.Join(t.TempDir(), "nyte.db")
			oldDatabase(ctx, t, path, applied[:version])

			s, err := store.Open(ctx, path)
			if err != nil {
				t.Errorf("a database build %s left at user_version %d (%s last) doesn't open: %v", build, version, applied[version-1], err)
				continue
			}
			if err := s.Close(); err != nil {
				t.Fatal(err)
			}
			if schema, ledger := schemaOf(ctx, t, path); schema != wantSchema || ledger != wantLedger {
				t.Errorf("a database build %s left at user_version %d (%s last) opened to another schema than a new one: positional in store/migrate.go misread what it had.\ngot ledger %q\nwant %q", build, version, applied[version-1], ledger, wantLedger)
			}
		}
	}
	if len(tried) < 20 {
		t.Errorf("tried %d databases, so the test shows little", len(tried))
	}
}

func TestADatabaseANewerServerMigratedIsRefusedUntouched(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "nyte.db")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	newer, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := newer.ExecContext(ctx, "PRAGMA user_version = 99"); err != nil {
		t.Fatal(err)
	}
	// A server before the ledger knows the newer one only by its version.
	_, _ = newer.ExecContext(ctx, "INSERT INTO schema_migrations (name, applied_at) VALUES ('9999_from_the_future.sql', '2027-01-01')")
	// What the newer server left in its write-ahead log stays there.
	if err := newer.Close(); err != nil {
		t.Fatal(err)
	}
	sums := func() []byte {
		var all []byte
		for _, file := range []string{path, path + "-wal"} {
			content, _ := os.ReadFile(file)
			sum := sha256.Sum256(content)
			all = append(all, sum[:]...)
		}
		return all
	}
	before := sums()

	s, err = store.Open(ctx, path)
	if err == nil {
		_ = s.Close()
		t.Fatal("a database a newer server migrated opened")
	}
	if !strings.Contains(err.Error(), "9999_from_the_future.sql") && !strings.Contains(err.Error(), "99") {
		t.Errorf("opening it says %q, which doesn't name the migration this server doesn't know", err)
	}
	if !bytes.Equal(sums(), before) {
		t.Error("refusing a database a newer server migrated changed nyte.db or its -wal: open has to read it on a read-only handle first, in refuseNewer in store/migrate.go")
	}
}
