package store_test

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type message struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

func TestWriteGroupCommitIsolationAndPanicRecovery(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("close store: %v", err)
		}
	})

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

	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	ran := false
	if err := s.Write(canceledCtx, func(*store.Tx) error {
		ran = true
		return nil
	}); !errors.Is(err, context.Canceled) || ran {
		t.Errorf("canceled Write got err=%v ran=%v, want context.Canceled and ran=false", err, ran)
	}

	if err := s.Checkpoint(ctx); err != nil {
		t.Fatalf("checkpoint failed: %v", err)
	}
}

func TestGroupCommitFailedCommitRollsBackWholeBatch(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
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

	checkpointed := make(chan error, 1)
	go func() {
		checkpointed <- s.Checkpoint(ctx)
	}()
	s.WaitQueued(4)
	close(releaseLeader)

	if err := <-checkpointed; err != nil {
		t.Errorf("a checkpoint joined a failed commit: %v", err)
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
	s, err := store.Open(ctx, storetest.Database(t))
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
