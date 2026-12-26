package store_test

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type outlinedBody struct {
	Role string `json:"role"`
}

func openOutlined(t *testing.T, chats ...id.Chat) *store.Store {
	t.Helper()

	s, err := store.Open(t.Context(), storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if err := s.Write(t.Context(), func(tx *store.Tx) error {
		for _, chat := range chats {
			if err := store.InsertChat(t.Context(), tx, store.Chat{ID: chat, Title: "outlined", CreatedAt: time.Now().UTC()}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return s
}

// ranTurn adds a completed run of a message with the ID given and steps after it.
func ranTurn(ctx context.Context, tx *store.Tx, chat id.Chat, message id.Entry, parent *id.Entry, steps int) (store.Run, []id.Entry, error) {
	run := store.Run{ID: id.NewRun(), Chat: chat}
	added := []id.Entry{message}
	if _, err := store.Append(ctx, tx, chat, message, parent, run.ID, outlinedBody{Role: "user"}); err != nil {
		return run, nil, err
	}
	if err := store.AdmitRun(ctx, tx, run.ID, chat, message); err != nil {
		return run, nil, err
	}
	for step := range steps {
		entry := id.NewEntry()
		role := []string{"assistant", "tool", "compaction"}[step%3]
		if _, err := store.Append(ctx, tx, chat, entry, &added[len(added)-1], run.ID, outlinedBody{Role: role}); err != nil {
			return run, nil, err
		}
		added = append(added, entry)
	}
	return run, added, errors.Join(store.SetRunStatus(ctx, tx, run, store.RunCompleted, "", ""), store.MoveHead(ctx, tx, chat, added[len(added)-1]))
}

func sameOutline(a, b []store.Outlined) bool {
	return slices.EqualFunc(a, b, func(a, b store.Outlined) bool {
		return a.ID == b.ID && a.Run == b.Run && a.Number == b.Number && a.Role == b.Role &&
			(a.Parent == nil) == (b.Parent == nil) && (a.Parent == nil || *a.Parent == *b.Parent)
	})
}

// checkOutline compares the outline found through memory with the one SQLite
// reads, as one reader sees both.
func checkOutline(ctx context.Context, from store.Reader, chat id.Chat, tip id.Entry, maxTurns int) error {
	got, more, err := store.OutlineTail(ctx, from, chat, tip, maxTurns)
	if err != nil {
		return err
	}
	want, wantMore, err := store.ReadOutlineTail(ctx, from, chat, tip, maxTurns)
	if err != nil {
		return err
	}
	if more != wantMore || !sameOutline(got, want) {
		return fmt.Errorf("the last %d turns to %s are %d entries, more %v; SQLite reads %d, more %v", maxTurns, tip, len(got), more, len(want), wantMore)
	}
	return nil
}

func TestAHeldOutlineIsWhatSQLiteReadsWhateverWasWritten(t *testing.T) {
	t.Parallel()

	for seed := range uint64(8) {
		t.Run(fmt.Sprint("seed ", seed), func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			random := rand.New(rand.NewPCG(seed, 1))
			chat := id.NewChat()
			s := openOutlined(t, chat)
			aborted := errors.New("aborted")

			var entries []id.Entry
			var last store.Run
			var lastAdded []id.Entry
			var reused *id.Entry
			found := 0
			turns := func() int { return []int{1, 2, 3, math.MaxInt}[random.IntN(4)] }
			for step := range 80 {
				message := id.NewEntry()
				if reused != nil {
					message, reused = *reused, nil
				}
				var parent *id.Entry
				if len(entries) > 0 && random.IntN(12) > 0 {
					parent = new(entries[len(entries)-1-random.IntN(min(len(entries), 1+random.IntN(20)))])
				}

				var run store.Run
				var added []id.Entry
				err := s.Write(ctx, func(tx *store.Tx) (err error) {
					takeBack := lastAdded != nil && random.IntN(4) == 0
					if takeBack {
						if err := store.TakeBack(ctx, tx, last, nil, nil); err != nil {
							return err
						}
						// Its message is sent again, elsewhere, before the write is over.
						message = lastAdded[0]
						left := entries[:len(entries)-len(lastAdded)]
						if parent = nil; len(left) > 0 {
							parent = &left[random.IntN(len(left))]
						}
					}
					if run, added, err = ranTurn(ctx, tx, chat, message, parent, random.IntN(6)); err != nil {
						return err
					}
					if err := checkOutline(ctx, tx, chat, added[len(added)-1], turns()); err != nil {
						return fmt.Errorf("in the write: %w", err)
					}
					if random.IntN(4) == 0 {
						return aborted
					}
					if takeBack {
						entries = entries[:len(entries)-len(lastAdded)]
					}
					return nil
				})
				switch {
				case errors.Is(err, aborted):
					// The ID of a message that was never saved is free again.
					if !slices.Contains(entries, message) {
						reused = &message
					}
				case err != nil:
					t.Fatalf("step %d: %v", step, err)
				default:
					entries, last, lastAdded = append(entries, added...), run, added
				}

				if len(entries) == 0 {
					continue
				}
				for _, tip := range []id.Entry{entries[len(entries)-1], entries[random.IntN(len(entries))]} {
					if err := s.Read(ctx, func(from *store.Snapshot) error { return checkOutline(ctx, from, chat, tip, turns()) }); err != nil {
						t.Fatalf("step %d: %v", step, err)
					}
				}
				if held, _ := s.OutlinesHeld(chat); held > 0 {
					found++
				}
			}
			if found < 40 {
				t.Errorf("an outline was held after %d of 80 steps, so few were checked", found)
			}
		})
	}
}

func TestReadersFindTheirOwnOutlineWhileRunsAreTakenBack(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	chat := id.NewChat()
	s := openOutlined(t, chat)
	var base []id.Entry
	if err := s.Write(ctx, func(tx *store.Tx) (err error) {
		_, base, err = ranTurn(ctx, tx, chat, id.NewEntry(), nil, 60)
		return err
	}); err != nil {
		t.Fatal(err)
	}

	done := make(chan struct{})
	var readers sync.WaitGroup
	for range 4 {
		readers.Go(func() {
			for {
				select {
				case <-done:
					return
				default:
				}
				if err := s.Read(ctx, func(from *store.Snapshot) error {
					saved, _, err := store.GetChat(ctx, from, chat)
					if err != nil {
						return err
					}
					return checkOutline(ctx, from, chat, *saved.Head, math.MaxInt)
				}); err != nil {
					t.Error(err)
					return
				}
			}
		})
	}
	message := id.NewEntry()
	for i := range 200 {
		parent := &base[i%len(base)]
		var run store.Run
		if err := s.Write(ctx, func(tx *store.Tx) (err error) {
			run, _, err = ranTurn(ctx, tx, chat, message, parent, i%5)
			return err
		}); err != nil {
			t.Error(err)
			break
		}
		if err := s.Write(ctx, func(tx *store.Tx) error { return store.TakeBack(ctx, tx, run, nil, parent) }); err != nil {
			t.Error(err)
			break
		}
	}
	close(done)
	readers.Wait()
}

func TestOutlinesLeaveMemoryWithTheirChatAndWhenTooManyAreHeld(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	gone, kept := id.NewChat(), id.NewChat()
	s := openOutlined(t, gone, kept)
	var heads [2]id.Entry
	for i, chat := range []id.Chat{gone, kept} {
		if err := s.Write(ctx, func(tx *store.Tx) error {
			_, added, err := ranTurn(ctx, tx, chat, id.NewEntry(), nil, 9)
			heads[i] = added[len(added)-1]
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := store.Outline(ctx, s, chat, heads[i]); err != nil {
			t.Fatal(err)
		}
	}
	if of, total := s.OutlinesHeld(gone); of != 10 || total != 20 {
		t.Fatalf("%d entries of the chat and %d in all are held; want 10 and 20", of, total)
	}
	if err := s.Write(ctx, func(tx *store.Tx) error { return store.DeleteChats(ctx, tx, []id.Chat{gone}) }); err != nil {
		t.Fatal(err)
	}
	if of, total := s.OutlinesHeld(gone); of != 0 || total != 10 {
		t.Errorf("%d entries of a deleted chat and %d in all are held; want 0 and 10", of, total)
	}

	s.HoldOutline(id.NewChat(), store.OutlinesHeldMost-5)
	if of, total := s.OutlinesHeld(kept); of != 0 || total != store.OutlinesHeldMost-5 {
		t.Errorf("%d entries of the chat read longest ago and %d in all are held; want 0 and the %d of the last", of, total, store.OutlinesHeldMost-5)
	}
	if err := checkOutline(ctx, s, kept, heads[1], math.MaxInt); err != nil {
		t.Error(err)
	}
}

// tipsInOutline finds the tip of every entry from the chat's whole outline.
func tipsInOutline(all []store.Outlined) map[id.Entry]id.Entry {
	tips := make(map[id.Entry]store.Outlined, len(all))
	for _, entry := range slices.Backward(all) {
		tip, ok := tips[entry.ID]
		if !ok {
			tip = entry
			tips[entry.ID] = tip
		}
		if entry.Parent == nil {
			continue
		}
		if above, ok := tips[*entry.Parent]; !ok || tip.Number > above.Number {
			tips[*entry.Parent] = tip
		}
	}
	ids := make(map[id.Entry]id.Entry, len(tips))
	for entry, tip := range tips {
		ids[entry] = tip.ID
	}
	return ids
}

// checkTips compares the tips of up to most of the chat's entries, chosen at
// random, with those its whole outline gives.
func checkTips(ctx context.Context, from store.Reader, chat id.Chat, random *rand.Rand, most int) error {
	all, err := store.ChatOutline(ctx, from, chat)
	if err != nil || len(all) == 0 {
		return err
	}
	var asked []store.Outlined
	want := map[id.Entry]id.Entry{}
	tips := tipsInOutline(all)
	for _, at := range random.Perm(len(all))[:min(len(all), 1+random.IntN(most))] {
		asked = append(asked, all[at])
		want[all[at].ID] = tips[all[at].ID]
	}
	got, err := store.Tips(ctx, from, chat, asked)
	if err != nil {
		return err
	}
	if !maps.Equal(got, want) {
		return fmt.Errorf("the tips of %d of %d entries are %v; the whole outline gives %v", len(asked), len(all), got, want)
	}
	return nil
}

func TestTipsAreThoseOfTheWholeOutlineWhateverIsHeld(t *testing.T) {
	t.Parallel()

	for seed := range uint64(8) {
		t.Run(fmt.Sprint("seed ", seed), func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			random := rand.New(rand.NewPCG(seed, 2))
			chat := id.NewChat()
			s := openOutlined(t, chat)
			aborted := errors.New("aborted")

			var entries []id.Entry
			var last store.Run
			var lastAdded []id.Entry
			var unheld, partly, whole int
			for step := range 80 {
				var parent *id.Entry
				if len(entries) > 0 && random.IntN(10) > 0 {
					parent = &entries[random.IntN(len(entries))]
				}
				var run store.Run
				var added []id.Entry
				takeBack := lastAdded != nil && random.IntN(5) == 0
				err := s.Write(ctx, func(tx *store.Tx) (err error) {
					message := id.NewEntry()
					if takeBack {
						if err := store.TakeBack(ctx, tx, last, nil, nil); err != nil {
							return err
						}
						message, parent = lastAdded[0], nil
						if left := len(entries) - len(lastAdded); left > 0 {
							parent = &entries[random.IntN(left)]
						}
					}
					if run, added, err = ranTurn(ctx, tx, chat, message, parent, random.IntN(6)); err != nil {
						return err
					}
					if err := checkTips(ctx, tx, chat, random, 6); err != nil {
						return fmt.Errorf("in the write: %w", err)
					}
					if random.IntN(5) == 0 {
						return aborted
					}
					return nil
				})
				switch {
				case errors.Is(err, aborted):
				case err != nil:
					t.Fatalf("step %d: %v", step, err)
				default:
					if takeBack {
						entries = entries[:len(entries)-len(lastAdded)]
					}
					entries, last, lastAdded = append(entries, added...), run, added
				}
				if len(entries) == 0 {
					continue
				}

				if random.IntN(4) == 0 {
					s.HoldOutline(id.NewChat(), store.OutlinesHeldMost)
				}
				if random.IntN(2) == 0 {
					tip := entries[max(random.IntN(len(entries)), random.IntN(2)*(len(entries)-1))]
					if _, err := store.Outline(ctx, s, chat, tip); err != nil {
						t.Fatalf("step %d: %v", step, err)
					}
				}
				switch held, _ := s.OutlinesHeld(chat); held {
				case 0:
					unheld++
				case len(entries):
					whole++
				default:
					partly++
				}
				if err := s.Read(ctx, func(from *store.Snapshot) error { return checkTips(ctx, from, chat, random, 6) }); err != nil {
					t.Fatalf("step %d: %v", step, err)
				}
			}
			if min(unheld, partly, whole) < 5 {
				t.Errorf("the outline was unheld %d times, partly held %d and whole %d; want each checked 5 times", unheld, partly, whole)
			}
		})
	}
}

func TestTipsAreThoseTheReaderSeesWhenTheOutlineHeldIsNewer(t *testing.T) {
	t.Parallel()

	for _, since := range []struct {
		name     string
		takeBack bool
		steps    int
		held     int
	}{
		{name: "entries were added", steps: 4, held: 15},
		{name: "a run was taken back and fewer entries added", takeBack: true, steps: 2, held: 8},
	} {
		t.Run(since.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			chat := id.NewChat()
			s := openOutlined(t, chat)
			var run store.Run
			var first, second []id.Entry
			if err := s.Write(ctx, func(tx *store.Tx) (err error) {
				if _, first, err = ranTurn(ctx, tx, chat, id.NewEntry(), nil, 4); err != nil {
					return err
				}
				run, second, err = ranTurn(ctx, tx, chat, id.NewEntry(), nil, 4)
				return err
			}); err != nil {
				t.Fatal(err)
			}

			if err := s.Read(ctx, func(from *store.Snapshot) error {
				seen, err := store.UserSiblings(ctx, from, chat, []*id.Entry{nil})
				if err != nil {
					return err
				}

				var added []id.Entry
				if err := s.Write(ctx, func(tx *store.Tx) (err error) {
					if since.takeBack {
						if err := store.TakeBack(ctx, tx, run, nil, nil); err != nil {
							return err
						}
					}
					_, added, err = ranTurn(ctx, tx, chat, id.NewEntry(), &first[4], since.steps)
					return err
				}); err != nil {
					return err
				}
				// The next write waits until what the one before it deleted has settled.
				if err := s.Write(ctx, func(*store.Tx) error { return nil }); err != nil {
					return err
				}
				if _, err := store.Outline(ctx, s, chat, added[since.steps]); err != nil {
					return err
				}
				if held, _ := s.OutlinesHeld(chat); held != since.held {
					t.Errorf("%d entries are held; want the %d the chat has now", held, since.held)
				}

				got, err := store.Tips(ctx, from, chat, seen)
				if want := map[id.Entry]id.Entry{first[0]: first[4], second[0]: second[4]}; !maps.Equal(got, want) {
					t.Errorf("the tips are %v; want %v, the newest the reader sees", got, want)
				}
				return err
			}); err != nil {
				t.Fatal(err)
			}
		})
	}
}
