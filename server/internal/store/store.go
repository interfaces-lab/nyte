package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/proto"
)

type SessionRecord struct {
	ID       proto.SessionID
	Name     string
	Revision uint64
	Position int
	Layout   json.RawMessage
	Blocks   []BlockRecord
}

type BlockRecord struct {
	ID      proto.BlockID
	Creator string
	Flavor  string
	Owner   string
	Options json.RawMessage
	State   []byte
}

type Store struct {
	db                *sql.DB
	upsertSessionStmt *sql.Stmt
	deleteBlocksStmt  *sql.Stmt
	insertBlockStmt   *sql.Stmt
	loadSessionsStmt  *sql.Stmt
	loadAllBlocksStmt *sql.Stmt
}

var migrations = []string{
	`CREATE TABLE sessions (
		id       TEXT PRIMARY KEY,
		name     TEXT NOT NULL,
		revision INTEGER NOT NULL,
		position INTEGER NOT NULL,
		layout   TEXT NOT NULL
	);
	CREATE TABLE blocks (
		id         TEXT PRIMARY KEY,
		session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		position   INTEGER NOT NULL,
		creator    TEXT NOT NULL,
		flavor     TEXT NOT NULL,
		owner      TEXT NOT NULL,
		options    TEXT NOT NULL,
		state      BLOB
	);
	CREATE INDEX blocks_session ON blocks(session_id, position);`,
}

func Open(ctx context.Context, path string) (*Store, error) {
	dsn := "file:" + path + "?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-8000)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open store: %w", err)
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if err := s.migrate(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := s.prepare(ctx); err != nil {
		_ = s.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) prepare(ctx context.Context) error {
	var err error
	s.upsertSessionStmt, err = s.db.PrepareContext(ctx, `INSERT INTO sessions (id, name, revision, position, layout) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET name = excluded.name, revision = excluded.revision,
			position = excluded.position, layout = excluded.layout`)
	if err != nil {
		return fmt.Errorf("prepare upsert session: %w", err)
	}
	s.deleteBlocksStmt, err = s.db.PrepareContext(ctx, "DELETE FROM blocks WHERE session_id = ?")
	if err != nil {
		return fmt.Errorf("prepare delete blocks: %w", err)
	}
	s.insertBlockStmt, err = s.db.PrepareContext(ctx, `INSERT INTO blocks (id, session_id, position, creator, flavor, owner, options, state)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return fmt.Errorf("prepare insert block: %w", err)
	}
	s.loadSessionsStmt, err = s.db.PrepareContext(ctx, "SELECT id, name, revision, position, layout FROM sessions ORDER BY position")
	if err != nil {
		return fmt.Errorf("prepare load sessions: %w", err)
	}
	s.loadAllBlocksStmt, err = s.db.PrepareContext(ctx, `SELECT session_id, id, creator, flavor, owner, NULLIF(options, 'null'), state
		FROM blocks ORDER BY session_id, position`)
	if err != nil {
		return fmt.Errorf("prepare load blocks: %w", err)
	}
	return nil
}

func (s *Store) Close() error {
	var errs []error
	for _, stmt := range []*sql.Stmt{
		s.upsertSessionStmt,
		s.deleteBlocksStmt,
		s.insertBlockStmt,
		s.loadSessionsStmt,
		s.loadAllBlocksStmt,
	} {
		if stmt != nil {
			errs = append(errs, stmt.Close())
		}
	}
	errs = append(errs, s.db.Close())
	return errors.Join(errs...)
}

func (s *Store) migrate(ctx context.Context) error {
	var version int
	if err := s.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("read store version: %w", err)
	}
	if version > len(migrations) {
		return fmt.Errorf("store version %d is newer than this server (%d)", version, len(migrations))
	}
	for i := version; i < len(migrations); i++ {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, migrations[i]); err != nil {
			return errors.Join(fmt.Errorf("migrate store to %d: %w", i+1, err), tx.Rollback())
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", i+1)); err != nil {
			return errors.Join(err, tx.Rollback())
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) SaveSession(ctx context.Context, rec SessionRecord) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := s.saveSession(ctx, tx, rec); err != nil {
		return errors.Join(fmt.Errorf("save session %s: %w", rec.ID, err), tx.Rollback())
	}
	return tx.Commit()
}

func (s *Store) saveSession(ctx context.Context, tx *sql.Tx, rec SessionRecord) error {
	if _, err := tx.StmtContext(ctx, s.upsertSessionStmt).ExecContext(ctx, rec.ID, rec.Name, rec.Revision, rec.Position, string(rec.Layout)); err != nil {
		return err
	}
	if _, err := tx.StmtContext(ctx, s.deleteBlocksStmt).ExecContext(ctx, rec.ID); err != nil {
		return err
	}
	if len(rec.Blocks) == 0 {
		return nil
	}
	insertBlock := tx.StmtContext(ctx, s.insertBlockStmt)
	for i, b := range rec.Blocks {
		options := "null"
		if len(b.Options) > 0 {
			options = string(b.Options)
		}
		if _, err := insertBlock.ExecContext(ctx, b.ID, rec.ID, i, b.Creator, b.Flavor, b.Owner, options, b.State); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) LoadSessions(ctx context.Context) ([]SessionRecord, error) {
	records, err := s.loadSessions(ctx)
	if err != nil || len(records) == 0 {
		return records, err
	}
	if err := s.loadBlocks(ctx, records); err != nil {
		return nil, err
	}
	return records, nil
}

func (s *Store) loadSessions(ctx context.Context) ([]SessionRecord, error) {
	rows, err := s.loadSessionsStmt.QueryContext(ctx)
	if err != nil {
		return nil, fmt.Errorf("load sessions: %w", err)
	}
	var records []SessionRecord
	for rows.Next() {
		records = append(records, SessionRecord{})
		rec := &records[len(records)-1]
		if err := rows.Scan((*string)(&rec.ID), &rec.Name, &rec.Revision, &rec.Position, (*[]byte)(&rec.Layout)); err != nil {
			return nil, errors.Join(fmt.Errorf("load sessions: %w", err), rows.Close())
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("load sessions: %w", err)
	}
	return records, nil
}

func (s *Store) loadBlocks(ctx context.Context, records []SessionRecord) error {
	byID := make(map[proto.SessionID]int, len(records))
	for i := range records {
		byID[records[i].ID] = i
	}
	rows, err := s.loadAllBlocksStmt.QueryContext(ctx)
	if err != nil {
		return fmt.Errorf("load blocks: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var (
		all     []BlockRecord
		owners  []int
		session string
	)
	for rows.Next() {
		all = append(all, BlockRecord{})
		b := &all[len(all)-1]
		if err := rows.Scan(&session, (*string)(&b.ID), &b.Creator, &b.Flavor, &b.Owner, (*[]byte)(&b.Options), &b.State); err != nil {
			return fmt.Errorf("load blocks: %w", err)
		}
		idx, ok := byID[proto.SessionID(session)]
		if !ok {
			all = all[:len(all)-1]
			continue
		}
		owners = append(owners, idx)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("load blocks: %w", err)
	}
	for start := 0; start < len(all); {
		end := start + 1
		for end < len(all) && owners[end] == owners[start] {
			end++
		}
		records[owners[start]].Blocks = all[start:end:end]
		start = end
	}
	return nil
}
