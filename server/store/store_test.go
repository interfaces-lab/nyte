package store_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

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

func TestOutlineTailAndUserSiblingsAndChatSequence(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "nyte.db")
	s, err := store.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	type body struct {
		Role  string `json:"role"`
		Parts []struct {
			Type string `json:"type"`
			Path string `json:"path,omitzero"`
			Name string `json:"name,omitzero"`
			Mime string `json:"mime,omitzero"`
			Size int64  `json:"size,omitzero"`
		} `json:"parts,omitzero"`
	}

	chat := id.NewChat()
	if _, ok := s.ChatSequence(chat); ok {
		t.Fatal("missing chat reported sequence")
	}

	var userEntries []id.Entry
	var head id.Entry
	var runs []id.Run
	var standaloneCompaction id.Entry

	if err = s.Write(ctx, func(tx *store.Tx) error {
		if writeErr := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "test", CreatedAt: time.Now().UTC()}); writeErr != nil {
			return writeErr
		}
		var parent *id.Entry
		for i := range 6 {
			u := id.NewEntry()
			r := id.NewRun()
			runs = append(runs, r)
			userEntries = append(userEntries, u)
			if _, writeErr := store.Append(ctx, tx, chat, u, parent, r, body{Role: "user"}); writeErr != nil {
				return writeErr
			}
			if writeErr := store.AdmitRun(ctx, tx, r, chat, u); writeErr != nil {
				return writeErr
			}
			if writeErr := store.SetRunStatus(ctx, tx, store.Run{ID: r, Chat: chat}, store.RunCompleted, "", ""); writeErr != nil {
				return writeErr
			}
			p := u
			// On turn 2, include a mid-run compaction (same run).
			if i == 2 {
				mc := id.NewEntry()
				if _, writeErr := store.Append(ctx, tx, chat, mc, &p, r, body{Role: "compaction"}); writeErr != nil {
					return writeErr
				}
				p = mc
			}
			a := id.NewEntry()
			if _, writeErr := store.Append(ctx, tx, chat, a, &p, r, body{Role: "assistant"}); writeErr != nil {
				return writeErr
			}
			p = a
			// After turn 3, add a standalone compaction turn (new run).
			if i == 3 {
				cr := id.NewRun()
				runs = append(runs, cr)
				c := id.NewEntry()
				standaloneCompaction = c
				if _, writeErr := store.Append(ctx, tx, chat, c, &p, cr, body{Role: "compaction"}); writeErr != nil {
					return writeErr
				}
				if writeErr := store.AdmitCompaction(ctx, tx, cr, chat, p, store.Compaction{ID: c}); writeErr != nil {
					return writeErr
				}
				if writeErr := store.SetRunStatus(ctx, tx, store.Run{ID: cr, Chat: chat}, store.RunCompleted, "", ""); writeErr != nil {
					return writeErr
				}
				p = c
			}
			head = p
			parent = &p
		}
		// Add an edited sibling of root userEntries[0] and of userEntries[4].
		editRoot := id.NewEntry()
		editRootRun := id.NewRun()
		if _, writeErr := store.Append(ctx, tx, chat, editRoot, nil, editRootRun, body{Role: "user"}); writeErr != nil {
			return writeErr
		}
		if writeErr := store.AdmitRun(ctx, tx, editRootRun, chat, editRoot); writeErr != nil {
			return writeErr
		}
		if writeErr := store.SetRunStatus(ctx, tx, store.Run{ID: editRootRun, Chat: chat}, store.RunCompleted, "", ""); writeErr != nil {
			return writeErr
		}
		edit4 := id.NewEntry()
		edit4Run := id.NewRun()
		// Parent of userEntries[4] is standaloneCompaction.
		if _, writeErr := store.Append(ctx, tx, chat, edit4, &standaloneCompaction, edit4Run, body{Role: "user"}); writeErr != nil {
			return writeErr
		}
		if writeErr := store.AdmitRun(ctx, tx, edit4Run, chat, edit4); writeErr != nil {
			return writeErr
		}
		if writeErr := store.SetRunStatus(ctx, tx, store.Run{ID: edit4Run, Chat: chat}, store.RunCompleted, "", ""); writeErr != nil {
			return writeErr
		}
		return store.MoveHead(ctx, tx, chat, head)
	}); err != nil {
		t.Fatal(err)
	}

	// Verify ChatSequence matches DB and survives reopen, rollback, and delete.
	saved, found, err := store.GetChat(ctx, s, chat)
	if err != nil || !found {
		t.Fatalf("GetChat: found=%v err=%v", found, err)
	}
	if seq, ok := s.ChatSequence(chat); !ok || seq != saved.Sequence {
		t.Fatalf("ChatSequence = (%d, %v), want (%d, true)", seq, ok, saved.Sequence)
	}

	// Rolled-back write must not advance ChatSequence.
	_ = s.Write(ctx, func(tx *store.Tx) error {
		if renameErr := store.RenameChat(ctx, tx, chat, "rolled back"); renameErr != nil {
			return renameErr
		}
		return errors.New("abort")
	})
	if seq, ok := s.ChatSequence(chat); !ok || seq != saved.Sequence {
		t.Fatalf("ChatSequence after rollback = (%d, %v), want (%d, true)", seq, ok, saved.Sequence)
	}

	// Verify OutlineTail matches suffix of Outline across various maxTurns (7 total turns: 6 user + 1 standalone compaction).
	full, err := store.Outline(ctx, s, chat, head)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		maxTurns      int
		wantTruncated bool
		wantFirst     id.Entry
	}{
		{1, true, userEntries[5]},
		{2, true, userEntries[4]},
		{3, true, standaloneCompaction},
		{4, true, userEntries[3]},
		{5, true, userEntries[2]}, // includes mid-run compaction in same turn
		{7, false, userEntries[0]},
		{20, false, userEntries[0]},
	} {
		tail, truncated, tailErr := store.OutlineTail(ctx, s, chat, head, tc.maxTurns)
		if tailErr != nil {
			t.Fatalf("OutlineTail(%d): %v", tc.maxTurns, tailErr)
		}
		if truncated != tc.wantTruncated {
			t.Errorf("OutlineTail(%d) truncated = %v, want %v", tc.maxTurns, truncated, tc.wantTruncated)
		}
		want := full[slices.IndexFunc(full, func(e store.Outlined) bool { return e.ID == tc.wantFirst }):]
		if !slices.EqualFunc(tail, want, func(a, b store.Outlined) bool {
			return a.ID == b.ID && a.Run == b.Run && a.Number == b.Number && a.Role == b.Role &&
				((a.Parent == nil && b.Parent == nil) || (a.Parent != nil && b.Parent != nil && *a.Parent == *b.Parent))
		}) {
			t.Errorf("OutlineTail(%d) mismatch:\ngot  %d entries starting at %v\nwant %d entries starting at %v", tc.maxTurns, len(tail), tail[0].ID, len(want), want[0].ID)
		}
	}

	// Verify UserSiblings for non-nil parent and root nil parent.
	sibs, err := store.UserSiblings(ctx, s, chat, []*id.Entry{&standaloneCompaction, nil})
	if err != nil {
		t.Fatal(err)
	}
	if len(sibs) != 4 {
		t.Fatalf("UserSiblings returned %d rows, want 4 (2 root + 2 under compaction)", len(sibs))
	}

	// Verify GetRuns and RunsAfter.
	gotRuns, err := store.GetRuns(ctx, s, runs[:3])
	if err != nil || len(gotRuns) != 3 {
		t.Fatalf("GetRuns returned %d, err=%v; want 3", len(gotRuns), err)
	}
	afterRuns, err := store.RunsAfter(ctx, s, chat, saved.Sequence)
	if err != nil || len(afterRuns) != 0 {
		t.Fatalf("RunsAfter(current) returned %d, err=%v; want 0", len(afterRuns), err)
	}

	// Verify AttachedFile finds newest file part and ignores missing paths.
	if err = s.Write(ctx, func(tx *store.Tx) error {
		u := id.NewEntry()
		r := runs[len(runs)-1]
		var msg body
		msg.Role = "user"
		msg.Parts = append(msg.Parts, struct {
			Type string `json:"type"`
			Path string `json:"path,omitzero"`
			Name string `json:"name,omitzero"`
			Mime string `json:"mime,omitzero"`
			Size int64  `json:"size,omitzero"`
		}{Type: "file", Path: "/tmp/a.png", Name: "a.png", Mime: "image/png", Size: 123})
		_, appendErr := store.Append(ctx, tx, chat, u, &head, r, msg)
		return appendErr
	}); err != nil {
		t.Fatal(err)
	}
	if f, ok, attachErr := store.AttachedFile(ctx, s, chat, "/tmp/a.png"); attachErr != nil || !ok || f.Name != "a.png" || f.Size != 123 {
		t.Fatalf("AttachedFile = (%+v, %v, %v), want a.png size 123", f, ok, attachErr)
	}
	if _, ok, attachErr := store.AttachedFile(ctx, s, chat, "/tmp/missing.png"); attachErr != nil || ok {
		t.Fatalf("AttachedFile(missing) = (%v, %v), want false, nil", ok, attachErr)
	}

	// Verify query plans directly against the DB file.
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer rawDB.Close()
	for name, q := range map[string]string{
		"OutlineTail": `EXPLAIN QUERY PLAN WITH RECURSIVE path (id, parent, run, number, role, turns) AS (
			SELECT entries.id, entries.parent, entries.run, entries.number, coalesce(entries.body ->> '$.role', ''), 0
			FROM entries WHERE entries.chat = 'x' AND entries.id = 'y'
			UNION ALL
			SELECT entries.id, entries.parent, entries.run, entries.number, coalesce(entries.body ->> '$.role', ''),
				path.turns + CASE WHEN path.role = 'user' THEN 1 WHEN path.role = 'compaction' AND entries.run != path.run THEN 1 ELSE 0 END
			FROM path CROSS JOIN entries ON entries.id = path.parent AND entries.chat = 'x'
			WHERE path.turns < 20
		) SELECT id, parent, run, number, role, turns FROM path`,
		"UserSiblings": `EXPLAIN QUERY PLAN SELECT entry_outlines.* FROM json_each('["a","b"]') AS wanted CROSS JOIN entry_outlines ON entry_outlines.parent = wanted.value AND +entry_outlines.chat = 'x' AND entry_outlines.role = 'user' ORDER BY entry_outlines.number`,
		"EntriesByID":  `EXPLAIN QUERY PLAN SELECT entries.* FROM json_each('["a","b"]') AS wanted CROSS JOIN entries ON entries.id = wanted.value AND +entries.chat = 'x'`,
		"GetRuns":      `EXPLAIN QUERY PLAN SELECT runs.* FROM json_each('["a","b"]') AS wanted CROSS JOIN runs ON runs.id = wanted.value`,
		"RunTips":      `EXPLAIN QUERY PLAN SELECT entries.run, CAST(max(entries.number) AS INTEGER) AS number FROM json_each('["a","b"]') AS wanted CROSS JOIN entries ON entries.run = wanted.value GROUP BY entries.run`,
		"ChangedRows":  `EXPLAIN QUERY PLAN SELECT chat_rows.* FROM chats JOIN chat_rows ON chat_rows.id = chats.id WHERE chats.sequence > 10 OR chats.marked_at > 10 ORDER BY chat_rows.sequence DESC, chat_rows.id DESC`,
	} {
		rows, err := rawDB.QueryContext(ctx, q)
		if err != nil {
			t.Fatalf("%s explain: %v", name, err)
		}
		var plan []string
		for rows.Next() {
			var idCol, parentCol, notused int
			var detail string
			if err := rows.Scan(&idCol, &parentCol, &notused, &detail); err != nil {
				t.Fatal(err)
			}
			plan = append(plan, detail)
		}
		rows.Close()
		t.Logf("%s plan:\n  %s", name, strings.Join(plan, "\n  "))
		if name == "OutlineTail" && strings.Contains(strings.Join(plan, " "), "TEMP B-TREE") {
			t.Errorf("OutlineTail plan uses TEMP B-TREE: %v", plan)
		}
		if name == "OutlineTail" && !strings.Contains(strings.Join(plan, " "), "entries_outline_by_id") {
			t.Errorf("OutlineTail plan doesn't use covering index entries_outline_by_id: %v", plan)
		}
		if name == "UserSiblings" && !strings.Contains(strings.Join(plan, " "), "entries_parent") {
			t.Errorf("UserSiblings plan doesn't use entries_parent: %v", plan)
		}
		if name == "EntriesByID" && !strings.Contains(strings.Join(plan, " "), "sqlite_autoindex_entries_1") {
			t.Errorf("EntriesByID plan doesn't use PK index: %v", plan)
		}
	}

	// Verify MarkRead advances ChatSequence and Chat.Version without changing
	// Chat.Sequence, wakes chat watchers, and survives reopen.
	beforeMark, found, err := store.GetChat(ctx, s, chat)
	if err != nil || !found {
		t.Fatalf("GetChat before MarkRead: found=%v err=%v", found, err)
	}
	woke, forget := s.WatchChat(chat)
	defer forget()
	if err := s.Write(ctx, func(tx *store.Tx) error {
		return store.MarkRead(ctx, tx, chat, beforeMark.Sequence)
	}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-woke:
	default:
		t.Fatal("MarkRead did not wake WatchChat")
	}
	afterMark, found, err := store.GetChat(ctx, s, chat)
	if err != nil || !found {
		t.Fatalf("GetChat after MarkRead: found=%v err=%v", found, err)
	}
	if afterMark.Sequence != beforeMark.Sequence {
		t.Errorf("MarkRead changed Chat.Sequence from %d to %d", beforeMark.Sequence, afterMark.Sequence)
	}
	if afterMark.MarkedAt <= beforeMark.Sequence || afterMark.Version() != afterMark.MarkedAt {
		t.Errorf("after MarkRead: MarkedAt=%d Version=%d, want > %d", afterMark.MarkedAt, afterMark.Version(), beforeMark.Sequence)
	}
	if seq, ok := s.ChatSequence(chat); !ok || seq != afterMark.Version() {
		t.Errorf("ChatSequence after MarkRead = (%d, %v), want (%d, true)", seq, ok, afterMark.Version())
	}

	// Reopen the store and verify ChatSequences loads max(sequence, marked_at).
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = store.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if seq, ok := s.ChatSequence(chat); !ok || seq != afterMark.Version() {
		t.Errorf("ChatSequence after reopen = (%d, %v), want (%d, true)", seq, ok, afterMark.Version())
	}

	// Verify OutlineTail falls back accurately when >128 off-branch entries sit
	// between a branch child and its parent.
	var branchTip id.Entry
	if err = s.Write(ctx, func(tx *store.Tx) error {
		offParent := head
		offRun := runs[len(runs)-1]
		for range 140 {
			off := id.NewEntry()
			if _, writeErr := store.Append(ctx, tx, chat, off, &offParent, offRun, body{Role: "assistant"}); writeErr != nil {
				return writeErr
			}
			offParent = off
		}
		branchRun := id.NewRun()
		branchTip = id.NewEntry()
		if _, writeErr := store.Append(ctx, tx, chat, branchTip, &head, branchRun, body{Role: "user"}); writeErr != nil {
			return writeErr
		}
		if writeErr := store.AdmitRun(ctx, tx, branchRun, chat, branchTip); writeErr != nil {
			return writeErr
		}
		if writeErr := store.SetRunStatus(ctx, tx, store.Run{ID: branchRun, Chat: chat}, store.RunCompleted, "", ""); writeErr != nil {
			return writeErr
		}
		return store.MoveHead(ctx, tx, chat, branchTip)
	}); err != nil {
		t.Fatal(err)
	}
	fullBranch, err := store.Outline(ctx, s, chat, branchTip)
	if err != nil {
		t.Fatal(err)
	}
	tailBranch, truncatedBranch, err := store.OutlineTail(ctx, s, chat, branchTip, 3)
	if err != nil {
		t.Fatal(err)
	}
	if !truncatedBranch {
		t.Fatal("OutlineTail over deep branch reported truncated=false, want true")
	}
	wantBranch := fullBranch[len(fullBranch)-len(tailBranch):]
	if !slices.EqualFunc(tailBranch, wantBranch, func(a, b store.Outlined) bool {
		return a.ID == b.ID && a.Run == b.Run && a.Number == b.Number && a.Role == b.Role &&
			((a.Parent == nil) == (b.Parent == nil) && (a.Parent == nil || *a.Parent == *b.Parent))
	}) {
		t.Fatalf("OutlineTail fallback mismatch:\ngot  %v\nwant %v", tailBranch, wantBranch)
	}

	// Verify DeleteChats clears ChatSequence.
	if err := s.Write(ctx, func(tx *store.Tx) error {
		return store.DeleteChats(ctx, tx, []id.Chat{chat})
	}); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.ChatSequence(chat); ok {
		t.Fatal("deleted chat still reported in ChatSequence")
	}
}
