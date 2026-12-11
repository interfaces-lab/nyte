package store_test

import (
	"bufio"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type benchBody struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

func openBenchStore(b *testing.B) *store.Store {
	b.Helper()

	s, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() {
		if err := s.Close(); err != nil {
			b.Errorf("close store: %v", err)
		}
	})

	return s
}

func seedChats(b *testing.B, s *store.Store, n int) []id.Chat {
	b.Helper()

	chats := make([]id.Chat, n)
	now := time.Now().UTC()

	if err := s.Write(b.Context(), func(tx *store.Tx) error {
		for i := range chats {
			chats[i] = id.NewChat()
			if err := store.InsertChat(b.Context(), tx, store.Chat{
				ID:        chats[i],
				Title:     "bench",
				Folder:    "/bench",
				CreatedAt: now,
			}); err != nil {
				return err
			}
		}

		return nil
	}); err != nil {
		b.Fatal(err)
	}

	return chats
}

func BenchmarkStoreWriteSingle(b *testing.B) {
	ctx := b.Context()
	s := openBenchStore(b)
	chats := seedChats(b, s, b.N)
	body := benchBody{Role: "user", Text: "hello world, please run the tests"}

	b.ReportAllocs()
	b.ResetTimer()

	for i := range b.N {
		chat := chats[i]
		entry := id.NewEntry()
		run := id.NewRun()

		if err := s.Write(ctx, func(tx *store.Tx) error {
			if _, err := store.Append(ctx, tx, chat, entry, nil, run, body); err != nil {
				return err
			}
			if err := store.MoveHead(ctx, tx, chat, entry); err != nil {
				return err
			}

			return store.AdmitRun(ctx, tx, run, chat, entry)
		}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkStoreWriteConcurrent(b *testing.B) {
	const workers = 16

	ctx := b.Context()
	s := openBenchStore(b)
	chats := seedChats(b, s, b.N)
	body := benchBody{Role: "user", Text: "hello world, please run the tests"}

	var next atomic.Int64
	var firstErr atomic.Pointer[error]

	b.ReportAllocs()
	b.ResetTimer()

	var wg sync.WaitGroup
	wg.Add(workers)

	for range workers {
		go func() {
			defer wg.Done()

			for {
				i := int(next.Add(1) - 1)
				if i >= len(chats) {
					return
				}

				chat := chats[i]
				entry := id.NewEntry()
				run := id.NewRun()

				if err := s.Write(ctx, func(tx *store.Tx) error {
					if _, err := store.Append(ctx, tx, chat, entry, nil, run, body); err != nil {
						return err
					}
					if err := store.MoveHead(ctx, tx, chat, entry); err != nil {
						return err
					}

					return store.AdmitRun(ctx, tx, run, chat, entry)
				}); err != nil {
					firstErr.CompareAndSwap(nil, &err)

					return
				}
			}
		}()
	}

	wg.Wait()

	if errp := firstErr.Load(); errp != nil {
		b.Fatal(*errp)
	}
}

func BenchmarkLongChatOutline(b *testing.B) {
	const (
		totalEntries = 1000
		totalRuns    = 200
		perRun       = totalEntries / totalRuns
	)

	ctx := b.Context()
	s := openBenchStore(b)
	chat := seedChats(b, s, 1)[0]
	payload := strings.Repeat("realistic assistant message content for benchmark ", 82)
	runs := make([]id.Run, 0, totalRuns)
	var tip id.Entry

	if err := s.Write(ctx, func(tx *store.Tx) error {
		var parent *id.Entry

		for range totalRuns {
			run := id.NewRun()
			runs = append(runs, run)
			input := id.NewEntry()

			if _, err := store.Append(ctx, tx, chat, input, parent, run, benchBody{Role: "user", Text: payload}); err != nil {
				return err
			}
			if err := store.AdmitRun(ctx, tx, run, chat, input); err != nil {
				return err
			}
			if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, ""); err != nil {
				return err
			}

			cur := input
			parent = &cur

			for range perRun - 1 {
				entry := id.NewEntry()
				if _, err := store.Append(ctx, tx, chat, entry, parent, run, benchBody{Role: "assistant", Text: payload}); err != nil {
					return err
				}
				nextParent := entry
				parent = &nextParent
			}
		}

		tip = *parent

		return store.MoveHead(ctx, tx, chat, tip)
	}); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for range b.N {
		outline, err := store.Outline(ctx, s, chat, tip)
		if err != nil {
			b.Fatal(err)
		}
		users, err := store.UserOutline(ctx, s, chat)
		if err != nil {
			b.Fatal(err)
		}
		tips, err := store.RunTips(ctx, s, runs)
		if err != nil {
			b.Fatal(err)
		}
		if len(outline) != totalEntries || len(users) != totalRuns || len(tips) != totalRuns {
			b.Fatalf("unexpected sizes: outline=%d users=%d tips=%d", len(outline), len(users), len(tips))
		}
	}
}

func BenchmarkLongChatRows(b *testing.B) {
	const (
		numChats     = 100
		runsPerChat  = 20
		entriesTotal = 50
	)

	ctx := b.Context()
	s := openBenchStore(b)
	chats := seedChats(b, s, numChats)

	if err := s.Write(ctx, func(tx *store.Tx) error {
		for _, chat := range chats {
			var parent *id.Entry
			written := 0

			for r := range runsPerChat {
				run := id.NewRun()
				input := id.NewEntry()

				if _, err := store.Append(ctx, tx, chat, input, parent, run, benchBody{Role: "user", Text: "prompt"}); err != nil {
					return err
				}
				if err := store.AdmitRun(ctx, tx, run, chat, input); err != nil {
					return err
				}
				if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, ""); err != nil {
					return err
				}

				cur := input
				parent = &cur
				written++

				target := (r + 1) * entriesTotal / runsPerChat
				for written < target {
					entry := id.NewEntry()
					if _, err := store.Append(ctx, tx, chat, entry, parent, run, benchBody{Role: "assistant", Text: "reply"}); err != nil {
						return err
					}
					nextParent := entry
					parent = &nextParent
					written++
				}
			}

			if err := store.MoveHead(ctx, tx, chat, *parent); err != nil {
				return err
			}
		}

		return nil
	}); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for range b.N {
		rows, err := store.RootRows(ctx, s, store.Top, numChats)
		if err != nil {
			b.Fatal(err)
		}
		if len(rows) != numChats {
			b.Fatalf("got %d rows, want %d", len(rows), numChats)
		}
	}
}

func BenchmarkStoreAppendStep(b *testing.B) {
	ctx := b.Context()
	s := openBenchStore(b)
	chat := seedChats(b, s, 1)[0]
	run := id.NewRun()
	first := id.NewEntry()

	if err := s.Write(ctx, func(tx *store.Tx) error {
		if _, err := store.Append(ctx, tx, chat, first, nil, run, benchBody{Role: "user", Text: "start"}); err != nil {
			return err
		}
		if err := store.MoveHead(ctx, tx, chat, first); err != nil {
			return err
		}

		return store.AdmitRun(ctx, tx, run, chat, first)
	}); err != nil {
		b.Fatal(err)
	}

	body := benchBody{Role: "assistant", Text: "tool call step output"}
	parent := first

	b.ReportAllocs()
	b.ResetTimer()

	for range b.N {
		entry := id.NewEntry()
		p := parent

		if err := s.Write(ctx, func(tx *store.Tx) error {
			if _, err := store.Append(ctx, tx, chat, entry, &p, run, body); err != nil {
				return err
			}

			return store.MoveHead(ctx, tx, chat, entry)
		}); err != nil {
			b.Fatal(err)
		}

		parent = entry
	}
}

func TestWriteGroupCommitIsolationAndPanicRecovery(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if closeErr := s.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})

	// 1. Single-writer panic must roll back and never wedge subsequent writes or Close.
	aborted := id.NewChat()
	func() {
		defer func() {
			if r := recover(); r != "single-panic" {
				t.Fatalf("got panic %v, want single-panic", r)
			}
		}()

		_ = s.Write(ctx, func(tx *store.Tx) error {
			if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: aborted, Title: "rolled back", CreatedAt: time.Now().UTC()}); insertErr != nil {
				return insertErr
			}
			panic("single-panic")
		})
	}()

	if _, found, getErr := store.GetChat(ctx, s, aborted); getErr != nil || found {
		t.Fatalf("panicked single write was not rolled back: found=%v err=%v", found, getErr)
	}

	// 2. Concurrent group-commit batch: failing and panicking writers roll back cleanly
	// while sibling writers in the same batch commit durably.
	const perKind = 4
	var (
		errIntentional = errors.New("intentional write failure")
		blockerChat    = id.NewChat()
		inBlocker      = make(chan struct{})
		releaseBlocker = make(chan struct{})
		blockerDone    = make(chan error, 1)
	)

	go func() {
		blockerDone <- s.Write(ctx, func(tx *store.Tx) error {
			close(inBlocker)
			<-releaseBlocker
			return store.InsertChat(ctx, tx, store.Chat{ID: blockerChat, Title: "blocker", CreatedAt: time.Now().UTC()})
		})
	}()
	<-inBlocker

	var (
		goodChats  = make([]id.Chat, perKind)
		errChats   = make([]id.Chat, perKind)
		panicChats = make([]id.Chat, perKind)
		goodWatch  = make([]<-chan struct{}, perKind)
		errWatch   = make([]<-chan struct{}, perKind)
		errCh      = make(chan error, perKind)
		panicCh    = make(chan any, perKind)
		goodCh     = make(chan error, perKind)
	)

	for i := range perKind {
		goodChats[i] = id.NewChat()
		errChats[i] = id.NewChat()
		panicChats[i] = id.NewChat()
		var stop func()
		goodWatch[i], stop = s.WatchChat(goodChats[i])
		t.Cleanup(stop)
		errWatch[i], stop = s.WatchChat(errChats[i])
		t.Cleanup(stop)
	}

	var launched sync.WaitGroup
	launched.Add(perKind * 3)

	for i := range perKind {
		go func(chat id.Chat) {
			launched.Done()
			errCh <- s.Write(ctx, func(tx *store.Tx) error {
				if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "fail", CreatedAt: time.Now().UTC()}); insertErr != nil {
					return insertErr
				}
				// Insert an entry with an unsatisfied deferred FK before failing to prove
				// savepoint rollback also clears deferred FK state for sibling writers.
				if _, appendErr := store.Append(ctx, tx, chat, id.NewEntry(), nil, id.NewRun(), benchBody{Role: "user", Text: "orphan"}); appendErr != nil {
					return appendErr
				}
				return errIntentional
			})
		}(errChats[i])

		go func(chat id.Chat) {
			launched.Done()
			defer func() { panicCh <- recover() }()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "panic", CreatedAt: time.Now().UTC()}); insertErr != nil {
					return insertErr
				}
				panic("batch-panic")
			})
		}(panicChats[i])

		go func(chat id.Chat) {
			launched.Done()
			goodCh <- s.Write(ctx, func(tx *store.Tx) error {
				if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "ok", CreatedAt: time.Now().UTC()}); insertErr != nil {
					return insertErr
				}
				entry := id.NewEntry()
				run := id.NewRun()
				if _, appendErr := store.Append(ctx, tx, chat, entry, nil, run, benchBody{Role: "user", Text: "committed"}); appendErr != nil {
					return appendErr
				}
				if moveErr := store.MoveHead(ctx, tx, chat, entry); moveErr != nil {
					return moveErr
				}
				return store.AdmitRun(ctx, tx, run, chat, entry)
			})
		}(goodChats[i])
	}

	launched.Wait()
	close(releaseBlocker)

	if bErr := <-blockerDone; bErr != nil {
		t.Fatalf("blocker write failed: %v", bErr)
	}
	for range perKind {
		if got := <-errCh; !errors.Is(got, errIntentional) {
			t.Errorf("failing writer got %v, want %v", got, errIntentional)
		}
		if got := <-panicCh; got != "batch-panic" {
			t.Errorf("panicking writer got panic %v, want batch-panic", got)
		}
		if got := <-goodCh; got != nil {
			t.Errorf("succeeding writer got error %v", got)
		}
	}

	for i := range perKind {
		if _, found, getErr := store.GetChat(ctx, s, goodChats[i]); getErr != nil || !found {
			t.Errorf("good chat %d missing: found=%v err=%v", i, found, getErr)
		}
		select {
		case <-goodWatch[i]:
		default:
			t.Errorf("good chat %d watcher did not wake", i)
		}
		if _, found, getErr := store.GetChat(ctx, s, errChats[i]); getErr != nil || found {
			t.Errorf("failed chat %d leaked: found=%v err=%v", i, found, getErr)
		}
		select {
		case <-errWatch[i]:
			t.Errorf("failed chat %d watcher woke despite rollback", i)
		default:
		}
		if _, found, getErr := store.GetChat(ctx, s, panicChats[i]); getErr != nil || found {
			t.Errorf("panicked chat %d leaked: found=%v err=%v", i, found, getErr)
		}
	}

	// 3. Canceled context returns immediately without executing fn.
	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	ran := false
	if cErr := s.Write(canceledCtx, func(*store.Tx) error {
		ran = true
		return nil
	}); !errors.Is(cErr, context.Canceled) || ran {
		t.Errorf("canceled Write got err=%v ran=%v, want context.Canceled and ran=false", cErr, ran)
	}

	// 4. Checkpoint coordinates safely with persistent writer connection.
	if ckptErr := s.Checkpoint(ctx); ckptErr != nil {
		t.Fatalf("checkpoint failed: %v", ckptErr)
	}
}

func TestGroupCommitFailedCommitRollsBackWholeBatch(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if closeErr := s.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})

	chatLeader, chatOwnErr, chatBadFK, chatSibling := id.NewChat(), id.NewChat(), id.NewChat(), id.NewChat()
	wLeader, stopLeader := s.WatchChat(chatLeader)
	defer stopLeader()
	wSibling, stopSibling := s.WatchChat(chatSibling)
	defer stopSibling()

	inLeader := make(chan struct{})
	releaseLeader := make(chan struct{})
	leaderDone := make(chan error, 1)
	go func() {
		leaderDone <- s.Write(ctx, func(tx *store.Tx) error {
			if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chatLeader, Title: "leader", CreatedAt: time.Now().UTC()}); insertErr != nil {
				return insertErr
			}
			close(inLeader)
			<-releaseLeader
			return nil
		})
	}()
	<-inLeader

	errOwn := errors.New("writer own error")
	ownErrCh := make(chan error, 1)
	badFKCh := make(chan error, 1)
	siblingCh := make(chan error, 1)

	var queued sync.WaitGroup
	queued.Add(3)
	go func() {
		queued.Done()
		ownErrCh <- s.Write(ctx, func(tx *store.Tx) error {
			if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chatOwnErr, Title: "own-err", CreatedAt: time.Now().UTC()}); insertErr != nil {
				return insertErr
			}
			return errOwn
		})
	}()
	go func() {
		queued.Done()
		badFKCh <- s.Write(ctx, func(tx *store.Tx) error {
			if insertErr := store.InsertChat(ctx, tx, store.Chat{ID: chatBadFK, Title: "bad-fk", CreatedAt: time.Now().UTC()}); insertErr != nil {
				return insertErr
			}
			// Leave an unsatisfied DEFERRABLE INITIALLY DEFERRED FK so outer COMMIT fails.
			_, appendErr := store.Append(ctx, tx, chatBadFK, id.NewEntry(), nil, id.NewRun(), benchBody{Role: "user", Text: "bad"})
			return appendErr
		})
	}()
	go func() {
		queued.Done()
		siblingCh <- s.Write(ctx, func(tx *store.Tx) error {
			return store.InsertChat(ctx, tx, store.Chat{ID: chatSibling, Title: "sibling", CreatedAt: time.Now().UTC()})
		})
	}()

	queued.Wait()
	s.WaitQueued(3)

	// A file deletion can't roll back with the transaction that requested it.
	pruneDone := make(chan error, 1)
	go func() {
		pruneDone <- s.WithSentFiles(ctx, func([]string) error { return nil })
	}()
	s.WaitQueued(4)
	close(releaseLeader)

	if err := <-pruneDone; err != nil {
		t.Errorf("pruning joined a failed commit: %v", err)
	}

	leaderErr := <-leaderDone
	ownErrGot := <-ownErrCh
	badFKErr := <-badFKCh
	siblingErr := <-siblingCh

	if !errors.Is(ownErrGot, errOwn) {
		t.Errorf("failed member got %v, want its own error %v", ownErrGot, errOwn)
	}
	if leaderErr == nil || badFKErr == nil || siblingErr == nil {
		t.Errorf("failed COMMIT must fail every executed member: leader=%v badFK=%v sibling=%v", leaderErr, badFKErr, siblingErr)
	}

	for name, cid := range map[string]id.Chat{"leader": chatLeader, "ownErr": chatOwnErr, "badFK": chatBadFK, "sibling": chatSibling} {
		if _, found, getErr := store.GetChat(ctx, s, cid); getErr != nil || found {
			t.Errorf("%s chat leaked after failed batch COMMIT: found=%v err=%v", name, found, getErr)
		}
	}
	select {
	case <-wLeader:
		t.Error("leader watcher woke despite failed COMMIT")
	default:
	}
	select {
	case <-wSibling:
		t.Error("sibling watcher woke despite failed COMMIT")
	default:
	}

	// Store must stay healthy for subsequent writes after a failed COMMIT.
	after := id.NewChat()
	if afterErr := s.Write(ctx, func(tx *store.Tx) error {
		return store.InsertChat(ctx, tx, store.Chat{ID: after, Title: "after", CreatedAt: time.Now().UTC()})
	}); afterErr != nil {
		t.Fatalf("write after failed batch COMMIT failed: %v", afterErr)
	}
	if _, found, getErr := store.GetChat(ctx, s, after); getErr != nil || !found {
		t.Fatalf("chat written after failed batch missing: found=%v err=%v", found, getErr)
	}
}

func TestGroupCommitConcurrentCancellationStorm(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if closeErr := s.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})

	const workers = 16
	const rounds = 15

	var (
		mu           sync.Mutex
		mustExist    []id.Chat
		mustNotExist []id.Chat
		liveErrs     []error
		wg           sync.WaitGroup
	)

	for w := range workers {
		wg.Go(func() {
			for r := range rounds {
				chat := id.NewChat()
				if w%2 == 0 {
					wErr := s.Write(ctx, func(tx *store.Tx) error {
						return store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "live", CreatedAt: time.Now().UTC()})
					})
					mu.Lock()
					if wErr != nil {
						liveErrs = append(liveErrs, wErr)
					} else {
						mustExist = append(mustExist, chat)
					}
					mu.Unlock()
					continue
				}

				cctx, cancel := context.WithCancel(ctx)
				go func() {
					for range r % 4 {
						runtime.Gosched()
					}
					cancel()
				}()
				wErr := s.Write(cctx, func(tx *store.Tx) error {
					return store.InsertChat(cctx, tx, store.Chat{ID: chat, Title: "cancel", CreatedAt: time.Now().UTC()})
				})
				cancel()

				mu.Lock()
				switch {
				case wErr == nil:
					mustExist = append(mustExist, chat)
				case errors.Is(wErr, context.Canceled):
					mustNotExist = append(mustNotExist, chat)
				default:
					liveErrs = append(liveErrs, fmt.Errorf("canceled worker got unexpected error: %w", wErr))
				}
				mu.Unlock()
			}
		})
	}
	wg.Wait()

	if len(liveErrs) > 0 {
		t.Fatalf("unexpected write errors during cancellation storm (first of %d): %v", len(liveErrs), liveErrs[0])
	}
	for _, cid := range mustExist {
		if _, found, getErr := store.GetChat(ctx, s, cid); getErr != nil || !found {
			t.Errorf("committed chat %s missing: found=%v err=%v", cid, found, getErr)
		}
	}
	for _, cid := range mustNotExist {
		if _, found, getErr := store.GetChat(ctx, s, cid); getErr != nil || found {
			t.Errorf("canceled chat %s leaked to disk: found=%v err=%v", cid, found, getErr)
		}
	}
}

type crashReport struct {
	MustExist    []id.Chat `json:"must_exist"`
	MustNotExist []id.Chat `json:"must_not_exist"`
}

func TestGroupCommitCrashSafetyMidBatch(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		mode string
	}{
		{name: "SIGKILL mid-batch before COMMIT leaves zero uncommitted writes", mode: "mid_batch"},
		{name: "SIGKILL right after Write returns nil keeps committed writes and zero failed siblings", mode: "post_commit"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dbPath := filepath.Join(t.TempDir(), "nyte.db")
			reportPath := filepath.Join(t.TempDir(), "report.json")

			cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestGroupCommitCrashHelper$")
			cmd.Env = append(os.Environ(),
				"NYTE_STORE_CRASH_MODE="+tc.mode,
				"NYTE_STORE_CRASH_DB="+dbPath,
				"NYTE_STORE_CRASH_REPORT="+reportPath,
			)
			stdout, pipeErr := cmd.StdoutPipe()
			if pipeErr != nil {
				t.Fatal(pipeErr)
			}
			var stderr strings.Builder
			cmd.Stderr = &stderr

			if startErr := cmd.Start(); startErr != nil {
				t.Fatal(startErr)
			}

			ready := make(chan string, 1)
			go func() {
				scanner := bufio.NewScanner(stdout)
				for scanner.Scan() {
					line := scanner.Text()
					if line == "READY_TO_KILL" {
						ready <- line
						return
					}
				}
				close(ready)
			}()

			select {
			case line, ok := <-ready:
				if !ok || line != "READY_TO_KILL" {
					_ = cmd.Process.Kill()
					_ = cmd.Wait()
					t.Fatalf("crash helper exited before READY_TO_KILL (stderr: %s)", stderr.String())
				}
			case <-time.After(15 * time.Second):
				_ = cmd.Process.Kill()
				_ = cmd.Wait()
				t.Fatalf("timed out waiting for crash helper READY_TO_KILL (stderr: %s)", stderr.String())
			}

			if killErr := cmd.Process.Kill(); killErr != nil {
				t.Fatalf("SIGKILL crash helper: %v", killErr)
			}
			_ = cmd.Wait()

			raw, readErr := os.ReadFile(reportPath)
			if readErr != nil {
				t.Fatalf("read crash report: %v (stderr: %s)", readErr, stderr.String())
			}
			var rep crashReport
			if unmarshalErr := json.Unmarshal(raw, &rep); unmarshalErr != nil {
				t.Fatalf("unmarshal crash report: %v", unmarshalErr)
			}

			reopened, openErr := store.Open(t.Context(), dbPath)
			if openErr != nil {
				t.Fatalf("reopen store after SIGKILL: %v", openErr)
			}
			t.Cleanup(func() {
				if closeErr := reopened.Close(); closeErr != nil {
					t.Errorf("close reopened store: %v", closeErr)
				}
			})

			for _, cid := range rep.MustExist {
				if _, found, getErr := store.GetChat(t.Context(), reopened, cid); getErr != nil || !found {
					t.Errorf("durable chat %s missing after SIGKILL: found=%v err=%v", cid, found, getErr)
				}
			}
			for _, cid := range rep.MustNotExist {
				if _, found, getErr := store.GetChat(t.Context(), reopened, cid); getErr != nil || found {
					t.Errorf("uncommitted/failed chat %s leaked after SIGKILL: found=%v err=%v", cid, found, getErr)
				}
			}
		})
	}
}

func TestGroupCommitCrashHelper(t *testing.T) {
	t.Parallel()

	mode := os.Getenv("NYTE_STORE_CRASH_MODE")
	if mode == "" {
		return
	}

	dbPath := os.Getenv("NYTE_STORE_CRASH_DB")
	reportPath := os.Getenv("NYTE_STORE_CRASH_REPORT")
	ctx := t.Context()

	s, err := store.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}

	writeReport := func(rep crashReport) {
		data, mErr := json.Marshal(rep)
		if mErr != nil {
			t.Fatal(mErr)
		}
		if wErr := os.WriteFile(reportPath, data, 0o600); wErr != nil {
			t.Fatal(wErr)
		}
	}

	switch mode {
	case "mid_batch":
		chat0, chat1, chat2, chat3 := id.NewChat(), id.NewChat(), id.NewChat(), id.NewChat()
		writeReport(crashReport{MustNotExist: []id.Chat{chat0, chat1, chat2, chat3}})

		inLeader := make(chan struct{})
		releaseLeader := make(chan struct{})
		go func() {
			_ = s.Write(ctx, func(tx *store.Tx) error {
				if insErr := store.InsertChat(ctx, tx, store.Chat{ID: chat0, Title: "c0", CreatedAt: time.Now().UTC()}); insErr != nil {
					return insErr
				}
				close(inLeader)
				<-releaseLeader
				return nil
			})
		}()
		<-inLeader

		var queued sync.WaitGroup
		queued.Add(3)
		go func() {
			queued.Done()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				return store.InsertChat(ctx, tx, store.Chat{ID: chat1, Title: "c1", CreatedAt: time.Now().UTC()})
			})
		}()
		go func() {
			queued.Done()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				_ = store.InsertChat(ctx, tx, store.Chat{ID: chat2, Title: "c2-fail", CreatedAt: time.Now().UTC()})
				return errors.New("intentional")
			})
		}()
		go func() {
			queued.Done()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				if insErr := store.InsertChat(ctx, tx, store.Chat{ID: chat3, Title: "c3-hold", CreatedAt: time.Now().UTC()}); insErr != nil {
					return insErr
				}
				_, _ = fmt.Fprintln(os.Stdout, "READY_TO_KILL")
				select {}
			})
		}()

		queued.Wait()
		s.WaitQueued(3)
		close(releaseLeader)
		select {}

	case "post_commit":
		good := make([]id.Chat, 5)
		bad := make([]id.Chat, 3)
		for i := range good {
			good[i] = id.NewChat()
		}
		for i := range bad {
			bad[i] = id.NewChat()
		}
		writeReport(crashReport{MustExist: good, MustNotExist: bad})

		inLeader := make(chan struct{})
		releaseLeader := make(chan struct{})
		leaderDone := make(chan error, 1)
		go func() {
			leaderDone <- s.Write(ctx, func(tx *store.Tx) error {
				if insErr := store.InsertChat(ctx, tx, store.Chat{ID: good[0], Title: "g0", CreatedAt: time.Now().UTC()}); insErr != nil {
					return insErr
				}
				close(inLeader)
				<-releaseLeader
				return nil
			})
		}()
		<-inLeader

		var wg sync.WaitGroup
		for i := 1; i < len(good); i++ {
			cid := good[i]
			wg.Go(func() {
				if wErr := s.Write(ctx, func(tx *store.Tx) error {
					return store.InsertChat(ctx, tx, store.Chat{ID: cid, Title: "good", CreatedAt: time.Now().UTC()})
				}); wErr != nil {
					t.Errorf("good write %s failed: %v", cid, wErr)
				}
			})
		}
		for i := range 2 {
			cid := bad[i]
			wg.Go(func() {
				_ = s.Write(ctx, func(tx *store.Tx) error {
					_ = store.InsertChat(ctx, tx, store.Chat{ID: cid, Title: "bad-err", CreatedAt: time.Now().UTC()})
					return errors.New("rollback-me")
				})
			})
		}
		wg.Go(func() {
			defer func() { _ = recover() }()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				_ = store.InsertChat(ctx, tx, store.Chat{ID: bad[2], Title: "bad-panic", CreatedAt: time.Now().UTC()})
				panic("rollback-panic")
			})
		})

		s.WaitQueued(7)
		close(releaseLeader)
		if lErr := <-leaderDone; lErr != nil {
			t.Fatalf("leader write failed: %v", lErr)
		}
		wg.Wait()

		// Do NOT call s.Close() or s.Checkpoint() — wait for SIGKILL right after Write returned nil.
		_, _ = fmt.Fprintln(os.Stdout, "READY_TO_KILL")
		select {}
	}
}
