package store_test

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"path/filepath"
	"runtime"
	"runtime/metrics"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// goHeapBudget is the most of the Go heap the budget test may have in use.
// The test's reads and writes keep about 5 MiB in it.
const goHeapBudget = 32 << 20

// sqlitePeakBudget is the most SQLite may hold during the budget test: its
// budget, with a quarter more for what it can't give back at once, such as
// statements running. Readers keeping 32 MB caches each held 280 MiB here.
const sqlitePeakBudget = store.SQLiteBudget * 5 / 4

type budgetBody struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

// seedTranscripts writes chats of long transcripts after a blob as big as
// the part of the file readers map, so that reading the transcripts goes
// through the readers' page caches, as it does in a big database.
func seedTranscripts(ctx context.Context, t *testing.T, s *store.Store, chats, entries int) {
	t.Helper()

	if err := s.Write(ctx, func(tx *store.Tx) error {
		_, err := store.PutBlob(ctx, tx, "mapped", strings.Repeat("m", 64<<20))
		return err
	}); err != nil {
		t.Fatal(err)
	}

	for c := range chats {
		chat := id.NewChat()
		if err := s.Write(ctx, func(tx *store.Tx) error {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: fmt.Sprint("chat ", c), CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			var parent *id.Entry
			run := id.NewRun()
			for e := range entries {
				entry := id.NewEntry()
				body := budgetBody{Role: "assistant", Text: strings.Repeat(fmt.Sprintf("entry %d of chat %d ", e, c), 40+(e*37)%400)}
				if e == 0 {
					body.Role = "user"
				}
				if _, err := store.Append(ctx, tx, chat, entry, parent, run, body); err != nil {
					return err
				}
				if e == 0 {
					if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
						return err
					}
				}
				parent = &entry
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
}

// heapInUse is what the Go heap's spans in use hold, as MemStats.HeapInuse
// says, without stopping the world.
func heapInUse() int64 {
	sample := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}, {Name: "/memory/classes/heap/unused:bytes"}}
	metrics.Read(sample)
	return int64(sample[0].Value.Uint64() + sample[1].Value.Uint64())
}

func TestSQLiteAndTheGoHeapKeepToTheirBudgetsWhileEveryReaderReads(t *testing.T) { //nolint:paralleltest // SQLite's peak is the whole process's, so no other test's store may read beside it.
	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	seedTranscripts(ctx, t, s, 20, 100)

	// What seeding left in the heap isn't the reads'.
	runtime.GC()
	store.ResetSQLitePeak()
	var heapPeak atomic.Int64
	sampled := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(sampled)
		for {
			if now := heapInUse(); now > heapPeak.Load() {
				heapPeak.Store(now)
			}
			select {
			case <-done:
				return
			case <-time.After(5 * time.Millisecond):
			}
		}
	}()

	// Twice as many readers as the pool keeps, each reading every transcript,
	// while transcripts go on growing.
	var reading sync.WaitGroup
	var read atomic.Int64
	for range 2 * s.ReadersKept() {
		reading.Go(func() {
			n, err := s.ReadEveryEntry(ctx)
			if err != nil {
				t.Error(err)
				return
			}
			read.Add(n)
		})
	}
	// Maintenance runs beside them, on the writer.
	writing := make(chan struct{})
	go func() {
		defer close(writing)
		seedGrowth(ctx, t, s)
		if err := s.WithSentFiles(ctx, func([]string) error { return nil }); err != nil {
			t.Error(err)
		}
		if err := s.Checkpoint(ctx); err != nil {
			t.Error(err)
		}
	}()
	reading.Wait()
	<-writing
	close(done)
	<-sampled

	sqlite := store.ReadSQLiteMemory()
	t.Logf("read %d MiB; SQLite peaked at %d MiB of its %d MiB budget; the Go heap at %d MiB; %d connections",
		read.Load()>>20, sqlite.Peak>>20, sqlite.Limit>>20, heapPeak.Load()>>20, s.Connections())

	if sqlite.Peak > sqlitePeakBudget {
		t.Errorf("SQLite held %d MiB at its peak, over the %d MiB this test allows. Its page caches grew past the budget: "+
			"check the cache_size of the writer and the readers and the readers the pool keeps in store/store.go, "+
			"and that SQLiteBudget in store/memory.go is set and counted", sqlite.Peak>>20, sqlitePeakBudget>>20)
	}
	if sqlite.Limit != store.SQLiteBudget {
		t.Errorf("SQLite keeps to %d bytes, want store.SQLiteBudget, %d: budgetSQLite in store/memory.go has to set it before the first connection opens", sqlite.Limit, store.SQLiteBudget)
	}
	if heap := heapPeak.Load(); heap > goHeapBudget {
		t.Errorf("the Go heap had %d MiB in use at its peak, over the %d MiB budget: something holds what it read; read a heap profile of this test with -memprofile", heap>>20, goHeapBudget>>20)
	}
}

// seedGrowth appends to a transcript of its own while the readers read, so
// they read across commits.
func seedGrowth(ctx context.Context, t *testing.T, s *store.Store) {
	t.Helper()

	chat, run := id.NewChat(), id.NewRun()
	var parent *id.Entry
	for e := range 50 {
		if err := s.Write(ctx, func(tx *store.Tx) error {
			entry := id.NewEntry()
			if e == 0 {
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "growing", CreatedAt: time.Now().UTC()}); err != nil {
					return err
				}
			}
			if _, err := store.Append(ctx, tx, chat, entry, parent, run, budgetBody{Role: "user", Text: strings.Repeat("more ", 400)}); err != nil {
				return err
			}
			if e == 0 {
				if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
					return err
				}
			}
			parent = &entry
			return nil
		}); err != nil {
			t.Error(err)
			return
		}
	}
}

func TestEveryConnectionHasTheCacheAndTheProcessTheBudgetTheyAreGiven(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	writer, reader, err := s.Pragma(ctx, "cache_size")
	if err != nil {
		t.Fatal(err)
	}

	// A burst of reads opens a reader for each; once it's over, the pool
	// keeps the readers it says it keeps.
	var burst sync.WaitGroup
	for range 3 * s.ReadersKept() {
		burst.Go(func() {
			if _, err := s.ReadEveryEntry(ctx); err != nil {
				t.Error(err)
			}
		})
	}
	burst.Wait()
	if kept := s.Connections() - 1; kept > s.ReadersKept() {
		t.Errorf("after a burst of %d reads the pool keeps %d readers open, past the %d readersKept in store/store.go says: Read's readers and database/sql's idle ones have to add up to it", 3*s.ReadersKept(), kept, s.ReadersKept())
	}

	limit := store.ReadSQLiteMemory().Limit
	kept := int64(s.Connections() - 1)
	caches := -1024 * (writer + kept*reader)
	if writer >= 0 || reader >= 0 {
		t.Errorf("the writer's cache_size is %d and a reader's %d, want both in KiB, negative, so a page size can't change what they hold", writer, reader)
	}
	if limit != store.SQLiteBudget {
		t.Errorf("SQLite keeps to %d bytes, want store.SQLiteBudget, %d: budgetSQLite in store/memory.go sets it", limit, store.SQLiteBudget)
	}
	if caches > limit {
		t.Errorf("the writer's cache (%d KiB) and the %d readers the pool keeps open (%d KiB each) may hold %d MiB, over SQLiteBudget's %d MiB: "+
			"lower writerCache or readerCache in store/store.go, keep fewer readers, or raise SQLiteBudget in store/memory.go knowing the allocator takes twice it",
			-writer, kept, -reader, caches>>20, limit>>20)
	}
	if used := store.ReadSQLiteMemory().Used; used <= 0 {
		t.Errorf("SQLite says it holds %d bytes with a store open: it isn't counting its memory, so it keeps to no budget; budgetSQLite in store/memory.go turns counting on", used)
	}
}

func TestTheWriterSyncsItsCheckpointsAndBoundsItsLog(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	for pragma, want := range map[string]int64{"synchronous": 2, "checkpoint_fullfsync": 1, "journal_size_limit": 64 << 20} {
		if got, _, err := s.Pragma(ctx, pragma); err != nil || got != want {
			t.Errorf("the writer's %s is %d, %v; want %d: writerLog in store/store.go sets it. synchronous FULL with checkpoint_fullfsync keeps a checkpoint a power cut interrupts from damaging the database on macOS, and journal_size_limit keeps the write-ahead log from staying as big as its biggest write", pragma, got, err, want)
		}
	}
}

func TestReadingABigChatInOrderSortsOnlyItsIDs(t *testing.T) { //nolint:paralleltest // SQLite's peak is the whole process's, so no other test's store may read beside it.
	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	// Tool results as big as the owner's biggest, 300 KB each.
	chat, run := id.NewChat(), id.NewRun()
	var head *id.Entry
	if err := s.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "big", CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		for e := range 40 {
			entry := id.NewEntry()
			if _, err := store.Append(ctx, tx, chat, entry, head, run, budgetBody{Role: "tool", Text: strings.Repeat(strconv.Itoa(e), 300<<10)}); err != nil {
				return err
			}
			if e == 0 {
				if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
					return err
				}
			}
			head = &entry
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	for name, read := range map[string]func(*store.Snapshot) (int, error){
		"EntriesAfter": func(from *store.Snapshot) (int, error) {
			read, err := store.EntriesAfter[budgetBody](ctx, from, chat, 0)
			return len(read), err
		},
		"Path": func(from *store.Snapshot) (int, error) {
			read, err := store.Path[budgetBody](ctx, from, chat, *head)
			return len(read), err
		},
	} {
		store.ResetSQLitePeak()
		before := store.ReadSQLiteMemory().Used
		var n int
		if err := s.Read(ctx, func(from *store.Snapshot) (err error) { n, err = read(from); return err }); err != nil {
			t.Fatal(err)
		}
		if sorted := store.ReadSQLiteMemory().Peak - before; n != 40 || sorted > 4<<20 {
			t.Errorf("%s read %d of 40 entries of 300 KB, and SQLite held %d KiB more while it did: a query that sorts whole entries holds them all in memory past SQLiteBudget; sort the IDs in a subquery with LIMIT -1 in store/queries.sql and join the rows after", name, n, sorted>>10)
		}
	}
}

// readTools presents every tool as a read, so a test needs no real tools.
type readTools struct{}

func (readTools) Present(string) (chats.ToolView, bool) {
	return chats.ToolView{Kind: chats.ToolRead, Title: "Read", Subject: "path"}, true
}

// seedToolTurns writes a chat of turns turns, each a message, results
// tool calls whose results are cut at 64 KiB, as reads of big files are,
// and an answer.
func seedToolTurns(ctx context.Context, t *testing.T, s *store.Store, turns, results int) id.Chat {
	t.Helper()

	chat := id.NewChat()
	if err := s.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "reads", CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		var tip *id.Entry
		var run id.Run
		add := func(m chats.Message) error {
			entry := id.NewEntry()
			if _, err := store.Append(ctx, tx, chat, entry, tip, run, m); err != nil {
				return err
			}
			if m.Role == chats.RoleUser {
				if err := store.AdmitRun(ctx, tx, run, chat, entry); err != nil {
					return err
				}
			}
			tip = &entry
			return nil
		}
		output := strings.Repeat("a line of the file read. ", 64<<10/25)
		for range turns {
			run = id.NewRun()
			if err := add(chats.Message{Role: chats.RoleUser, Parts: []chats.Part{{Type: chats.PartText, Text: "read the files"}}}); err != nil {
				return err
			}
			for i := range results {
				call := fmt.Sprint("call", i)
				if err := add(chats.Message{Role: chats.RoleAssistant, Parts: []chats.Part{{Type: chats.PartToolCall, ID: call, Name: "read"}}}); err != nil {
					return err
				}
				if err := add(chats.Message{Role: chats.RoleTool, Parts: []chats.Part{{Type: chats.PartText, Text: output}}, Call: call, Name: "read", Outcome: chats.OutcomeOK}); err != nil {
					return err
				}
			}
			if err := add(chats.Message{Role: chats.RoleAssistant, Parts: []chats.Part{{Type: chats.PartText, Text: "Read them."}}}); err != nil {
				return err
			}
			if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", ""); err != nil {
				return err
			}
		}
		return store.MoveHead(ctx, tx, chat, *tip)
	}); err != nil {
		t.Fatal(err)
	}
	return chat
}

// idleWatches is how many watches of open chats a client keeps while they
// aren't shown: the desktop's warm set keeps up to 16.
const idleWatches = 16

// idleWatchBudget is the most of the Go heap an idle turns.watch may hold:
// the page it sent and the state it patches the next from. A page of a
// chat whose turns each read 20 files of 64 KiB holds about 500 KiB.
const idleWatchBudget = 1 << 20

func TestIdleWatchesOfChatsThatReadBigFilesKeepToTheirBudget(t *testing.T) { //nolint:paralleltest // It measures the heap, which other tests would grow.
	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	// Two chats, each read 10 MiB of files in eight turns.
	read := []id.Chat{seedToolTurns(ctx, t, s, 8, 20), seedToolTurns(ctx, t, s, 8, 20)}
	service := chats.New(s, nil, "", nil, nil)
	service.Present(readTools{})
	registry := api.NewRegistry(service.Methods()...)

	runtime.GC()
	before := heapInUse()
	following, stop := context.WithCancel(ctx)
	ended := make(chan *api.Error, idleWatches)
	sent := make(chan struct{}, idleWatches)
	for i := range idleWatches {
		go func() {
			_, failed := registry.Call(following, api.Owner{}, "turns.watch", jsontext.Value(fmt.Sprintf(`{"chat":%q}`, read[i%len(read)])), func(jsontext.Value) error {
				sent <- struct{}{}
				return nil
			})
			ended <- failed
		}()
		select {
		case <-sent:
		case failed := <-ended:
			stop()
			t.Fatalf("turns.watch failed: %v", failed)
		}
	}
	runtime.GC()
	held := heapInUse() - before
	stop()
	for range idleWatches {
		if failed := <-ended; failed != nil && failed.Code != api.CodeCanceled {
			t.Errorf("turns.watch ended with %v", failed)
		}
	}

	t.Logf("%d idle turns.watch of chats that read 10 MiB each hold %d KiB of the Go heap, %d KiB each", idleWatches, held>>10, held/idleWatches>>10)
	if held > idleWatches*idleWatchBudget {
		t.Errorf("%d idle turns.watch hold %d KiB of the Go heap, %d KiB each, over the %d KiB a watch may: something a watch keeps holds what it read whole, such as a clipped text that still points into the body it was cut from (clip in chats/turns.go)",
			idleWatches, held>>10, held/idleWatches>>10, idleWatchBudget>>10)
	}
}
