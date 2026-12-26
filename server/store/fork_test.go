package store_test

import (
	"context"
	"database/sql"
	"math/rand/v2"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type forkedBody struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

// branching writes a chat of random branches, each run started by up to three
// messages, by a compaction or by an agent going on, and returns its entries.
func branching(ctx context.Context, tx *store.Tx, chat id.Chat, random *rand.Rand) ([]id.Entry, error) {
	var written []id.Entry
	var head *id.Entry
	for range 25 {
		run := store.Run{ID: id.NewRun(), Chat: chat}
		add := func(role string) error {
			entry := id.NewEntry()
			_, err := store.Append(ctx, tx, chat, entry, head, run.ID, forkedBody{Role: role, Text: "é \u0000 " + entry.String()})
			head, written = &entry, append(written, entry)
			return err
		}
		if len(written) > 0 && random.IntN(3) == 0 {
			head = &written[random.IntN(len(written))]
		}

		var err error
		switch kind := random.IntN(5); {
		case kind == 0 && head != nil:
			err = store.AdmitCompaction(ctx, tx, run.ID, chat, *head, store.Compaction{ID: id.NewEntry(), Instructions: "keep it"})
		case kind == 1 && head != nil:
			_, err = store.StartContinuation(ctx, tx, run.ID, chat, *head)
		default:
			for range 1 + random.IntN(3) {
				if err := add("user"); err != nil {
					return nil, err
				}
			}
			err = store.AdmitRun(ctx, tx, run.ID, chat, *head)
		}
		if err != nil {
			return nil, err
		}
		for range 1 + random.IntN(6) {
			if err := add([]string{"assistant", "tool", "user", "compaction"}[random.IntN(4)]); err != nil {
				return nil, err
			}
		}

		if err := store.SetRunModel(ctx, tx, run.ID, store.Model{Provider: "made", ID: "up"}); err != nil {
			return nil, err
		}
		if run.Usage, err = store.AddRunUsage(ctx, tx, run, store.Usage{Input: random.Int64N(100), Cost: 0.5}); err != nil {
			return nil, err
		}
		if err := store.SetRunChanges(ctx, tx, run, store.Changes{Files: []store.ChangedFile{{Path: "a.txt", Added: random.IntN(9)}}}); err != nil {
			return nil, err
		}
		status := []store.RunStatus{store.RunCompleted, store.RunFailed, store.RunStopped}[random.IntN(3)]
		if err := store.SetRunStatus(ctx, tx, run, status, "because", store.FailureQuota); err != nil {
			return nil, err
		}
	}
	if _, err := store.PutCanvas(ctx, tx, store.Canvas{Chat: chat, ID: "drawn", Call: "c1", Code: "<p>"}, false); err != nil {
		return nil, err
	}
	return written, store.MoveHead(ctx, tx, chat, *head)
}

// forkedRows is everything saved of a chat, with its entries and runs named by
// the number of the entry that is, or starts, them.
func forkedRows(t *testing.T, db *sql.DB, chat id.Chat) []string {
	t.Helper()

	var saved []string
	for _, query := range []string{
		`SELECT json_array(e.number, p.number, p.chat = e.chat, (SELECT min(o.number) FROM entries o WHERE o.run = e.run), e.at, e.body, e.sequence, e.role) AS row
			FROM entries e LEFT JOIN entries p ON p.id = e.parent WHERE e.chat = ? ORDER BY e.number`,
		`SELECT json_array((SELECT min(o.number) FROM entries o WHERE o.run = r.id), i.number, i.chat = r.chat, r.status, r.error, r.failure, r.resets_at, r.created_at, r.ended_at,
				r.before, r.after, r.changes, r.usage, r.compact, r.external, r.inner_run, r.provider, r.model, r.copied, r.sequence) AS row
			FROM runs r JOIN entries i ON i.id = r.input WHERE r.chat = ? ORDER BY r.id`,
		`SELECT json_array(c.title, h.number, h.chat = c.id, c.sequence, c.updated_at) AS row FROM chats c JOIN entries h ON h.id = c.head WHERE c.id = ?`,
		`SELECT json_array(canvas, version, call, code) AS row FROM canvas_versions WHERE chat = ?`,
	} {
		var rows string
		if err := db.QueryRowContext(t.Context(), "SELECT group_concat(row, char(10)) FROM ("+query+")", chat.String()).Scan(&rows); err != nil {
			t.Fatal(err)
		}
		saved = append(saved, strings.Split(rows, "\n")...)
	}
	return saved
}

func TestAPathReadBeforeTheWriteIsCopiedAsOneReadInItWas(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	path := storetest.Database(t)
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	chat := id.NewChat()
	var tips []id.Entry
	if err := s.Write(ctx, func(tx *store.Tx) (err error) {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "branching", CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		tips, err = branching(ctx, tx, chat, rand.New(rand.NewPCG(7, 11)))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Clean(path)+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, tip := range tips {
		original, read, err := store.ReadOriginal[forkedBody](ctx, s, chat, tip)
		if err != nil {
			t.Fatal(err)
		}
		if last := read[len(read)-1]; last.ID != tip || original.Tip != tip || original.Run != last.Run {
			t.Fatalf("the path read to %s says it ends at %s of %s", tip, original.Tip, original.Run)
		}
		was, is := id.NewChat(), id.NewChat()
		if err := s.Write(ctx, func(tx *store.Tx) error {
			for _, copied := range []id.Chat{was, is} {
				if err := store.InsertChat(ctx, tx, store.Chat{ID: copied, Title: "copied", CreatedAt: time.Now().UTC()}); err != nil {
					return err
				}
			}
			if err := store.CopyPathInOneWrite(ctx, tx, chat, tip, was); err != nil {
				return err
			}
			return store.CopyPath(ctx, tx, original, is)
		}); err != nil {
			t.Fatal(err)
		}
		want, got := forkedRows(t, db, was), forkedRows(t, db, is)
		if len(want) < len(read)+3 || !slices.Equal(got, want) {
			t.Fatalf("a copy of the path to %s is\n%q\nwant\n%q", tip, got, want)
		}
	}

	if _, read, err := store.ReadOriginal[forkedBody](ctx, s, id.NewChat(), tips[0]); err != nil || len(read) != 0 {
		t.Errorf("another chat's entry has a path of %d entries, %v; want none", len(read), err)
	}
}
