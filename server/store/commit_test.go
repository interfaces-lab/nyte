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
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type message struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

func TestWriteGroupCommitIsolationAndPanicRecovery(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("close store: %v", err)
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
			if err := store.InsertChat(ctx, tx, store.Chat{ID: aborted, Title: "rolled back", CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			panic("single-panic")
		})
	}()

	if _, found, err := store.GetChat(ctx, s, aborted); err != nil || found {
		t.Fatalf("panicked single write was not rolled back: found=%v err=%v", found, err)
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
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "fail", CreatedAt: time.Now().UTC()}); err != nil {
					return err
				}
				// Insert an entry with an unsatisfied deferred FK before failing to prove
				// savepoint rollback also clears deferred FK state for sibling writers.
				if _, err := store.Append(ctx, tx, chat, id.NewEntry(), nil, id.NewRun(), message{Role: "user", Text: "orphan"}); err != nil {
					return err
				}
				return errIntentional
			})
		}(errChats[i])

		go func(chat id.Chat) {
			launched.Done()
			defer func() { panicCh <- recover() }()
			_ = s.Write(ctx, func(tx *store.Tx) error {
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "panic", CreatedAt: time.Now().UTC()}); err != nil {
					return err
				}
				panic("batch-panic")
			})
		}(panicChats[i])

		go func(chat id.Chat) {
			launched.Done()
			goodCh <- s.Write(ctx, func(tx *store.Tx) error {
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "ok", CreatedAt: time.Now().UTC()}); err != nil {
					return err
				}
				entry := id.NewEntry()
				run := id.NewRun()
				if _, err := store.Append(ctx, tx, chat, entry, nil, run, message{Role: "user", Text: "committed"}); err != nil {
					return err
				}
				if err := store.MoveHead(ctx, tx, chat, entry); err != nil {
					return err
				}
				return store.AdmitRun(ctx, tx, run, chat, entry)
			})
		}(goodChats[i])
	}

	launched.Wait()
	close(releaseBlocker)

	if err := <-blockerDone; err != nil {
		t.Fatalf("blocker write failed: %v", err)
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
		if _, found, err := store.GetChat(ctx, s, goodChats[i]); err != nil || !found {
			t.Errorf("good chat %d missing: found=%v err=%v", i, found, err)
		}
		select {
		case <-goodWatch[i]:
		default:
			t.Errorf("good chat %d watcher did not wake", i)
		}
		if _, found, err := store.GetChat(ctx, s, errChats[i]); err != nil || found {
			t.Errorf("failed chat %d leaked: found=%v err=%v", i, found, err)
		}
		select {
		case <-errWatch[i]:
			t.Errorf("failed chat %d watcher woke despite rollback", i)
		default:
		}
		if _, found, err := store.GetChat(ctx, s, panicChats[i]); err != nil || found {
			t.Errorf("panicked chat %d leaked: found=%v err=%v", i, found, err)
		}
	}

	// 3. Canceled context returns immediately without executing fn.
	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	ran := false
	if err := s.Write(canceledCtx, func(*store.Tx) error {
		ran = true
		return nil
	}); !errors.Is(err, context.Canceled) || ran {
		t.Errorf("canceled Write got err=%v ran=%v, want context.Canceled and ran=false", err, ran)
	}

	// 4. Checkpoint coordinates safely with persistent writer connection.
	if err := s.Checkpoint(ctx); err != nil {
		t.Fatalf("checkpoint failed: %v", err)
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
		if err := s.Close(); err != nil {
			t.Errorf("close store: %v", err)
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
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chatLeader, Title: "leader", CreatedAt: time.Now().UTC()}); err != nil {
				return err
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
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chatOwnErr, Title: "own-err", CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			return errOwn
		})
	}()
	go func() {
		queued.Done()
		badFKCh <- s.Write(ctx, func(tx *store.Tx) error {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chatBadFK, Title: "bad-fk", CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
			// Leave an unsatisfied DEFERRABLE INITIALLY DEFERRED FK so outer COMMIT fails.
			_, appendErr := store.Append(ctx, tx, chatBadFK, id.NewEntry(), nil, id.NewRun(), message{Role: "user", Text: "bad"})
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
		if _, found, err := store.GetChat(ctx, s, cid); err != nil || found {
			t.Errorf("%s chat leaked after failed batch COMMIT: found=%v err=%v", name, found, err)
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
	if err := s.Write(ctx, func(tx *store.Tx) error {
		return store.InsertChat(ctx, tx, store.Chat{ID: after, Title: "after", CreatedAt: time.Now().UTC()})
	}); err != nil {
		t.Fatalf("write after failed batch COMMIT failed: %v", err)
	}
	if _, found, err := store.GetChat(ctx, s, after); err != nil || !found {
		t.Fatalf("chat written after failed batch missing: found=%v err=%v", found, err)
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
		if err := s.Close(); err != nil {
			t.Errorf("close store: %v", err)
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
					err := s.Write(ctx, func(tx *store.Tx) error {
						return store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "live", CreatedAt: time.Now().UTC()})
					})
					mu.Lock()
					if err != nil {
						liveErrs = append(liveErrs, err)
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
		if _, found, err := store.GetChat(ctx, s, cid); err != nil || !found {
			t.Errorf("committed chat %s missing: found=%v err=%v", cid, found, err)
		}
	}
	for _, cid := range mustNotExist {
		if _, found, err := store.GetChat(ctx, s, cid); err != nil || found {
			t.Errorf("canceled chat %s leaked to disk: found=%v err=%v", cid, found, err)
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
			stdout, err := cmd.StdoutPipe()
			if err != nil {
				t.Fatal(err)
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
		data, err := json.Marshal(rep)
		if err != nil {
			t.Fatal(err)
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
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat0, Title: "c0", CreatedAt: time.Now().UTC()}); err != nil {
					return err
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
				if err := store.InsertChat(ctx, tx, store.Chat{ID: chat3, Title: "c3-hold", CreatedAt: time.Now().UTC()}); err != nil {
					return err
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
				if err := store.InsertChat(ctx, tx, store.Chat{ID: good[0], Title: "g0", CreatedAt: time.Now().UTC()}); err != nil {
					return err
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
				if err := s.Write(ctx, func(tx *store.Tx) error {
					return store.InsertChat(ctx, tx, store.Chat{ID: cid, Title: "good", CreatedAt: time.Now().UTC()})
				}); err != nil {
					t.Errorf("good write %s failed: %v", cid, err)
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
		if err := <-leaderDone; err != nil {
			t.Fatalf("leader write failed: %v", err)
		}
		wg.Wait()

		// Do NOT call s.Close() or s.Checkpoint() — wait for SIGKILL right after Write returned nil.
		_, _ = fmt.Fprintln(os.Stdout, "READY_TO_KILL")
		select {}
	}
}
