package store_test

import (
	"context"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	benchRoots    = 4000
	benchChildren = 400
	benchTurns    = 600
	benchPage     = 101
)

type benchPart struct {
	Type string `json:"type"`
	Text string `json:"text,omitzero"`
	Path string `json:"path,omitzero"`
	Name string `json:"name,omitzero"`
	Mime string `json:"mime,omitzero"`
	Size int64  `json:"size,omitzero"`
}

type benchMessage struct {
	Role    string      `json:"role"`
	Parts   []benchPart `json:"parts"`
	Outcome string      `json:"outcome,omitzero"`
}

// benchSeed is a store the size of a year's use: many small chats, and one
// long one whose tool results carry most of its bytes.
type benchSeed struct {
	*store.Store
	big      id.Chat
	parent   id.Chat
	tip      id.Entry
	run      id.Run
	middle   store.Sequence
	deep     store.Mark
	results  []id.Entry
	oldest   string
	newest   string
	children []id.Chat
}

func seedBench(ctx context.Context, b *testing.B) *benchSeed {
	b.Helper()

	s, err := store.Open(ctx, storetest.Database(b))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = s.Close() })
	seed := &benchSeed{Store: s}

	output := strings.Repeat("a line of the file that was read, with \"quotes\" in it.\n", 80)
	turn := func(tx *store.Tx, chat id.Chat, head *id.Entry, n, calls int) (*id.Entry, id.Run, error) {
		run := id.NewRun()
		add := func(m benchMessage) error {
			entry := id.NewEntry()
			if _, err := store.Append(ctx, tx, chat, entry, head, run, m); err != nil {
				return err
			}
			if m.Role == "user" {
				if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
					return err
				}
			}
			if m.Role == "tool" {
				seed.results = append(seed.results, entry)
			}
			head = &entry
			return nil
		}
		ask := benchMessage{Role: "user", Parts: []benchPart{{Type: "text", Text: strings.Repeat("please change this. ", 10)}}}
		if n%20 == 0 {
			path := fmt.Sprintf("/uploads/%s/%d.png", chat, n)
			if seed.oldest == "" {
				seed.oldest = path
			}
			seed.newest = path
			ask.Parts = append(ask.Parts, benchPart{Type: "file", Path: path, Name: "shot.png", Mime: "image/png", Size: 1 << 20})
		}
		if err := add(ask); err != nil {
			return nil, run, err
		}
		for range calls {
			if err := add(benchMessage{Role: "assistant", Parts: []benchPart{{Type: "tool_call", Name: "read"}}}); err != nil {
				return nil, run, err
			}
			if err := add(benchMessage{Role: "tool", Outcome: "ok", Parts: []benchPart{{Type: "text", Text: output}}}); err != nil {
				return nil, run, err
			}
		}
		if err := add(benchMessage{Role: "assistant", Parts: []benchPart{{Type: "text", Text: strings.Repeat("Changed it. ", 40)}}}); err != nil {
			return nil, run, err
		}
		made := store.Run{ID: run, Chat: chat}
		if _, err := store.AddRunUsage(ctx, tx, made, store.Usage{Input: 1200, Output: 300, Cost: 0.01}); err != nil {
			return nil, run, err
		}
		return head, run, store.SetRunStatus(ctx, tx, made, store.RunCompleted, "", "")
	}
	write := func(fn func(*store.Tx) error) {
		b.Helper()
		if err := s.Write(ctx, fn); err != nil {
			b.Fatal(err)
		}
	}
	chat := func(n int, parent *store.Parent) (made id.Chat, run id.Run) {
		made = id.NewChat()
		write(func(tx *store.Tx) error {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: made, Title: fmt.Sprintf("Fix the flaky test %d", n), Folder: fmt.Sprintf("/code/project-%d", n%40), Parent: parent, CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			head, ran, err := turn(tx, made, nil, n+1, 2)
			if err != nil {
				return err
			}
			run = ran
			if err := store.MoveHead(ctx, tx, made, *head); err != nil {
				return err
			}
			if n%4 == 3 && parent == nil {
				return store.SetArchived(ctx, tx, made, true)
			}
			return nil
		})
		return made, run
	}

	for n := range benchRoots {
		made, run := chat(n, nil)
		seed.parent, seed.run = made, run
		if n == benchRoots/10 {
			at, _ := s.ChatSequence(made)
			seed.deep = store.Mark{Sequence: at, Chat: made}
		}
	}
	for n := range benchChildren {
		made, _ := chat(n, &store.Parent{Chat: seed.parent, Run: seed.run, Call: "call"})
		seed.children = append(seed.children, made)
	}

	seed.big, seed.oldest, seed.results = id.NewChat(), "", nil
	write(func(tx *store.Tx) error {
		return store.InsertChat(ctx, tx, store.Chat{ID: seed.big, Title: "The long one", Folder: "/code/project-1", CreatedAt: time.Now().UTC()})
	})
	var head *id.Entry
	for n := range benchTurns {
		write(func(tx *store.Tx) (err error) {
			if head, seed.run, err = turn(tx, seed.big, head, n, 8); err != nil {
				return err
			}
			return store.MoveHead(ctx, tx, seed.big, *head)
		})
		if n == benchTurns-3 {
			seed.middle, _ = s.ChatSequence(seed.big)
		}
	}
	seed.tip = *head
	if err := s.Checkpoint(ctx); err != nil {
		b.Fatal(err)
	}
	return seed
}

// BenchmarkStore times what the API asks of the store, decoding included:
//
//	sh scripts/vt.sh go test -run '^$' -bench Store -benchmem ./store/
func BenchmarkStore(b *testing.B) {
	ctx := b.Context()
	s := seedBench(ctx, b)
	now := time.Now()

	reads := []struct {
		name string
		read func(store.Reader) (int, error)
	}{
		{"GetChat", func(from store.Reader) (int, error) {
			_, found, err := store.GetChat(ctx, from, s.big)
			return count(found), err
		}},
		{"RootRows/first", func(from store.Reader) (int, error) { return size(store.RootRows(ctx, from, store.Top, benchPage)) }},
		{"RootRows/deep", func(from store.Reader) (int, error) { return size(store.RootRows(ctx, from, s.deep, benchPage)) }},
		{"RootRows/search", func(from store.Reader) (int, error) {
			return size(store.RootRows(ctx, from, store.Mark{Query: "test 17", Sequence: store.Top.Sequence}, benchPage))
		}},
		{"ChildRows", func(from store.Reader) (int, error) {
			return size(store.ChildRows(ctx, from, s.parent, store.Top, benchPage))
		}},
		{"RowsByID/one", func(from store.Reader) (int, error) { return size(store.RowsByID(ctx, from, []id.Chat{s.big})) }},
		{"BusyFolders", func(from store.Reader) (int, error) { n, err := store.BusyFolders(ctx, from); return len(n) + 1, err }},
		{"ChatsByFolder/unheld", func(from store.Reader) (int, error) {
			n, err := store.CountChatsByFolder(ctx, from)
			return len(n), err
		}},
		{"ChatsByFolder/held", func(store.Reader) (int, error) { n, err := s.ChatsByFolder(ctx); return len(n), err }},
		{"OutlineTail/unheld", func(from store.Reader) (int, error) {
			path, _, err := store.ReadOutlineTail(ctx, from, s.big, s.tip, 20)
			return len(path), err
		}},
		{"Outline/unheld", func(from store.Reader) (int, error) {
			path, _, err := store.ReadOutlineTail(ctx, from, s.big, s.tip, math.MaxInt)
			return len(path), err
		}},
		{"Outline/held", func(from store.Reader) (int, error) { return size(store.Outline(ctx, from, s.big, s.tip)) }},
		{"OutlineTail/held", func(from store.Reader) (int, error) {
			path, _, err := store.OutlineTail(ctx, from, s.big, s.tip, 20)
			return len(path), err
		}},
		{"ChatOutline", func(from store.Reader) (int, error) { return size(store.ChatOutline(ctx, from, s.big)) }},
		{"Path", func(from store.Reader) (int, error) {
			return size(store.Path[benchMessage](ctx, from, s.big, s.tip))
		}},
		{"EntriesAfter", func(from store.Reader) (int, error) {
			return size(store.EntriesAfter[benchMessage](ctx, from, s.big, s.middle))
		}},
		{"EntriesByID", func(from store.Reader) (int, error) {
			return size(store.EntriesByID[benchMessage](ctx, from, s.big, s.results[:100]))
		}},
		{"Outcomes", func(from store.Reader) (int, error) {
			n, err := store.Outcomes(ctx, from, s.big, s.results[:100])
			return len(n), err
		}},
		{"RunEntries", func(from store.Reader) (int, error) {
			return size(store.RunEntries[benchMessage](ctx, from, s.run))
		}},
		{"AttachedFile/newest", func(from store.Reader) (int, error) {
			_, found, err := store.AttachedFile(ctx, from, s.big, s.newest)
			return count(found), err
		}},
		{"AttachedFile/oldest", func(from store.Reader) (int, error) {
			_, found, err := store.AttachedFile(ctx, from, s.big, s.oldest)
			return count(found), err
		}},
		{"Subtree", func(from store.Reader) (int, error) { return size(store.Subtree(ctx, from, s.parent)) }},
		{"FirstSpent", func(from store.Reader) (int, error) {
			_, found, err := store.FirstSpent(ctx, from)
			return count(found), err
		}},
		{"Spending", func(from store.Reader) (int, error) {
			return size(store.Spending(ctx, from, now.AddDate(0, -1, 0), now.AddDate(0, 0, 1)))
		}},
		{"SentFiles", func(from store.Reader) (int, error) { return size(store.SentFiles(ctx, from)) }},
		{"SnapshotRoots", func(from store.Reader) (int, error) {
			n, err := store.SnapshotRoots(ctx, from, now.AddDate(0, -1, 0))
			return len(n) + 1, err
		}},
	}
	for _, bench := range reads {
		b.Run("read/"+bench.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if n, err := bench.read(s.Store); err != nil || n == 0 {
					b.Fatalf("read %d rows, %v", n, err)
				}
			}
		})
	}

	b.Run("read/Snapshot", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if err := s.Read(ctx, func(from *store.Snapshot) error {
				_, _, err := store.GetChat(ctx, from, s.big)
				return err
			}); err != nil {
				b.Fatal(err)
			}
		}
	})

	step := func() error {
		return s.Write(ctx, func(tx *store.Tx) error {
			entry := id.NewEntry()
			if _, err := store.Append(ctx, tx, s.big, entry, &s.tip, s.run, benchMessage{Role: "assistant", Parts: []benchPart{{Type: "text", Text: "Working on it."}}}); err != nil {
				return err
			}
			return store.MoveHead(ctx, tx, s.big, entry)
		})
	}
	b.Run("write/Append", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if err := step(); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("write/AppendParallel", func(b *testing.B) {
		b.ReportAllocs()
		b.SetParallelism(4)
		b.RunParallel(func(p *testing.PB) {
			for p.Next() {
				if err := step(); err != nil {
					b.Error(err)
				}
			}
		})
	})
}

func count(found bool) int {
	if found {
		return 1
	}
	return 0
}

func size[T any](rows []T, err error) (int, error) { return len(rows), err }
