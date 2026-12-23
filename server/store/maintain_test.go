package store_test

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type seedPart struct {
	Type string `json:"type"`
	Text string `json:"text,omitzero"`
	Path string `json:"path,omitzero"`
	Name string `json:"name,omitzero"`
}

type seedMessage struct {
	Role  string     `json:"role"`
	Parts []seedPart `json:"parts"`
}

func seedTree(ctx context.Context, t *testing.T, s *store.Store, chats, entries int) (id.Chat, []id.Chat) {
	t.Helper()

	root := id.NewChat()
	all := []id.Chat{root}
	runs := map[id.Chat]id.Run{}
	for c := range chats {
		chat := root
		var parent *store.Parent
		if c > 0 {
			chat = id.NewChat()
			above := all[(c-1)/3]
			parent = &store.Parent{Chat: above, Run: runs[above], Call: fmt.Sprint("call", c)}
			all = append(all, chat)
		}
		run := id.NewRun()
		runs[chat] = run
		if err := s.Write(ctx, func(tx *store.Tx) error {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: fmt.Sprint("chat ", c), Parent: parent, CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			var head *id.Entry
			for e := range entries {
				entry := id.NewEntry()
				body := seedMessage{Role: "assistant", Parts: []seedPart{{Type: "text", Text: strings.Repeat(fmt.Sprintf("entry %d of chat %d ", e, c), 30+e%60)}}}
				switch {
				case e == 0:
					body.Role = "user"
					body.Parts = append(body.Parts, seedPart{Type: "file", Path: fmt.Sprintf("uploads/%d/0.png", c), Name: "0.png"})
				case e%5 == 1:
					body.Role = "tool"
					file := seedPart{Type: "file", Path: fmt.Sprintf("outputs/%d/%d.txt", c, e), Name: "output.txt"}
					body.Parts = slices.Insert(body.Parts, min(e%3, len(body.Parts)), file)
					if e%3 == 2 {
						body.Parts = append(body.Parts, seedPart{Type: "text", Text: "and more"})
						body.Parts = slices.Insert(body.Parts, 0, seedPart{Type: "text", Text: "first"})
					}
				case e%5 == 3:
					body.Role = "tool"
					body.Parts[0].Text = `the part was {"type":"file","path":"not/a/file"}`
				case e%7 == 4:
					body.Role = "user"
					body.Parts = append(body.Parts, seedPart{Type: "file", Name: "lost.png"})
				}
				if _, err := store.Append(ctx, tx, chat, entry, head, run, body); err != nil {
					return err
				}
				if e == 0 {
					if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
						return err
					}
				}
				head = &entry
			}
			if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", ""); err != nil {
				return err
			}
			waiting, taken := id.NewEntry(), id.NewEntry()
			for _, item := range []id.Entry{waiting, taken} {
				if err := store.Enqueue(ctx, tx, chat, store.Item{ID: item, Delivery: store.DeliveryQueue, Text: "later", Files: []store.File{{Path: fmt.Sprintf("uploads/%d/%s.png", c, item), Name: "x.png"}}}); err != nil {
					return err
				}
			}
			if _, err := store.Withdraw(ctx, tx, chat, taken); err != nil {
				return err
			}
			if _, err := store.PutCanvas(ctx, tx, store.Canvas{Chat: chat, ID: "canvas", Call: "call", Title: "drawn", Code: "export default 1"}, false); err != nil {
				return err
			}
			return store.InsertTerminal(ctx, tx, store.Terminal{ID: id.NewTerminal(), Chat: &chat, Folder: "/", Command: "sh", Columns: 80, Rows: 24})
		}); err != nil {
			t.Fatal(err)
		}
	}
	return root, all
}

func deleteTree(ctx context.Context, t *testing.T, s *store.Store, chat id.Chat) int {
	t.Helper()

	done := false
	if err := s.Write(ctx, func(tx *store.Tx) error {
		tree, err := store.Subtree(ctx, tx, chat)
		if err != nil {
			return err
		}
		if _, done, err = store.NextToDelete(ctx, tx, chat); err != nil {
			return err
		}
		if done {
			return store.DeleteChats(ctx, tx, tree)
		}
		return store.MarkDeleted(ctx, tx, tree)
	}); err != nil {
		t.Fatal(err)
	}
	writes := 1
	for !done {
		if err := s.Write(ctx, func(tx *store.Tx) error {
			next, last, err := store.NextToDelete(ctx, tx, chat)
			done = last
			if err != nil {
				return err
			}
			return store.RemoveDeleted(ctx, tx, next)
		}); err != nil {
			t.Fatal(err)
		}
		writes++
	}
	return writes
}

const everySentFile = `SELECT CAST(part.value ->> '$.path' AS TEXT) AS path FROM entries, json_each(entries.body, '$.parts') AS part WHERE entries.role IN ('user', 'tool') AND part.value ->> '$.type' = 'file' AND part.value ->> '$.path' IS NOT NULL
UNION SELECT file.value ->> '$.path' FROM inbox, json_each(inbox.files) AS file WHERE file.value ->> '$.path' IS NOT NULL
UNION SELECT file.value ->> '$.path' FROM withdrawn, json_each(withdrawn.files) AS file WHERE file.value ->> '$.path' IS NOT NULL`

func TestSentFilesNamesEveryFileReadingEveryEntryFinds(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	seedTree(ctx, t, s, 7, 40)

	sent, err := store.SentFiles(ctx, s)
	if err != nil {
		t.Fatal(err)
	}

	everything, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer everything.Close()
	rows, err := everything.QueryContext(ctx, everySentFile)
	if err != nil {
		t.Fatal(err)
	}
	var want []string
	for rows.Next() {
		var file string
		if err := rows.Scan(&file); err != nil {
			t.Fatal(err)
		}
		want = append(want, file)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	slices.Sort(sent)
	slices.Sort(want)
	if !slices.Equal(sent, want) {
		t.Errorf("SentFiles names %d files and reading every entry %d; a file it misses is an upload pruning deletes while a message still names it: %v",
			len(sent), len(want), slices.DeleteFunc(slices.Clone(want), func(f string) bool { _, found := slices.BinarySearch(sent, f); return found }))
	}
	if len(want) < 7*10 || slices.Contains(want, "not/a/file") {
		t.Errorf("the seed names %d files (%v), so the test shows little", len(want), want[:min(len(want), 5)])
	}
}

func TestADamagedDatabaseNamesTheFilesToMoveAside(t *testing.T) {
	t.Parallel()

	path := storetest.Database(t)
	if err := os.WriteFile(path, bytes.Repeat([]byte("not a database "), 1024), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := store.Open(t.Context(), path)
	if err == nil {
		_ = s.Close()
		t.Fatal("a file of text opened as a database")
	}
	for _, named := range []string{path + ",", path + "-wal", path + "-shm", "aside"} {
		if !strings.Contains(err.Error(), named) {
			t.Errorf("opening a damaged database says %q, which doesn't name %q", err, named)
		}
	}
}

func TestADatabaseDamagedPastItsFirstPagesIsRefusedNamingTheFilesToMoveAside(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	seedTree(ctx, t, s, 1, 30)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.ExecContext(ctx, "PRAGMA auto_vacuum = NONE; VACUUM"); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for i := len(content) - 4*4096; i < len(content); i++ {
		content[i] = 0xff
	}
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}

	s, err = store.Open(ctx, path)
	if err == nil {
		_ = s.Close()
		t.Fatal("a database damaged where its entries are opened: open has to fail on what the rebuild found, in open in store/store.go")
	}
	if !strings.Contains(err.Error(), path+"-wal") || !strings.Contains(err.Error(), "aside") {
		t.Errorf("opening it says %q, which doesn't name the files to move aside", err)
	}
}

type slowHolds struct {
	mu   chan struct{}
	logs []string
}

func (h *slowHolds) Enabled(context.Context, slog.Level) bool { return true }
func (h *slowHolds) WithAttrs([]slog.Attr) slog.Handler       { return h }
func (h *slowHolds) WithGroup(string) slog.Handler            { return h }
func (h *slowHolds) Handle(_ context.Context, r slog.Record) error {
	h.mu <- struct{}{}
	defer func() { <-h.mu }()
	line := r.Message
	r.Attrs(func(a slog.Attr) bool {
		line += " " + a.String()
		return true
	})
	h.logs = append(h.logs, line)
	return nil
}

func TestAWriteThatHoldsTheWriterLongIsLoggedWithWhoAskedForIt(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	holds := &slowHolds{mu: make(chan struct{}, 1)}
	s.Log = slog.New(holds)

	if err := s.Write(ctx, func(*store.Tx) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if err := s.Write(ctx, func(*store.Tx) error {
		time.Sleep(300 * time.Millisecond)
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	if len(holds.logs) != 1 || !strings.Contains(holds.logs[0], "TestAWriteThatHoldsTheWriterLongIsLoggedWithWhoAskedForIt") {
		t.Errorf("a quick write and one that held the writer 300 ms logged %q; want one line naming the test that asked for the slow one", holds.logs)
	}
}

func TestDeletingATreeIsSplitIntoWritesAndGivesItsSpaceBack(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	root, _ := seedTree(ctx, t, s, 13, 300)
	if err := s.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	full, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	writes := deleteTree(ctx, t, s, root)
	if err := s.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}

	if writes < 13*300/1000 {
		t.Errorf("deleting %d entries took %d writes; want them split by deleteSlice in store/state.go, 1,000 at most a write", 13*300, writes)
	}
	emptied, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if emptied.Size() > full.Size()/2 {
		t.Errorf("after deleting nearly everything and one Checkpoint the database is %d bytes of %d; Checkpoint in store/maintain.go has to give every free page back", emptied.Size(), full.Size())
	}
	if free, err := s.Count(ctx, "PRAGMA freelist_count"); err != nil || free != 0 {
		t.Errorf("after Checkpoint %d pages are free, %v; want none", free, err)
	}
	if wal, err := os.Stat(path + "-wal"); err == nil && wal.Size() > 64<<20 {
		t.Errorf("the write-ahead log is %d bytes, past journal_size_limit's 64 MiB: the writer's DSN in store/store.go sets it", wal.Size())
	}
}

func TestDeletingAChatLeavesNothingOfItsTreeButItsTombstones(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	root, tree := seedTree(ctx, t, s, 10, 30)
	kept, _ := seedTree(ctx, t, s, 2, 30)
	deleteTree(ctx, t, s, root)

	in := "('" + strings.Join(slices.Collect(func(yield func(string) bool) {
		for _, chat := range tree {
			if !yield(chat.String()) {
				return
			}
		}
	}), "','") + "')"
	for _, left := range []string{
		"SELECT count(*) FROM chats WHERE id IN " + in + " OR parent IN " + in,
		"SELECT count(*) FROM entries WHERE chat IN " + in,
		"SELECT count(*) FROM runs WHERE chat IN " + in,
		"SELECT count(*) FROM inbox WHERE chat IN " + in + " OR source IN " + in,
		"SELECT count(*) FROM withdrawn WHERE chat IN " + in,
		"SELECT count(*) FROM canvas_versions WHERE chat IN " + in,
		"SELECT count(*) FROM terminals WHERE chat IN " + in,
	} {
		if n, err := s.Count(ctx, left); err != nil || n != 0 {
			t.Errorf("%s = %d, %v; DeleteChats in store/state.go has to delete it with the chat", left, n, err)
		}
	}
	if n, err := s.Count(ctx, "SELECT count(*) FROM deleted_chats WHERE id IN "+in); err != nil || n != int64(len(tree)) {
		t.Errorf("%d of the %d chats deleted left a tombstone, %v; want each", n, len(tree), err)
	}
	if n, err := s.Count(ctx, "SELECT count(*) FROM entries WHERE chat = ?", kept.String()); err != nil || n != 30 {
		t.Errorf("the chat beside the tree has %d entries, %v; want its 30", n, err)
	}
}

var scansAllowed = map[string]string{
	"SnapshotRoots": "runs",
	"SentFiles":     "entries_with_files",
}

func TestEveryQueryReadsEntriesAndRunsThroughAnIndex(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	source, err := os.ReadFile("queries.sql")
	if err != nil {
		t.Fatal(err)
	}
	named := regexp.MustCompile(`(?m)^-- name: (\w+) :\w+\n`)
	starts := named.FindAllSubmatchIndex(source, -1)
	if len(starts) < 50 {
		t.Fatalf("found %d queries in queries.sql", len(starts))
	}
	params := regexp.MustCompile(`sqlc\.(n?arg|slice)\(\s*'?(\w+)'?\s*\)`)
	comments := regexp.MustCompile(`(?m)--.*$`)
	sortsBodies := regexp.MustCompile(`(?i)SELECT\s+\*\s+FROM\s+entries\b|entries\.\*`)
	for i, at := range starts {
		name := string(source[at[2]:at[3]])
		end := len(source)
		if i+1 < len(starts) {
			end = starts[i+1][0]
		}
		query := comments.ReplaceAllString(params.ReplaceAllString(string(source[at[1]:end]), "?"), "")
		plan, err := s.Explain(ctx, query, strings.Count(query, "?"))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		recursive := map[int]bool{}
		for _, step := range plan {
			scans := strings.HasPrefix(step.Detail, "SCAN entries") || strings.HasPrefix(step.Detail, "SCAN runs")
			if reads, allowed := scansAllowed[name]; scans && (!allowed || !strings.Contains(step.Detail, reads)) {
				t.Errorf("%s: %q reads every row of a table that grows with every chat. Give it an index in a migration in store/migrations, or, when the scan is bounded, add it to scansAllowed with why", name, step.Detail)
			}
			if recursive[step.Parent] && strings.HasPrefix(step.Detail, "SEARCH entries") && strings.Contains(step.Detail, "(chat=?)") {
				t.Errorf("%s: %q reads the whole chat again for each step of the recursion. Write +entries.chat in the join, so SQLite looks each entry up by its ID", name, step.Detail)
			}
			recursive[step.ID] = step.Detail == "RECURSIVE STEP"
			if step.Parent == 0 && strings.HasPrefix(step.Detail, "USE TEMP B-TREE") && sortsBodies.MatchString(query) {
				t.Errorf("%s: %q sorts whole entries, bodies included, in memory SQLite can't hold to its budget. Sort the IDs in a subquery with LIMIT -1 and join the rows after, as EntriesAfter does", name, step.Detail)
			}
		}
	}
}

var entryDeletes = map[string]string{
	"DeleteEntries":     "chat",
	"DeleteEntriesFrom": "chat",
	"DeleteRunEntries":  "run",
}

func TestEntriesAreOnlyAddedAndDeletedWithTheirChat(t *testing.T) {
	t.Parallel()

	source, err := os.ReadFile("queries.sql")
	if err != nil {
		t.Fatal(err)
	}
	named := regexp.MustCompile(`(?m)^-- name: (\w+) :\w+\n`)
	changes := regexp.MustCompile(`(?is)\b(UPDATE\s+entries|DELETE\s+FROM\s+entries|INSERT\s+(OR\s+\w+\s+)?INTO\s+entries)\b`)
	starts := named.FindAllSubmatchIndex(source, -1)
	for i, at := range starts {
		name := string(source[at[2]:at[3]])
		end := len(source)
		if i+1 < len(starts) {
			end = starts[i+1][0]
		}
		for _, change := range changes.FindAllString(string(source[at[1]:end]), -1) {
			change = strings.ToUpper(strings.Join(strings.Fields(change), " "))
			_, deletes := entryDeletes[name]
			if strings.HasPrefix(change, "INSERT") && name == "InsertEntry" || strings.HasPrefix(change, "DELETE") && deletes {
				continue
			}
			t.Errorf("%s: %s. Entries are only added, by InsertEntry, and deleted with their chat, by the queries entryDeletes names: a changed message is a new entry, as rewriting one rewrites its body's pages and its indexes and breaks what clients hold of it", name, change)
		}
	}
}

func TestATreeOfMoreChatsThanSQLiteTakesParametersIsDeleted(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	root, _ := seedTree(ctx, t, s, 1, 2)
	var run id.Run
	if err := s.Read(ctx, func(from *store.Snapshot) error {
		latest, _, err := store.LatestRun(ctx, from, root)
		run = latest.ID
		return err
	}); err != nil {
		t.Fatal(err)
	}
	const parameters, children = 1_000, 1_100
	if err := s.LimitParameters(ctx, parameters); err != nil {
		t.Fatal(err)
	}
	if err := s.Exec(ctx, fmt.Sprintf(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < %d)
INSERT INTO chats (id, title, folder, parent, parent_run, parent_call, created_at, updated_at)
SELECT printf('chat_01a28000-0000-7000-8000-%%012x', i), '', '', '%s', '%s', 'call' || i, '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z' FROM n`, children, root, run)); err != nil {
		t.Fatal(err)
	}

	var live error
	if err := s.Read(ctx, func(from *store.Snapshot) error {
		tree, err := store.Subtree(ctx, from, root)
		if err == nil {
			_, _, live = store.LiveRunIn(ctx, from, tree)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if live != nil {
		t.Errorf("LiveRunIn over the tree's %d chats failed: %v; it has to name chatBatch of them a statement, in store/state.go", children+1, live)
	}
	deleteTree(ctx, t, s, root)
	if left, err := s.Count(ctx, "SELECT count(*) FROM chats"); err != nil || left != 0 {
		t.Errorf("%d chats are left, %v", left, err)
	}
}

func TestCheckpointStopsWhileAReaderHoldsTheLogAndGoesOnOnceItsDone(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	if err := s.Exec(ctx, `CREATE TABLE ballast AS WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 7) SELECT zeroblob(4 << 20) FROM n;
DROP TABLE ballast`); err != nil {
		t.Fatal(err)
	}
	freed, err := s.Count(ctx, "PRAGMA freelist_count")
	if err != nil || freed < 3*2048 {
		t.Fatalf("dropping a table freed %d pages, %v; the test wants several chunks of them", freed, err)
	}

	release, err := s.HoldRead(ctx)
	if err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path + "-wal")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	wal, err := os.Stat(path + "-wal")
	if err != nil {
		t.Fatal(err)
	}
	left, err := s.Count(ctx, "PRAGMA freelist_count")
	if err != nil {
		t.Fatal(err)
	}
	if grew := wal.Size() - before.Size(); left < freed-2048 || grew > 2*2048*4096 {
		t.Errorf("with a reader on the log Checkpoint gave back %d of %d free pages and grew the log %d MiB; giving pages back while the log can't be truncated only grows it, so Checkpoint in store/maintain.go has to stop after the chunk whose checkpoint was busy", freed-left, freed, grew>>20)
	}

	release()
	if err := s.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	if left, err := s.Count(ctx, "PRAGMA freelist_count"); err != nil || left != 0 {
		t.Errorf("once the reader was done Checkpoint left %d free pages, %v; want it to give them back", left, err)
	}
	if wal, err := os.Stat(path + "-wal"); err == nil && wal.Size() > 0 {
		t.Errorf("once the reader was done Checkpoint left a %d byte log; want it truncated", wal.Size())
	}
}

func TestARebuildThatFailedWhenTheStoreOpenedIsTriedAgainByCheckpoint(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	seedTree(ctx, t, s, 1, 30)

	other, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err := other.ExecContext(ctx, "PRAGMA auto_vacuum = NONE; VACUUM"); err != nil {
		t.Fatal(err)
	}
	if mode, err := s.Count(ctx, "SELECT count(*) FROM chats WHERE 0 UNION ALL SELECT * FROM pragma_auto_vacuum"); err != nil || mode != 0 {
		t.Fatalf("the database's auto_vacuum is %d, %v; the test wants one without", mode, err)
	}
	s.FailedRebuild(errors.New("the database is locked"))

	if err := s.Checkpoint(ctx); err != nil {
		t.Errorf("Checkpoint said %v; want it to rebuild the database again, in store/maintain.go, not repeat the error the store opened with", err)
	}
	if mode, err := s.Count(ctx, "PRAGMA auto_vacuum"); err != nil || mode != 2 {
		t.Errorf("auto_vacuum is %d, %v; want 2, incremental, once Checkpoint rebuilt it", mode, err)
	}
}

func TestSentFilesAreReadWhileAWriteHoldsTheWriter(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	release := make(chan struct{})
	held := s.HoldWriter("test", release)
	if _, err := store.SentFiles(ctx, s); err != nil {
		t.Errorf("reading the files messages name waited on the writer: %v. SentFiles in store/maintain.go has to read a snapshot", err)
	}
	close(release)
	if err := <-held; err != nil {
		t.Fatal(err)
	}
}

func TestOneChatTooBigForAWriteIsDeletedASliceAtATime(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	chat := id.NewChat()
	if err := s.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "long", CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		var tip *id.Entry
		for turn := range 30 {
			run := id.NewRun()
			for e := range 100 {
				entry := id.NewEntry()
				body := seedMessage{Role: "assistant", Parts: []seedPart{{Type: "text", Text: fmt.Sprintf("turn %d entry %d", turn, e)}}}
				if e == 0 {
					body.Role = "user"
				}
				if _, err := store.Append(ctx, tx, chat, entry, tip, run, body); err != nil {
					return err
				}
				if e == 0 {
					if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
						return err
					}
				}
				tip = &entry
			}
			if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", ""); err != nil {
				return err
			}
		}
		return store.MoveHead(ctx, tx, chat, *tip)
	}); err != nil {
		t.Fatal(err)
	}

	if writes := deleteTree(ctx, t, s, chat); writes < 3000/1000 {
		t.Errorf("deleting a chat of 3,000 entries took %d writes; want RemoveDeleted in store/state.go to trim it 1,000 entries a write", writes)
	}
	for _, table := range []string{"entries", "runs", "chats"} {
		if left, err := s.Count(ctx, "SELECT count(*) FROM "+table); err != nil || left != 0 {
			t.Errorf("%d rows are left in %s, %v", left, table, err)
		}
	}
}
