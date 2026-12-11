package store_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestStoresInOddlyNamedFoldersStayApart(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name          string
		first, second string
	}{
		{"a question mark", "home?one", "home?two"},
		{"a hash", "home#one", "home#two"},
		{"a percent sign", "home%41", "homeA"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			base := t.TempDir()
			opened := make([]*store.Store, 2)

			for i, folder := range []string{c.first, c.second} {
				database := filepath.Join(base, folder, "nyte.db")

				if err := os.Mkdir(filepath.Dir(database), 0o700); err != nil {
					t.Fatal(err)
				}

				records, err := store.Open(t.Context(), database)
				if err != nil {
					t.Fatalf("open the store in %q: %v", folder, err)
				}

				t.Cleanup(func() { _ = records.Close() })

				if _, err := os.Stat(database); err != nil {
					t.Errorf("the store in %q isn't at %s: %v", folder, database, err)
				}

				opened[i] = records
			}

			chat := id.NewChat()

			if err := opened[0].Write(t.Context(), func(tx *store.Tx) error {
				return store.InsertChat(t.Context(), tx, store.Chat{ID: chat, Title: "kept in the first"})
			}); err != nil {
				t.Fatal(err)
			}

			if saved, found, err := store.GetChat(t.Context(), opened[1], chat); err != nil || found {
				t.Errorf("the store in %q reads the chat written in %q: %q, %v", c.second, c.first, saved.Title, err)
			}

			if !store.InUse(filepath.Join(base, c.first, "nyte.db")) {
				t.Errorf("the open store in %q doesn't read as in use", c.first)
			}
		})
	}
}

func TestAFileThisServerCantReadIsRefused(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		pragmas string
		says    string
	}{
		{name: "another application's database", pragmas: "PRAGMA user_version = 1; PRAGMA application_id = 7", says: "wasn't created by this Nyte server"},
		{name: "a schema newer than this server", pragmas: "PRAGMA user_version = 99; PRAGMA application_id = 1314477121", says: "newer than this nyte server reads"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			database := filepath.Join(t.TempDir(), "nyte.db")

			written, err := sql.Open("sqlite", database)
			if err != nil {
				t.Fatal(err)
			}

			_, err = written.ExecContext(t.Context(), c.pragmas)
			if closeErr := written.Close(); err != nil || closeErr != nil {
				t.Fatal(err, closeErr)
			}

			records, err := store.Open(t.Context(), database)
			if err == nil {
				_ = records.Close()
			}

			if err == nil || !strings.Contains(err.Error(), c.says) {
				t.Errorf("opening it answered %v, want an error saying %q", err, c.says)
			}

			if store.InUse(database) {
				t.Error("the refused store is still held")
			}
		})
	}
}

func TestACursorTravelsAsDecimalDigits(t *testing.T) {
	t.Parallel()

	cases := []struct {
		text  string
		value store.Sequence
		valid bool
	}{
		{text: "0", value: 0, valid: true},
		{text: "9007199254740993", value: 9007199254740993, valid: true},
		{text: "-1"},
		{text: "12a"},
		{text: ""},
		{text: "9223372036854775808"},
	}

	for _, c := range cases {
		var got store.Sequence

		err := got.UnmarshalText([]byte(c.text))

		if (err == nil) != c.valid || got != c.value {
			t.Errorf("reading %q gave %d, %v; want %d, valid %t", c.text, got, err, c.value, c.valid)
		}

		if !c.valid {
			continue
		}

		if text, err := c.value.MarshalText(); err != nil || string(text) != c.text {
			t.Errorf("writing %d gave %q, %v; want %q", c.value, text, err, c.text)
		}
	}
}

func TestSentFilesReadsMessagesThatCarryNone(t *testing.T) {
	t.Parallel()

	records, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = records.Close() })

	chat, waiting, withdrawn := id.NewChat(), id.NewEntry(), id.NewEntry()

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return errors.Join(
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat}),
			store.Enqueue(t.Context(), tx, chat, store.Item{ID: waiting, Delivery: store.DeliveryQueue, Text: "no files, waiting"}),
			store.Enqueue(t.Context(), tx, chat, store.Item{ID: withdrawn, Delivery: store.DeliveryQueue, Text: "no files, taken back"}),
		)
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		_, err := store.Withdraw(t.Context(), tx, chat, withdrawn)

		return err
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.WithSentFiles(t.Context(), func(sent []string) error {
		if len(sent) != 0 {
			t.Errorf("messages without files named %v", sent)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestLongChatQueryPlansUseCoveringIndexes(t *testing.T) {
	t.Parallel()

	database := filepath.Join(t.TempDir(), "nyte.db")

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = records.Close() })

	chat, run := id.NewChat(), id.NewRun()
	asked, tool := id.NewEntry(), id.NewEntry()

	if err = records.Write(t.Context(), func(tx *store.Tx) error {
		if writeErr := store.InsertChat(t.Context(), tx, store.Chat{ID: chat, Title: "long"}); writeErr != nil {
			return writeErr
		}

		if _, writeErr := store.Append(t.Context(), tx, chat, asked, nil, run, map[string]string{"role": "user"}); writeErr != nil {
			return writeErr
		}

		if writeErr := store.AdmitRun(t.Context(), tx, run, chat, asked); writeErr != nil {
			return writeErr
		}

		if _, writeErr := store.Append(t.Context(), tx, chat, tool, &asked, run, map[string]string{"role": "tool", "outcome": "ok"}); writeErr != nil {
			return writeErr
		}

		return store.MoveHead(t.Context(), tx, chat, tool)
	}); err != nil {
		t.Fatal(err)
	}

	inspect, err := sql.Open("sqlite", database)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = inspect.Close() })

	cases := []struct {
		name      string
		query     string
		want      []string
		forbidden []string
	}{
		{
			name: "Outline",
			query: `WITH RECURSIVE path (id, parent, depth) AS (
				SELECT entries.id, entries.parent, 0
				FROM entries
				WHERE entries.chat = '` + chat.String() + `' AND entries.id = '` + tool.String() + `'
				UNION ALL
				SELECT entries.id, entries.parent, path.depth + 1
				FROM path
				CROSS JOIN entries ON entries.id = path.parent AND entries.chat = '` + chat.String() + `'
			)
			SELECT entry_outlines.*
			FROM path
			CROSS JOIN entry_outlines ON entry_outlines.id = path.id AND entry_outlines.chat = '` + chat.String() + `'
			ORDER BY path.depth DESC`,
			want:      []string{"USING COVERING INDEX entries_outline_by_id"},
			forbidden: []string{"SCAN entries", "SCAN runs"},
		},
		{
			name:      "ChatOutline",
			query:     `SELECT * FROM entry_outlines WHERE chat = '` + chat.String() + `' ORDER BY number`,
			want:      []string{"USING COVERING INDEX entries_chat_outline"},
			forbidden: []string{"SCAN entries", "TEMP B-TREE"},
		},
		{
			name:      "UserOutline",
			query:     `SELECT * FROM entry_outlines WHERE chat = '` + chat.String() + `' AND role = 'user' ORDER BY number`,
			want:      []string{"USING COVERING INDEX entries_chat_role_outline"},
			forbidden: []string{"SCAN entries", "TEMP B-TREE"},
		},
		{
			name:      "RunTips",
			query:     `SELECT run, CAST(max(number) AS INTEGER) AS number FROM entries WHERE run IN ('` + run.String() + `') GROUP BY run`,
			want:      []string{"USING COVERING INDEX entries_run_number"},
			forbidden: []string{"SCAN entries"},
		},
		{
			name:      "Outcomes",
			query:     `SELECT id, CAST(coalesce(body ->> '$.outcome', '') AS TEXT) AS outcome FROM entries WHERE chat = '` + chat.String() + `' AND id IN ('` + asked.String() + `', '` + tool.String() + `')`,
			want:      []string{"USING COVERING INDEX entries_outcome"},
			forbidden: []string{"SCAN entries"},
		},
		{
			name: "RootRows",
			query: `SELECT * FROM chat_rows
			WHERE parent IS NULL AND archived = 0 AND (sequence < 9999 OR (sequence = 9999 AND id < 'chat_z'))
			ORDER BY sequence DESC, id DESC
			LIMIT 50`,
			want: []string{
				"USING INDEX chats_roots_ordered",
				"USING COVERING INDEX runs_chat_id",
				"USING COVERING INDEX inbox_place",
				"USING COVERING INDEX entries_chat_seq_role",
				"USING COVERING INDEX runs_chat_seq_status",
			},
			forbidden: []string{"SCAN entries", "SCAN runs", "SCAN chats", "TEMP B-TREE"},
		},
		{
			name: "ChildRows",
			query: `SELECT * FROM chat_rows
			WHERE parent = '` + chat.String() + `' AND (sequence < 9999 OR (sequence = 9999 AND id < 'chat_z'))
			ORDER BY sequence DESC, id DESC
			LIMIT 50`,
			want: []string{
				"USING INDEX chats_parent_ordered",
				"USING COVERING INDEX runs_chat_id",
				"USING COVERING INDEX inbox_place",
				"USING COVERING INDEX entries_chat_seq_role",
				"USING COVERING INDEX runs_chat_seq_status",
			},
			forbidden: []string{"SCAN entries", "SCAN runs", "SCAN chats", "TEMP B-TREE"},
		},
		{
			name: "ChangedRows",
			query: `SELECT * FROM chat_rows
			WHERE id IN (
				SELECT changed.id FROM chats AS changed WHERE changed.sequence > 0
				UNION ALL
				SELECT marked.id FROM chats AS marked WHERE marked.marked_at > 0
			)
			ORDER BY sequence DESC, id DESC`,
			want: []string{
				"USING COVERING INDEX runs_chat_id",
				"USING COVERING INDEX inbox_place",
				"USING COVERING INDEX entries_chat_seq_role",
				"USING COVERING INDEX runs_chat_seq_status",
			},
			forbidden: []string{"SCAN entries", "SCAN runs", "SCAN chats"},
		},
		{
			name: "BusyChildRows",
			query: `SELECT * FROM chat_rows
			WHERE parent IS NOT NULL
				AND id IN (SELECT runs.chat FROM runs WHERE runs.status IN ('queued', 'running', 'stopping'))
			ORDER BY sequence DESC, id DESC`,
			want: []string{
				"USING INDEX runs_status",
				"USING COVERING INDEX runs_chat_id",
				"USING COVERING INDEX entries_chat_seq_role",
				"USING COVERING INDEX runs_chat_seq_status",
			},
			forbidden: []string{"SCAN entries", "SCAN runs", "SCAN chats"},
		},
		{
			name:      "CompactionRun",
			query:     `SELECT * FROM runs WHERE compact != '' AND json_extract(compact, '$.id') = '` + asked.String() + `' ORDER BY id DESC LIMIT 1`,
			want:      []string{"USING INDEX runs_compact"},
			forbidden: []string{"SCAN runs", "TEMP B-TREE"},
		},
		{
			name:      "LatestRun",
			query:     `SELECT * FROM runs WHERE chat = '` + chat.String() + `' ORDER BY id DESC LIMIT 1`,
			want:      []string{"USING INDEX runs_chat_id"},
			forbidden: []string{"SCAN runs", "TEMP B-TREE"},
		},
		{
			name:      "SnapshotRootsEdits",
			query:     `SELECT edit.value ->> '$.old' FROM entries, json_each(entries.body, '$.edits') AS edit WHERE json_type(entries.body, '$.edits') IS NOT NULL AND entries.at >= '2026-01-01T00:00:00Z' AND edit.value ->> '$.old' IS NOT NULL`,
			want:      []string{"USING INDEX entries_with_edits_at (at>?)"},
			forbidden: []string{"SCAN entries"},
		},
		{
			name:      "SentFilesOutputs",
			query:     `SELECT entries.body ->> '$.parts[1].path' FROM entries WHERE entries.role = 'tool' AND entries.body ->> '$.parts[1].type' = 'file'`,
			want:      []string{"USING INDEX entries_with_outputs"},
			forbidden: []string{"SCAN entries\n", "SCAN entries USING COVERING"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			rows, queryErr := inspect.QueryContext(t.Context(), "EXPLAIN QUERY PLAN "+c.query)
			if queryErr != nil {
				t.Fatal(queryErr)
			}

			defer func() { _ = rows.Close() }()

			var plan []string

			for rows.Next() {
				var rowID, parent, notused int
				var detail string

				if err := rows.Scan(&rowID, &parent, &notused, &detail); err != nil {
					t.Fatal(err)
				}

				plan = append(plan, detail)
			}

			if err := rows.Err(); err != nil {
				t.Fatal(err)
			}

			joined := strings.Join(plan, "\n")
			t.Logf("%s plan:\n%s", c.name, joined)

			for _, need := range c.want {
				if !strings.Contains(joined, need) {
					t.Errorf("%s plan missing %q:\n%s", c.name, need, joined)
				}
			}

			for _, bad := range c.forbidden {
				if strings.Contains(joined, bad) {
					t.Errorf("%s plan contains forbidden %q:\n%s", c.name, bad, joined)
				}
			}
		})
	}
}

func TestCheckpointReturnsUnusedDatabasePages(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "nyte.db")
	records, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = records.Close() })
	if err = records.Write(ctx, func(tx *store.Tx) error {
		_, writeErr := store.PutBlob(ctx, tx, "temporary", strings.Repeat("a", 512<<10))
		return writeErr
	}); err != nil {
		t.Fatal(err)
	}
	if err = records.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = records.Write(ctx, func(tx *store.Tx) error { return store.DeleteBlob(ctx, tx, "temporary") }); err != nil {
		t.Fatal(err)
	}
	if err = records.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if after.Size() >= before.Size() {
		t.Errorf("after removing a 512 KiB blob the database grew or stayed the same: %d -> %d", before.Size(), after.Size())
	}
}
