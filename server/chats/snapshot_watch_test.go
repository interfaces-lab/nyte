package chats_test

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type watchRig struct {
	t            *testing.T
	ownerSocket  string
	engineSocket string
	owner        *client.Client
	engine       *client.Client
	chats        *chats.Chats
}

func startWatchRig(t *testing.T) *watchRig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nc-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	records, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	conversations := chats.New(records, nil, "test", nil, nil)
	if err = conversations.Recover(t.Context()); err != nil {
		_ = records.Close()
		t.Fatal(err)
	}

	registry := api.NewRegistry(conversations.Methods()...)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	ownerSocket := filepath.Join(sockets, "o")
	engineSocket := filepath.Join(sockets, "e")

	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, registry, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	t.Cleanup(func() {
		stopServing()
		if closeErr := errors.Join(<-served, records.Close()); closeErr != nil {
			t.Errorf("the server stopped with %v", closeErr)
		}
	})

	rig := &watchRig{
		t:            t,
		ownerSocket:  ownerSocket,
		engineSocket: engineSocket,
		chats:        conversations,
	}
	rig.owner = rig.dial(ownerSocket)
	rig.engine = rig.dial(engineSocket)
	return rig
}

func (r *watchRig) dial(socket string) *client.Client {
	r.t.Helper()

	deadline := time.Now().Add(10 * time.Second)
	for {
		c, err := client.Dial(r.t.Context(), socket)
		if err == nil {
			r.t.Cleanup(func() { _ = c.Close() })
			return c
		}
		if time.Now().After(deadline) {
			r.t.Fatalf("the server never listened on %s: %v", socket, err)
		}
		time.Sleep(time.Millisecond)
	}
}

func (r *watchRig) call(c *client.Client, method string, input params, out any) {
	r.t.Helper()

	if err := c.Call(r.t.Context(), method, input, out); err != nil {
		r.t.Fatalf("%s failed: %v", method, err)
	}
}

type rawWatch struct {
	events chan jsontext.Value
	done   chan error
	seen   []jsontext.Value
}

func (r *watchRig) watch(c *client.Client, method string, input params) *rawWatch {
	r.t.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	w := &rawWatch{
		events: make(chan jsontext.Value, 64),
		done:   make(chan error, 1),
	}

	go func() {
		w.done <- c.Stream(ctx, method, input, func(ev jsontext.Value) error {
			select {
			case w.events <- ev.Clone():
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}, nil)
	}()

	r.t.Cleanup(func() {
		cancel()
		if err := <-w.done; err != nil && !errors.Is(err, context.Canceled) {
			r.t.Errorf("%s ended with %v", method, err)
		}
	})

	return w
}

func (w *rawWatch) next(t *testing.T) jsontext.Value {
	t.Helper()

	select {
	case ev := <-w.events:
		w.seen = append(w.seen, ev)
		return ev
	case err := <-w.done:
		w.done <- err
		t.Fatalf("watch stream ended before next event: %v", err)
		return nil
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for watch event")
		return nil
	}
}

func (w *rawWatch) until(t *testing.T, match func(jsontext.Value) bool) jsontext.Value {
	t.Helper()

	for {
		ev := w.next(t)
		if match(ev) {
			return ev
		}
	}
}

func (r *watchRig) firstSnapshot(method string, input params) jsontext.Value {
	r.t.Helper()

	fresh, err := client.Dial(r.t.Context(), r.ownerSocket)
	if err != nil {
		r.t.Fatalf("dial fresh owner: %v", err)
	}
	defer func() { _ = fresh.Close() }()

	ctx, cancel := context.WithCancel(r.t.Context())
	defer cancel()

	var first jsontext.Value
	got := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- fresh.Stream(ctx, method, input, func(ev jsontext.Value) error {
			first = ev.Clone()
			close(got)
			cancel()
			return nil
		}, nil)
	}()

	select {
	case <-got:
	case streamErr := <-done:
		r.t.Fatalf("fresh %s ended before first snapshot: %v", method, streamErr)
	case <-time.After(10 * time.Second):
		r.t.Fatalf("timed out waiting for fresh %s snapshot", method)
	}
	if streamErr := <-done; streamErr != nil && !errors.Is(streamErr, context.Canceled) {
		r.t.Errorf("fresh %s ended with %v", method, streamErr)
	}

	return first
}

func (r *watchRig) assertReconnectMatches(label string, latest jsontext.Value, method string, input params) {
	r.t.Helper()

	reconnected := r.firstSnapshot(method, input)
	if string(latest) != string(reconnected) {
		r.t.Errorf("%s: reconnected %s first snapshot differs from live watcher's latest event\nlive:        %s\nreconnected: %s", label, method, latest, reconnected)
	}
}

func decodeRaw[T any](t *testing.T, raw jsontext.Value) T {
	t.Helper()

	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	return out
}

func assertNoKeys(t *testing.T, raw jsontext.Value, forbidden ...string) {
	t.Helper()

	var obj map[string]jsontext.Value
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("decode object %s: %v", raw, err)
	}
	for _, key := range forbidden {
		if _, exists := obj[key]; exists {
			t.Errorf("event carries removed delta key %q: %s", key, raw)
		}
	}
}

func assertHasKeys(t *testing.T, raw jsontext.Value, required ...string) {
	t.Helper()

	var obj map[string]jsontext.Value
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("decode object %s: %v", raw, err)
	}
	for _, key := range required {
		if _, exists := obj[key]; !exists {
			t.Errorf("event missing required snapshot key %q: %s", key, raw)
		}
	}
	if liveRaw, ok := obj["live"]; ok {
		var liveObj map[string]jsontext.Value
		if err := json.Unmarshal(liveRaw, &liveObj); err != nil {
			t.Fatalf("decode live %s: %v", liveRaw, err)
		}
		if _, hasWhole := liveObj["whole"]; hasWhole {
			t.Errorf("live object carries removed key \"whole\": %s", liveRaw)
		}
		var items []map[string]jsontext.Value
		if err := json.Unmarshal(liveObj["items"], &items); err != nil {
			t.Fatalf("decode live.items %s: %v", liveRaw, err)
		}
		for _, it := range items {
			if _, hasFresh := it["fresh"]; hasFresh {
				t.Errorf("live item carries removed key \"fresh\": %s", liveRaw)
			}
		}
	}
}

type watchClaim struct {
	claimed
	done chan error
	once sync.Once
	err  error
}

func (c *watchClaim) wait(t *testing.T) {
	t.Helper()

	c.once.Do(func() {
		c.err = <-c.done
	})
	if c.err != nil && !errors.Is(c.err, context.Canceled) {
		t.Errorf("runs.claim ended with %v", c.err)
	}
}

func (r *watchRig) claimNext() *watchClaim {
	r.t.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	got := make(chan claimed, 1)
	done := make(chan error, 1)
	go func() {
		done <- r.engine.Stream(ctx, "runs.claim", params{"wait": true}, func(ev jsontext.Value) error {
			var c claimed
			if err := json.Unmarshal(ev, &c); err != nil {
				return err
			}
			got <- c
			return nil
		}, nil)
	}()

	wc := &watchClaim{done: done}
	r.t.Cleanup(func() {
		cancel()
		wc.wait(r.t)
	})

	select {
	case c := <-got:
		wc.claimed = c
		return wc
	case err := <-done:
		wc.once.Do(func() {})
		r.t.Fatalf("runs.claim ended before claiming: %v", err)
		return nil
	case <-time.After(10 * time.Second):
		r.t.Fatal("timed out waiting for runs.claim")
		return nil
	}
}

func TestChatsWatchReconnectMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	r := startWatchRig(t)
	w := r.watch(r.owner, "chats.watch", params{})

	latest := w.next(t)
	assertNoKeys(t, latest, "snapshot", "deleted")
	assertHasKeys(t, latest, "chats")
	if got := decodeRaw[listChange](t, latest); got.Chats == nil || len(got.Chats) != 0 {
		t.Fatalf("initial chats.watch = %s, want empty chats array", latest)
	}
	r.assertReconnectMatches("initial empty", latest, "chats.watch", params{})

	chatA := newID("chat")
	r.call(r.owner, "chats.create", params{"id": chatA}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatA})
	})
	r.assertReconnectMatches("after create A", latest, "chats.watch", params{})

	chatB := newID("chat")
	r.call(r.owner, "chats.create", params{"id": chatB}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatB, chatA})
	})
	r.assertReconnectMatches("after create B", latest, "chats.watch", params{})

	r.call(r.owner, "chats.send", params{"chat": chatA, "id": newID("entry"), "text": "go"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) == 2 && got.Chats[0].ID == chatA && got.Chats[0].Status == "queued"
	})
	r.assertReconnectMatches("after send A", latest, "chats.watch", params{})

	r.call(r.owner, "chats.update", params{"chat": chatA, "title": "Alpha"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) == 2 && got.Chats[0].ID == chatA && got.Chats[0].Title == "Alpha"
	})
	r.assertReconnectMatches("after rename A", latest, "chats.watch", params{})

	held := r.claimNext()
	r.call(r.engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": []params{called("c1", "delegate")}}, nil)

	var runID id.Run
	if err := runID.UnmarshalText([]byte(held.Run.ID)); err != nil {
		t.Fatal(err)
	}
	tool, err := r.chats.StartCall(t.Context(), api.Engine{Connection: 2}, runID, "c1")
	if err != nil {
		// Engine connection ID comes from connections.Serve; find via claim if connection ID != 2.
		for connID := uint64(1); connID <= 10 && err != nil; connID++ {
			tool, err = r.chats.StartCall(t.Context(), api.Engine{Connection: connID}, runID, "c1")
		}
		if err != nil {
			t.Fatalf("StartCall failed: %v", err)
		}
	}
	child, err := r.chats.Delegate(t.Context(), tool, chats.Delegation{Task: "subtask", Background: true})
	if err != nil {
		t.Fatalf("Delegate failed: %v", err)
	}
	if _, err = tool.Finish("started", chats.OutcomeOK); err != nil {
		t.Fatal(err)
	}
	r.call(r.engine, "runs.finish", params{"run": held.Run.ID}, nil)
	held.wait(t)

	childID := child.Chat.String()
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) > 0 && got.Chats[0].ID == chatA && got.Chats[0].Status == "" && slices.Contains(ids(got.Chats), childID)
	})
	r.assertReconnectMatches("with busy subagent", latest, "chats.watch", params{})

	r.call(r.owner, "chats.archive", params{"chat": chatB, "archived": true}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return !slices.Contains(ids(got.Chats), chatB) && slices.Contains(ids(got.Chats), childID)
	})
	r.assertReconnectMatches("after archive B", latest, "chats.watch", params{})

	// Stop busy subagent so it leaves busy children and allows deleting A.
	var childRead change
	r.call(r.owner, "chats.read", params{"chat": childID}, &childRead)
	r.call(r.owner, "runs.stop", params{"chat": childID, "run": childRead.Runs[0].ID}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatA})
	})
	r.assertReconnectMatches("after subagent stopped", latest, "chats.watch", params{})

	r.call(r.owner, "chats.archive", params{"chat": chatB, "archived": false}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatB, chatA})
	})
	r.assertReconnectMatches("after unarchive B", latest, "chats.watch", params{})

	r.call(r.owner, "chats.delete", params{"chat": chatA}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatB})
	})
	r.assertReconnectMatches("after delete A", latest, "chats.watch", params{})

	for _, ev := range w.seen {
		assertNoKeys(t, ev, "snapshot", "deleted")
		assertHasKeys(t, ev, "chats")
	}
}

func TestTurnsWatchReconnectMidStreamMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	r := startWatchRig(t)
	chatID := newID("chat")
	r.call(r.owner, "chats.create", params{"id": chatID}, nil)

	watchInput := params{"chat": chatID}
	w := r.watch(r.owner, "turns.watch", watchInput)

	latest := w.next(t)
	r.assertReconnectMatches("initial empty", latest, "turns.watch", watchInput)

	r.call(r.owner, "chats.send", params{"chat": chatID, "id": newID("entry"), "text": "first prompt"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Turns) == 1 && len(got.Runs) == 1 && got.Runs[0].Status == "queued"
	})
	r.assertReconnectMatches("after send turn 1", latest, "turns.watch", watchInput)

	held := r.claimNext()
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Runs) == 1 && got.Runs[0].Status == "running"
	})
	r.assertReconnectMatches("after claim", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "t1", "kind": "thinking", "text": "pondering"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == ""
	})
	r.assertReconnectMatches("mid-stream thinking", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "r1", "kind": "text", "text": "Hel"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "Hel"
	})
	r.assertReconnectMatches("mid-stream text part 1", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "r1", "kind": "text", "text": "lo"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "Hello" && got.Live.Items[1].Offset == 0
	})
	r.assertReconnectMatches("mid-stream text part 2", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": []params{called("c1", "read")}}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Steps == 1 && got.Turns[0].Work.Last != ""
	})
	r.assertReconnectMatches("after tool call append", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "c1", "kind": "tool", "text": "reading file..."}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "tool" && got.Live.Items[0].Text == ""
	})
	r.assertReconnectMatches("mid-stream tool progress", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.result", params{"run": held.Run.ID, "call": "c1", "text": "contents"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Calls == 1
	})
	r.assertReconnectMatches("after tool result", latest, "turns.watch", watchInput)

	r.call(r.owner, "chats.send", params{"chat": chatID, "id": newID("entry"), "text": "steer mid-run", "delivery": "steer"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Waiting == 1 && len(got.Inbox) == 1 && got.Inbox[0].Text == "steer mid-run"
	})
	r.assertReconnectMatches("with steer in inbox", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.take", params{"run": held.Run.ID, "after": held.Run.Input}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Turns) == 2 && got.Waiting == 0 && len(got.Inbox) == 0
	})
	r.assertReconnectMatches("after steer landed", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "r2", "kind": "text", "text": "Final answer"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "Final answer"
	})
	r.assertReconnectMatches("mid-stream final answer", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": said("Final answer")}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 2 && got.Turns[1].Answer != nil && got.Turns[1].Answer.Text == "Final answer"
	})
	r.assertReconnectMatches("after final answer commit", latest, "turns.watch", watchInput)

	r.call(r.engine, "runs.finish", params{"run": held.Run.ID}, nil)
	held.wait(t)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Runs) == 1 && got.Runs[0].Status == "completed"
	})
	r.assertReconnectMatches("after finish", latest, "turns.watch", watchInput)

	for _, ev := range w.seen {
		assertNoKeys(t, ev, "snapshot")
		assertHasKeys(t, ev, "chat", "turns", "runs", "inbox")
		got := decodeRaw[change](t, ev)
		if got.Chat.ID != chatID {
			t.Errorf("event missing chat header: %s", ev)
		}
		for _, tr := range got.Turns {
			if tr.Text == "" {
				t.Errorf("turn %s missing text in snapshot event: %s", tr.ID, ev)
			}
		}
	}
}

func TestWorkWatchReconnectMidStreamMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	r := startWatchRig(t)
	chatID := newID("chat")
	r.call(r.owner, "chats.create", params{"id": chatID}, nil)

	turnID := newID("entry")
	r.call(r.owner, "chats.send", params{"chat": chatID, "id": turnID, "text": "inspect"}, nil)
	held := r.claimNext()

	watchInput := params{"chat": chatID, "turn": turnID}
	w := r.watch(r.owner, "work.watch", watchInput)

	latest := w.next(t)
	if got := decodeRaw[workChange](t, latest); got.Steps == nil || len(got.Steps) != 0 {
		t.Fatalf("initial work.watch = %s, want empty steps array", latest)
	}
	r.assertReconnectMatches("initial empty", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "th1", "kind": "thinking", "text": "step 1"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "step 1"
	})
	r.assertReconnectMatches("mid-stream thinking part 1", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "th1", "kind": "thinking", "text": " + step 2"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "step 1 + step 2" && got.Live.Items[0].Offset == 0
	})
	r.assertReconnectMatches("mid-stream thinking part 2", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "tx1", "kind": "text", "text": "checking"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "checking"
	})
	r.assertReconnectMatches("mid-stream thinking + text", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.append", params{
		"run": held.Run.ID,
		"id":  newID("entry"),
		"parts": []params{
			{"type": "thinking", "text": "step 1 + step 2"},
			{"type": "text", "text": "checking"},
			called("c1", "read"),
		},
	}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Key == "call:c1"
	})
	r.assertReconnectMatches("after append thinking+text+call", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "c1", "kind": "tool", "text": "line 1\n"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\n" && len(got.Steps) == 3
	})
	r.assertReconnectMatches("mid-stream tool output part 1", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "c1", "kind": "tool", "text": "line 2\n"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\nline 2\n" && got.Live.Items[0].Offset == 0
	})
	r.assertReconnectMatches("mid-stream tool output part 2", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.result", params{"run": held.Run.ID, "call": "c1", "text": "line 1\nline 2\ndone"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Outcome == "ok" && got.Steps[2].Text == "line 1\nline 2\ndone"
	})
	r.assertReconnectMatches("after tool result", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "tx2", "kind": "text", "text": "all set"}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "all set" && len(got.Steps) == 3
	})
	r.assertReconnectMatches("mid-stream final text", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": said("all set")}, nil)
	latest = w.until(t, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 4 && got.Steps[3].Text == "all set"
	})
	r.assertReconnectMatches("after final append", latest, "work.watch", watchInput)

	r.call(r.engine, "runs.finish", params{"run": held.Run.ID}, nil)
	held.wait(t)
	r.assertReconnectMatches("after finish", latest, "work.watch", watchInput)

	for _, ev := range w.seen {
		assertNoKeys(t, ev, "snapshot")
		assertHasKeys(t, ev, "steps")
	}
}

func (r *watchRig) assertQuiescent(label, method string, input params, watchers []*rawWatch, match func(jsontext.Value) bool) jsontext.Value {
	r.t.Helper()

	fresh := r.firstSnapshot(method, input)
	if !match(fresh) {
		r.t.Fatalf("%s: fresh %s snapshot missed committed state: %s", label, method, fresh)
	}
	for i, w := range watchers {
		got := w.until(r.t, match)
		if !bytes.Equal(got, fresh) {
			r.t.Errorf("%s: watcher %d %s snapshot differs from fresh reconnect\nwatcher: %s\nfresh:   %s", label, i, method, got, fresh)
		}
	}
	return fresh
}

func TestSnapshotWatchMultiWatcherConsistency(t *testing.T) {
	t.Parallel()

	const nWatchers = 4

	r := startWatchRig(t)
	clients := make([]*client.Client, nWatchers)
	for i := range clients {
		clients[i] = r.dial(r.ownerSocket)
	}

	listWatchers := make([]*rawWatch, nWatchers)
	for i, c := range clients {
		listWatchers[i] = r.watch(c, "chats.watch", params{})
	}
	r.assertQuiescent("initial empty list", "chats.watch", params{}, listWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return got.Chats != nil && len(got.Chats) == 0
	})

	chatID := newID("chat")
	r.call(r.owner, "chats.create", params{"id": chatID}, nil)
	r.assertQuiescent("after chats.create", "chats.watch", params{}, listWatchers, func(ev jsontext.Value) bool {
		return slices.Equal(ids(decodeRaw[listChange](t, ev).Chats), []string{chatID})
	})

	turnsInput := params{"chat": chatID}
	turnWatchers := make([]*rawWatch, nWatchers)
	for i, c := range clients {
		turnWatchers[i] = r.watch(c, "turns.watch", turnsInput)
	}
	r.assertQuiescent("initial empty turns", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Chat.ID == chatID && len(got.Turns) == 0 && len(got.Runs) == 0
	})

	turnID := newID("entry")
	r.call(r.owner, "chats.send", params{"chat": chatID, "id": turnID, "text": "multi-watcher"}, nil)
	r.assertQuiescent("after chats.send (list)", "chats.watch", params{}, listWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) == 1 && got.Chats[0].ID == chatID && got.Chats[0].Status == "queued"
	})
	r.assertQuiescent("after chats.send (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Turns) == 1 && got.Turns[0].ID == turnID && len(got.Runs) == 1 && got.Runs[0].Status == "queued"
	})

	workInput := params{"chat": chatID, "turn": turnID}
	workWatchers := make([]*rawWatch, nWatchers)
	for i, c := range clients {
		workWatchers[i] = r.watch(c, "work.watch", workInput)
	}
	r.assertQuiescent("initial empty work", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Steps != nil && len(got.Steps) == 0 && got.Live == nil
	})

	held := r.claimNext()
	r.assertQuiescent("after runs.claim (list)", "chats.watch", params{}, listWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) == 1 && got.Chats[0].ID == chatID && got.Chats[0].Status == "running"
	})
	r.assertQuiescent("after runs.claim (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Runs) == 1 && got.Runs[0].Status == "running"
	})

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "th1", "kind": "thinking", "text": "step 1"}, nil)
	r.assertQuiescent("mid-stream thinking (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == ""
	})
	r.assertQuiescent("mid-stream thinking (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == "step 1"
	})

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "tx1", "kind": "text", "text": "draft "}, nil)
	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "tx1", "kind": "text", "text": "reply"}, nil)
	r.assertQuiescent("mid-stream text (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "draft reply"
	})
	r.assertQuiescent("mid-stream text (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "draft reply"
	})

	r.call(r.engine, "runs.append", params{
		"run": held.Run.ID,
		"id":  newID("entry"),
		"parts": []params{
			{"type": "thinking", "text": "step 1"},
			{"type": "text", "text": "draft reply"},
			called("c1", "read"),
		},
	}, nil)
	r.assertQuiescent("after runs.append call (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Steps == 1 && got.Turns[0].Work.Last != ""
	})
	r.assertQuiescent("after runs.append call (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Key == "call:c1"
	})

	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "c1", "kind": "tool", "text": "line 1\n"}, nil)
	r.call(r.engine, "runs.progress", params{"run": held.Run.ID, "item": "c1", "kind": "tool", "text": "line 2\n"}, nil)
	r.assertQuiescent("mid-stream tool (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "tool" && got.Live.Items[0].Text == ""
	})
	r.assertQuiescent("mid-stream tool (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\nline 2\n"
	})

	r.call(r.engine, "runs.result", params{"run": held.Run.ID, "call": "c1", "text": "line 1\nline 2\ndone"}, nil)
	r.assertQuiescent("after runs.result (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Calls == 1
	})
	r.assertQuiescent("after runs.result (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Outcome == "ok" && got.Steps[2].Text == "line 1\nline 2\ndone"
	})

	r.call(r.engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": said("all done")}, nil)
	r.assertQuiescent("after final runs.append (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Answer != nil && got.Turns[0].Answer.Text == "all done"
	})
	finalWork := r.assertQuiescent("after final runs.append (work)", "work.watch", workInput, workWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[workChange](t, ev)
		return got.Live == nil && len(got.Steps) == 4 && got.Steps[3].Text == "all done"
	})

	r.call(r.engine, "runs.finish", params{"run": held.Run.ID}, nil)
	held.wait(t)
	r.assertQuiescent("after runs.finish (list)", "chats.watch", params{}, listWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[listChange](t, ev)
		return len(got.Chats) == 1 && got.Chats[0].ID == chatID && got.Chats[0].Status == "" && got.Chats[0].Unread
	})
	r.assertQuiescent("after runs.finish (turns)", "turns.watch", turnsInput, turnWatchers, func(ev jsontext.Value) bool {
		got := decodeRaw[change](t, ev)
		return len(got.Runs) == 1 && got.Runs[0].Status == "completed"
	})
	if afterFinishWork := r.firstSnapshot("work.watch", workInput); !bytes.Equal(afterFinishWork, finalWork) {
		t.Errorf("after runs.finish (work): fresh snapshot differs from final work snapshot\nfinal: %s\nfresh: %s", finalWork, afterFinishWork)
	}
}
