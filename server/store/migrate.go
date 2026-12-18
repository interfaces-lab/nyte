package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path"
	"slices"
	"strings"
	"time"
)

// The store records each migration it applies by its file's name, in
// schema_migrations. Builds before the ledger counted them in user_version
// and applied steps[user_version:], so a migration file added before the
// last one moved every later one: 0018 and 0019 shipped before 0017_desks,
// and 0017_dead_columns after it. A database without the ledger is read for
// what it has (see applied). user_version still counts the migrations
// applied, so a build that predates the ledger refuses a database a newer
// one migrated.
const ledger = `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT`

// migrationNames are the migrations this build has, in the order they apply.
func migrationNames() ([]string, error) {
	steps, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return nil, err
	}
	for i, step := range steps {
		steps[i] = path.Base(step)
	}
	slices.Sort(steps)
	return steps, nil
}

// refuseNewer reads the database at file, if there is one, on a read-only
// handle, and refuses one this build can't open: one another program made,
// or one a newer build migrated. It writes nothing, so a refused database
// stays as it was, its write-ahead log included.
func refuseNewer(ctx context.Context, file string, names []string) error {
	info, err := os.Stat(file)
	if errors.Is(err, os.ErrNotExist) || err == nil && info.Size() == 0 {
		return nil
	}
	if err != nil {
		return err
	}

	ro, err := sql.Open("sqlite", "file:"+(&url.URL{Path: file}).EscapedPath()+"?mode=ro&_pragma=query_only(1)")
	if err != nil {
		return err
	}
	defer ro.Close()

	var version int
	var application int64
	if err := ro.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if err := ro.QueryRowContext(ctx, "PRAGMA application_id").Scan(&application); err != nil {
		return err
	}
	if version > 0 && application != applicationID {
		return fmt.Errorf("it wasn't created by this Nyte server (application_id %d); move it aside to start a new one", application)
	}

	var ledgered int
	if err := ro.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'").Scan(&ledgered); err != nil {
		return err
	}
	if ledgered == 0 {
		if version > positionalLimit {
			return fmt.Errorf("its schema version %d is newer than this nyte server reads", version)
		}
		return nil
	}

	rows, err := ro.QueryContext(ctx, "SELECT name FROM schema_migrations ORDER BY name")
	if err != nil {
		return err
	}
	defer rows.Close()
	var unknown []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return err
		}
		if _, known := slices.BinarySearch(names, name); !known {
			unknown = append(unknown, name)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(unknown) > 0 {
		return fmt.Errorf("a newer Nyte server migrated it (%s), which this one doesn't know; run the newer one", strings.Join(unknown, ", "))
	}
	return nil
}

// positionalLimit is the most migrations a build counted in user_version
// before the ledger: 73d040bb18's 21.
const positionalLimit = 21

// migrate applies the migrations the database lacks, each in a transaction
// of its own with its record in the ledger, in the order of their names.
func migrate(ctx context.Context, writer *sql.DB, names []string) error {
	conn, err := writer.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	// A migration that rebuilds a table sorts it on disk, not in memory.
	if _, err := conn.ExecContext(ctx, "PRAGMA temp_store = FILE"); err != nil {
		return err
	}
	defer func() { _, _ = conn.ExecContext(context.WithoutCancel(ctx), "PRAGMA temp_store = MEMORY") }()

	done, err := applied(ctx, conn, names)
	if err != nil {
		return err
	}
	now := timestamp(time.Now().UTC())
	for _, name := range names {
		if done[name] {
			continue
		}
		statements, err := fs.ReadFile(migrations, "migrations/"+name)
		if err != nil {
			return err
		}
		if err := inTx(ctx, conn, func() error {
			if _, err := conn.ExecContext(ctx, string(statements)); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			if _, err := conn.ExecContext(ctx, "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", name, now); err != nil {
				return err
			}
			done[name] = true
			_, err := conn.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d; PRAGMA application_id = %d", len(done), applicationID))
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

func inTx(ctx context.Context, conn *sql.Conn, work func() error) error {
	if _, err := conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return err
	}
	if err := work(); err != nil {
		_, _ = conn.ExecContext(context.WithoutCancel(ctx), "ROLLBACK")
		return err
	}
	_, err := conn.ExecContext(ctx, "COMMIT")
	return err
}

// applied answers the migrations the database has, from its ledger, which
// it makes and fills first from what a database without one has.
func applied(ctx context.Context, conn *sql.Conn, names []string) (map[string]bool, error) {
	done := map[string]bool{}
	err := inTx(ctx, conn, func() error {
		var ledgered int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'").Scan(&ledgered); err != nil {
			return err
		}
		if ledgered == 0 {
			found, err := positional(ctx, conn, names)
			if err != nil {
				return err
			}
			if _, err := conn.ExecContext(ctx, ledger); err != nil {
				return err
			}
			now := timestamp(time.Now().UTC())
			for _, name := range found {
				if _, err := conn.ExecContext(ctx, "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", name, now); err != nil {
					return err
				}
			}
		}
		rows, err := conn.QueryContext(ctx, "SELECT name FROM schema_migrations")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var name string
			if err := rows.Scan(&name); err != nil {
				return err
			}
			done[name] = true
		}
		return rows.Err()
	})
	return done, err
}

// positional reads which migrations a database without the ledger has. Its
// user_version counted them. Every build applied 0001 to 0016 first, in
// order, so a count up to 16 names them. Past 16 the builds disagree on the
// order, so the schema says which of the five after 0016 it has.
func positional(ctx context.Context, conn *sql.Conn, names []string) ([]string, error) {
	var version int
	if err := conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return nil, err
	}
	const shared = 16
	found := slices.Clone(names[:min(version, shared)])
	if version <= shared {
		return found, nil
	}
	for name, has := range map[string]string{
		"0017_dead_columns.sql":  `SELECT NOT EXISTS (SELECT 1 FROM pragma_table_info('entries') WHERE name = 'snapshot')`,
		"0017_desks.sql":         `SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'desks')`,
		"0018_inbox_source.sql":  `SELECT EXISTS (SELECT 1 FROM pragma_table_info('inbox') WHERE name = 'ended')`,
		"0019_run_resets_at.sql": `SELECT EXISTS (SELECT 1 FROM pragma_table_info('runs') WHERE name = 'resets_at')`,
		"0021_review_files.sql":  `SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'review_files')`,
	} {
		var yes bool
		if err := conn.QueryRowContext(ctx, has).Scan(&yes); err != nil {
			return nil, err
		}
		if yes {
			found = append(found, name)
		}
	}
	if len(found) != version {
		return nil, fmt.Errorf("its schema version %d doesn't match what it has (%s); move it aside, with its -wal and -shm, to start a new one", version, strings.Join(found[shared:], ", "))
	}
	slices.Sort(found)
	return found, nil
}
