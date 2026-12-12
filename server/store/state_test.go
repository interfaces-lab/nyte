package store_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestADeletedChatsTerminalsBelongToNoChat(t *testing.T) {
	t.Parallel()

	records, openErr := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if openErr != nil {
		t.Fatal(openErr)
	}

	t.Cleanup(func() { _ = records.Close() })

	chat, run, entry, term := id.NewChat(), id.NewRun(), id.NewEntry(), id.NewTerminal()

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		if err := store.InsertChat(t.Context(), tx, store.Chat{ID: chat, CreatedAt: time.Now()}); err != nil {
			return err
		}

		if _, err := store.Append(t.Context(), tx, chat, entry, nil, run, map[string]string{"role": "user"}); err != nil {
			return err
		}

		if err := store.AdmitRun(t.Context(), tx, run, chat, entry); err != nil {
			return err
		}

		return store.InsertTerminal(t.Context(), tx, store.Terminal{ID: term, Chat: &chat, Folder: "/", Columns: 80, Rows: 24})
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat})
	}); err != nil {
		t.Fatalf("deleting a chat with a terminal: %v", err)
	}

	var left []store.Terminal

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		var err error
		left, err = store.RecoverTerminals(t.Context(), tx)

		return err
	}); err != nil {
		t.Fatal(err)
	}

	if len(left) != 1 || left[0].ID != term || left[0].Chat != nil {
		t.Errorf("after its chat was deleted the terminals are %+v, want %s belonging to no chat", left, term)
	}
}

func TestUpgradingKeepsChatsReadAndTheirInboxInOrder(t *testing.T) {
	t.Parallel()

	database := filepath.Join(t.TempDir(), "nyte.db")

	older, openErr := sql.Open("sqlite", database)
	if openErr != nil {
		t.Fatal(openErr)
	}

	steps, globErr := filepath.Glob("migrations/*.sql")
	if globErr != nil {
		t.Fatal(globErr)
	}

	original, forked := id.NewChat(), id.NewChat()
	ran, copied := id.NewRun(), id.NewRun()
	asked, reply, askedCopy, replyCopy := id.NewEntry(), id.NewEntry(), id.NewEntry(), id.NewEntry()
	first, second := id.NewEntry(), id.NewEntry()

	var statements []string

	for _, step := range steps[:6] {
		read, err := os.ReadFile(step)
		if err != nil {
			t.Fatal(err)
		}

		statements = append(statements, string(read))
	}

	statements = append(statements,
		"PRAGMA user_version = 6; PRAGMA application_id = 1314477121",
		"INSERT INTO server (one, id, sequence) VALUES (1, 'server_old', 9)",
		`INSERT INTO chats (id, title, folder, provider, model, created_at, updated_at, sequence, head)
			VALUES ('`+original.String()+`', 'original', '/work', 'p', 'a', '2026-01-01T00:00:00Z', '2026-01-01T00:00:02Z', 6, '`+reply.String()+`')`,
		`INSERT INTO chats (id, title, folder, provider, model, created_at, updated_at, sequence, head, fork)
			VALUES ('`+forked.String()+`', 'original', '/work', 'p', 'a', '2026-01-02T00:00:00.5Z', '2026-01-02T00:00:00.5Z', 9, '`+replyCopy.String()+`', '{"chat":"`+original.String()+`"}')`,
		`INSERT INTO entries (id, chat, number, parent, run, at, body, sequence) VALUES
			('`+asked.String()+`', '`+original.String()+`', 1, NULL, '`+ran.String()+`', '2026-01-01T00:00:01Z', '{"role":"user"}', 3),
			('`+reply.String()+`', '`+original.String()+`', 2, '`+asked.String()+`', '`+ran.String()+`', '2026-01-01T00:00:02Z', '{"role":"assistant"}', 4),
			('`+askedCopy.String()+`', '`+forked.String()+`', 1, NULL, '`+copied.String()+`', '2026-01-01T00:00:01Z', '{"role":"user"}', 9),
			('`+replyCopy.String()+`', '`+forked.String()+`', 2, '`+askedCopy.String()+`', '`+copied.String()+`', '2026-01-01T00:00:02Z', '{"role":"assistant"}', 9)`,
		`INSERT INTO runs (id, chat, input, status, created_at, ended_at, usage, sequence) VALUES
			('`+ran.String()+`', '`+original.String()+`', '`+asked.String()+`', 'completed', '2026-01-01T00:00:01.25Z', '2026-01-01T00:00:02Z', '{"input":10,"cost":1}', 5),
			('`+copied.String()+`', '`+forked.String()+`', '`+askedCopy.String()+`', 'completed', '2026-01-01T00:00:01.25Z', '2026-01-01T00:00:02Z', '{"input":10,"cost":1}', 9)`,
		`INSERT INTO inbox (position, id, chat, delivery, text, files) VALUES
			(7, '`+first.String()+`', '`+original.String()+`', 'queue', 'first', 'null'),
			(8, '`+second.String()+`', '`+original.String()+`', 'queue', 'second', 'null')`,
	)

	for _, statement := range statements {
		if _, err := older.ExecContext(t.Context(), statement); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}

	if err := older.Close(); err != nil {
		t.Fatal(err)
	}

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatalf("upgrading the store: %v", err)
	}

	t.Cleanup(func() { _ = records.Close() })

	rows, err := store.RootRows(t.Context(), records, store.Top, 10)
	if err != nil {
		t.Fatal(err)
	}

	if len(rows) != 2 || rows[0].Unread || rows[1].Unread {
		t.Errorf("after the upgrade the chats are %+v, want both read", rows)
	}

	waiting, err := store.Inbox(t.Context(), records, original)
	if err != nil {
		t.Fatal(err)
	}

	if len(waiting) != 2 || waiting[0].ID != first || waiting[1].ID != second {
		t.Errorf("after the upgrade the inbox is %+v, want first then second", waiting)
	}
}

func TestUpgradingToV8DropsLegacyProjectSettingsWithoutProjectColumn(t *testing.T) {
	t.Parallel()

	database := filepath.Join(t.TempDir(), "nyte.db")

	older, openErr := sql.Open("sqlite", database)
	if openErr != nil {
		t.Fatal(openErr)
	}

	steps, globErr := filepath.Glob("migrations/*.sql")
	if globErr != nil {
		t.Fatal(globErr)
	}

	chat, run := id.NewChat(), id.NewRun()
	asked, reply := id.NewEntry(), id.NewEntry()

	var statements []string

	for _, step := range steps[:7] {
		read, err := os.ReadFile(step)
		if err != nil {
			t.Fatal(err)
		}

		statements = append(statements, string(read))
	}

	statements = append(statements,
		"PRAGMA user_version = 7; PRAGMA application_id = 1314477121",
		"INSERT INTO server (one, id, sequence) VALUES (1, 'server_v7', 4)",
		`INSERT INTO chats (id, title, folder, created_at, updated_at, sequence, head)
			VALUES ('`+chat.String()+`', 'hello', '/work', '2026-01-01T00:00:00Z', '2026-01-01T00:00:02Z', 4, '`+reply.String()+`')`,
		`INSERT INTO runs (id, chat, input, status, created_at, ended_at, sequence)
			VALUES ('`+run.String()+`', '`+chat.String()+`', '`+asked.String()+`', 'completed', '2026-01-01T00:00:01Z', '2026-01-01T00:00:02Z', 3)`,
		`INSERT INTO entries (id, chat, number, parent, run, at, body, sequence) VALUES
			('`+asked.String()+`', '`+chat.String()+`', 1, NULL, '`+run.String()+`', '2026-01-01T00:00:01Z', '{"role":"user"}', 1),
			('`+reply.String()+`', '`+chat.String()+`', 2, '`+asked.String()+`', '`+run.String()+`', '2026-01-01T00:00:02Z', '{"role":"assistant"}', 2)`,
		`INSERT INTO settings (name, value) VALUES
			('project_chats', '{"`+chat.String()+`":"project_old"}'),
			('projects', '[{"id":"project_old","name":"old"}]'),
			('keep_me', 'true')`,
	)

	for _, stmt := range statements {
		if _, err := older.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}

	if err := older.Close(); err != nil {
		t.Fatal(err)
	}

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatalf("upgrading v7 store: %v", err)
	}

	t.Cleanup(func() { _ = records.Close() })

	for _, legacy := range []string{"project_chats", "projects"} {
		leftover, settingErr := store.Setting[any](t.Context(), records, legacy)
		if settingErr != nil {
			t.Fatal(settingErr)
		}

		if leftover != nil {
			t.Errorf("settings[%q] still present: %#v", legacy, leftover)
		}
	}

	if kept, settingErr := store.Setting[bool](t.Context(), records, "keep_me"); settingErr != nil || !kept {
		t.Errorf("settings[keep_me] = (%v, %v), want true", kept, settingErr)
	}

	inspect, openErr := sql.Open("sqlite", database)
	if openErr != nil {
		t.Fatal(openErr)
	}

	defer func() { _ = inspect.Close() }()

	colRows, err := inspect.QueryContext(t.Context(), "PRAGMA table_info(chats)")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = colRows.Close() }()

	for colRows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dflt sql.NullString

		if scanErr := colRows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); scanErr != nil {
			t.Fatal(scanErr)
		}

		if name == "project" {
			t.Error("chats table still has a project column")
		}
	}

	if rowsErr := colRows.Err(); rowsErr != nil {
		t.Fatal(rowsErr)
	}

	rows, err := store.RootRows(t.Context(), records, store.Top, 10)
	if err != nil {
		t.Fatal(err)
	}

	if len(rows) != 1 || rows[0].ID != chat || rows[0].Status != store.RunCompleted {
		t.Errorf("RootRows = %+v, want [%s completed]", rows, chat)
	}

	outline, err := store.Outline(t.Context(), records, chat, reply)
	if err != nil {
		t.Fatal(err)
	}

	if len(outline) != 2 || outline[0].ID != asked || outline[0].Role != "user" || outline[1].ID != reply || outline[1].Role != "assistant" {
		t.Errorf("Outline = %+v, want [user, assistant]", outline)
	}

	all, err := store.ChatOutline(t.Context(), records, chat)
	if err != nil {
		t.Fatal(err)
	}

	if len(all) != 2 {
		t.Errorf("ChatOutline len = %d, want 2", len(all))
	}

	users, err := store.UserOutline(t.Context(), records, chat)
	if err != nil {
		t.Fatal(err)
	}

	if len(users) != 1 || users[0].ID != asked {
		t.Errorf("UserOutline = %+v, want [%s]", users, asked)
	}
}

func TestOnDeleteFiresAfterCommitAndNotOnRollback(t *testing.T) {
	t.Parallel()

	records, openErr := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if openErr != nil {
		t.Fatal(openErr)
	}

	t.Cleanup(func() { _ = records.Close() })

	chat1, chat2, chat3, chat4 := id.NewChat(), id.NewChat(), id.NewChat(), id.NewChat()

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return errors.Join(
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat1, CreatedAt: time.Now()}),
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat2, CreatedAt: time.Now()}),
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat3, CreatedAt: time.Now()}),
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat4, CreatedAt: time.Now()}),
		)
	}); err != nil {
		t.Fatal(err)
	}

	var firstGot, secondGot [][]id.Chat
	var unsubFirst func()

	unsubFirst = records.OnDelete(func(deleted []id.Chat) {
		firstGot = append(firstGot, slices.Clone(deleted))

		// Mutate our slice to prove other listeners get their own clone.
		deleted[0] = id.NewChat()

		// Prove neither SQLite write lock nor listener mutex is held during callback.
		if err := records.Write(t.Context(), func(tx *store.Tx) error {
			return store.PutSetting(t.Context(), tx, "callback_wrote", true)
		}); err != nil {
			t.Errorf("Write inside OnDelete callback failed: %v", err)
		}

		unsubFirst()
		unsubFirst()
	})

	unsubSecond := records.OnDelete(func(deleted []id.Chat) {
		secondGot = append(secondGot, deleted)
	})

	rollbackErr := errors.New("abort delete")
	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		if err := store.DeleteChats(t.Context(), tx, []id.Chat{chat1}); err != nil {
			return err
		}

		return rollbackErr
	}); !errors.Is(err, rollbackErr) {
		t.Fatalf("rolled-back Write returned %v, want %v", err, rollbackErr)
	}

	if len(firstGot) != 0 || len(secondGot) != 0 {
		t.Fatalf("OnDelete fired on rollback: first=%v second=%v", firstGot, secondGot)
	}

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat1, chat2})
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat3})
	}); err != nil {
		t.Fatal(err)
	}

	unsubSecond()
	unsubSecond()

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat4})
	}); err != nil {
		t.Fatal(err)
	}

	if len(firstGot) != 1 || !slices.Equal(firstGot[0], []id.Chat{chat1, chat2}) {
		t.Errorf("first listener got %v, want [[%s %s]]", firstGot, chat1, chat2)
	}

	if len(secondGot) != 2 || !slices.Equal(secondGot[0], []id.Chat{chat1, chat2}) || !slices.Equal(secondGot[1], []id.Chat{chat3}) {
		t.Errorf("second listener got %v, want [[%s %s] [%s]]", secondGot, chat1, chat2, chat3)
	}

	wrote, err := store.Setting[bool](t.Context(), records, "callback_wrote")
	if err != nil || !wrote {
		t.Errorf("Write inside OnDelete callback did not persist: wrote=%v err=%v", wrote, err)
	}
}

func TestUpgradingKeepsSideChatsAndTheirSubagentsToTheKindsThatRead(t *testing.T) {
	t.Parallel()

	database := filepath.Join(t.TempDir(), "nyte.db")

	older, openErr := sql.Open("sqlite", database)
	if openErr != nil {
		t.Fatal(openErr)
	}

	steps, globErr := filepath.Glob("migrations/*.sql")
	if globErr != nil {
		t.Fatal(globErr)
	}

	main, side, subagent := id.NewChat(), id.NewChat(), id.NewChat()
	ran, asked := id.NewRun(), id.NewEntry()

	var statements []string

	for _, step := range steps[:13] {
		read, err := os.ReadFile(step)
		if err != nil {
			t.Fatal(err)
		}

		statements = append(statements, string(read))
	}

	statements = append(statements,
		"PRAGMA user_version = 13; PRAGMA application_id = 1314477121",
		"INSERT INTO server (one, id, sequence) VALUES (1, 'server_v13', 4)",
		`INSERT INTO chats (id, title, folder, created_at, updated_at, sequence)
			VALUES ('`+main.String()+`', 'main', '/work', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1)`,
		`INSERT INTO chats (id, title, folder, parent, side, created_at, updated_at, sequence)
			VALUES ('`+side.String()+`', 'side', '/work', '`+main.String()+`', '{"chat":"`+main.String()+`"}', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z', 2)`,
		`INSERT INTO runs (id, chat, input, status, created_at, sequence)
			VALUES ('`+ran.String()+`', '`+side.String()+`', '`+asked.String()+`', 'running', '2026-01-01T00:00:02Z', 3)`,
		`INSERT INTO chats (id, title, folder, parent, parent_run, parent_call, created_at, updated_at, sequence)
			VALUES ('`+subagent.String()+`', 'subagent', '/work', '`+side.String()+`', '`+ran.String()+`', 'c1', '2026-01-01T00:00:03Z', '2026-01-01T00:00:03Z', 4)`,
	)

	for _, statement := range statements {
		if _, err := older.ExecContext(t.Context(), statement); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}

	if err := older.Close(); err != nil {
		t.Fatal(err)
	}

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatalf("upgrading the store: %v", err)
	}

	t.Cleanup(func() { _ = records.Close() })

	reading := []string{"delegate", "fetch", "list", "read", "render", "script", "search"}
	for _, want := range []struct {
		chat  id.Chat
		tools []string
	}{{main, nil}, {side, reading}, {subagent, reading}} {
		chat, found, readErr := store.GetChat(t.Context(), records, want.chat)
		if readErr != nil || !found {
			t.Fatalf("reading chat %s after the upgrade: found %v, %v", want.chat, found, readErr)
		}

		if (chat.Tools == nil) != (want.tools == nil) || !slices.Equal(chat.Tools, want.tools) {
			t.Errorf("after the upgrade chat %s (%s) has tools %q, want %q", chat.Title, chat.ID, chat.Tools, want.tools)
		}
	}

	rows, err := store.ChildRows(t.Context(), records, main, store.Top, 10)
	if err != nil {
		t.Fatal(err)
	}

	if len(rows) != 1 || rows[0].ID != side || !slices.Equal(rows[0].Tools, reading) {
		t.Errorf("after the upgrade the main chat's children are %+v, want the side chat with tools %q", rows, reading)
	}
}
