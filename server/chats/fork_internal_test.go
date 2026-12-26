package chats

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

// moveInOneWrite and forkInOneWrite are how a move and a fork were checked:
// all in the write that every other write waits for.
func moveInOneWrite(ctx context.Context, tx *store.Tx, chat id.Chat, entry id.Entry) error {
	target, err := requireEntry(ctx, tx, chat, entry)
	if err != nil {
		return err
	}
	if err := requireIdle(ctx, tx, chat, "move to another entry"); err != nil {
		return err
	}
	path, err := store.Path[Message](ctx, tx, chat, target.ID)
	if err != nil {
		return err
	}
	if _, open := calls(path); len(open) > 0 {
		return apiErrf(api.CodeConflict, "entry %s leaves tool call %q without its result; move to an entry after the results", target.ID, open[0].ID)
	}
	return nil
}

func forkInOneWrite(ctx context.Context, tx *store.Tx, p forkParams) error {
	source, err := requireChat(ctx, tx, p.Chat)
	if err != nil {
		return err
	}
	if _, exists, err := store.GetChat(ctx, tx, p.ID); err != nil {
		return err
	} else if exists {
		return apiErrf(api.CodeConflict, "the ID %s is already used for another chat; make a new ID for each chat", p.ID)
	}
	if err := rejectDeleted(ctx, tx, p.ID); err != nil {
		return err
	}
	tip := p.Entry
	if tip == nil {
		tip = source.Head
	}
	if tip == nil {
		return apiErrf(api.CodeBadRequest, "chat %s has no messages to fork", p.Chat)
	}
	path, err := store.Path[Message](ctx, tx, p.Chat, *tip)
	if err != nil {
		return err
	}
	if len(path) == 0 {
		return apiErrf(api.CodeNotFound, "entry %s isn't in chat %s", *tip, p.Chat)
	}
	if _, open := calls(path); len(open) > 0 {
		return apiErrf(api.CodeConflict, "entry %s leaves tool call %q without its result; fork from an entry after the results", *tip, open[0].ID)
	}
	if live, running, err := store.LiveRun(ctx, tx, p.Chat); err != nil {
		return err
	} else if running && path[len(path)-1].Run == live.ID {
		return apiErrf(api.CodeConflict, "entry %s is part of run %s, which is %s; stop it, or fork from an entry before it", *tip, live.ID, live.Status)
	}
	return nil
}

// tangled writes a chat of random branches whose runs leave some calls without
// a result, which no run can through the API, the last of them live if asked.
func tangled(ctx context.Context, tx *store.Tx, chat id.Chat, random *rand.Rand, last store.RunStatus) ([]id.Entry, error) {
	var written []id.Entry
	var head *id.Entry
	const runs = 14
	for n := range runs {
		run := store.Run{ID: id.NewRun(), Chat: chat}
		add := func(message Message) error {
			entry := id.NewEntry()
			_, err := store.Append(ctx, tx, chat, entry, head, run.ID, message)
			head, written = &entry, append(written, entry)
			return err
		}
		if len(written) > 0 && random.IntN(2) == 0 {
			head = &written[random.IntN(len(written))]
		}
		for range 1 + random.IntN(3) {
			if err := add(textMessage(RoleUser, "go")); err != nil {
				return nil, err
			}
		}
		if err := store.AdmitRun(ctx, tx, run.ID, chat, *head); err != nil {
			return nil, err
		}
		for step := range random.IntN(4) {
			asked := Message{Role: RoleAssistant, Parts: []Part{{Type: PartText, Text: "let me look"}}}
			for i := range random.IntN(4) {
				// The same ID in two runs is two calls.
				asked.Parts = append(asked.Parts, Part{Type: PartToolCall, ID: fmt.Sprintf("c%d-%d", step, i), Name: "read"})
			}
			if err := add(asked); err != nil {
				return nil, err
			}
			made := asked.Parts[1:]
			random.Shuffle(len(made), func(i, j int) { made[i], made[j] = made[j], made[i] })
			for _, call := range made {
				if random.IntN(12) == 0 {
					continue
				}
				if err := add(resultMessage(call, "found", OutcomeOK, nil, 0)); err != nil {
					return nil, err
				}
			}
		}
		status := store.RunCompleted
		if n == runs-1 {
			status = last
		}
		if err := store.SetRunStatus(ctx, tx, run, status, "", ""); err != nil {
			return nil, err
		}
	}
	return written, store.MoveHead(ctx, tx, chat, *head)
}

func TestMovesAndForksAreRefusedAsWhenTheirWriteReadThePath(t *testing.T) {
	t.Parallel()

	db, err := store.Open(t.Context(), storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	c := &Chats{store: db}
	ctx := t.Context()
	write := func(write func(*store.Tx) error) error { return db.Write(ctx, write) }

	empty, gone := id.NewChat(), id.NewChat()
	if err := write(func(tx *store.Tx) error {
		return errors.Join(
			store.InsertChat(ctx, tx, store.Chat{ID: empty, CreatedAt: time.Now()}),
			store.InsertChat(ctx, tx, store.Chat{ID: gone, CreatedAt: time.Now()}),
			store.MarkDeleted(ctx, tx, []id.Chat{gone}),
		)
	}); err != nil {
		t.Fatal(err)
	}

	verdicts := map[string]int{}
	var others []id.Entry
	for seed, last := range []store.RunStatus{store.RunCompleted, store.RunRunning, store.RunQueued, store.RunCompleted, store.RunStopping} {
		chat := id.NewChat()
		var entries []id.Entry
		if err := write(func(tx *store.Tx) (err error) {
			if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, CreatedAt: time.Now()}); err != nil {
				return err
			}
			entries, err = tangled(ctx, tx, chat, rand.New(rand.NewPCG(uint64(seed), 3)), last)
			return err
		}); err != nil {
			t.Fatal(err)
		}

		compare := func(what string, was, is error) {
			t.Helper()
			if !reflect.DeepEqual(is, was) {
				t.Errorf("%s answers %v, want %v", what, is, was)
			}
			verdict := "accepted"
			if refused, ok := errors.AsType[*api.Error](was); ok {
				verdict = string(refused.Code)
			}
			verdicts[verdict]++
		}
		undone := errors.New("undone")
		before := func(check func(*store.Tx) error) (was error) {
			if err := write(func(tx *store.Tx) error {
				was = check(tx)
				return undone
			}); !errors.Is(err, undone) {
				t.Fatal(err)
			}
			return was
		}

		asked := append([]id.Entry{id.NewEntry()}, append(others[:min(1, len(others))], entries...)...)
		for _, entry := range asked {
			was := before(func(tx *store.Tx) error { return moveInOneWrite(ctx, tx, chat, entry) })
			_, is := c.move(ctx, api.Owner{}, entryParams{Chat: chat, Entry: entry})
			compare(fmt.Sprintf("moving to %s", entry), was, is)

			for _, made := range []id.Chat{id.NewChat(), empty, gone} {
				p := forkParams{Chat: chat, ID: made, Entry: &entry}
				was := before(func(tx *store.Tx) error { return forkInOneWrite(ctx, tx, p) })
				_, is := c.fork(ctx, api.Owner{}, p)
				compare(fmt.Sprintf("forking at %s to %s", entry, made), was, is)
			}
		}
		for _, p := range []forkParams{
			{Chat: chat, ID: id.NewChat()},
			{Chat: empty, ID: id.NewChat()},
			{Chat: empty, ID: gone},
			{Chat: id.NewChat(), ID: gone},
		} {
			was := before(func(tx *store.Tx) error { return forkInOneWrite(ctx, tx, p) })
			_, is := c.fork(ctx, api.Owner{}, p)
			compare(fmt.Sprintf("forking %s to %s", p.Chat, p.ID), was, is)
		}
		others = entries
	}
	for _, verdict := range []string{"accepted", string(api.CodeConflict), string(api.CodeNotFound), string(api.CodeBadRequest)} {
		if verdicts[verdict] < 5 {
			t.Errorf("the chats made %d calls answer %q; want enough of each to compare", verdicts[verdict], verdict)
		}
	}
}
