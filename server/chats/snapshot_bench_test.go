package chats_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/store"
)

type benchRig struct {
	b   *testing.B
	reg *api.Registry
}

func openBenchRig(b *testing.B) *benchRig {
	b.Helper()

	records, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}
	conversations := chats.New(records, nil, "test", nil, nil)
	if err = conversations.Recover(b.Context()); err != nil {
		_ = records.Close()
		b.Fatal(err)
	}

	b.Cleanup(func() {
		if closeErr := records.Close(); closeErr != nil {
			b.Errorf("close store: %v", closeErr)
		}
	})

	return &benchRig{
		b:   b,
		reg: api.NewRegistry(conversations.Methods()...),
	}
}

func mustJSON(b *testing.B, v any) jsontext.Value {
	b.Helper()

	encoded, err := json.Marshal(v)
	if err != nil {
		b.Fatal(err)
	}
	return encoded
}

func (r *benchRig) call(caller api.Caller, method string, input params) {
	r.b.Helper()

	r.callRaw(caller, method, mustJSON(r.b, input))
}

func (r *benchRig) callRaw(caller api.Caller, method string, encoded jsontext.Value) {
	r.b.Helper()

	_, refused := r.reg.Call(r.b.Context(), caller, method, encoded, func(jsontext.Value) error { return nil })
	if refused != nil {
		r.b.Fatalf("%s refused: %s: %s", method, refused.Code, refused.Message)
	}
}

type benchWatcher struct {
	method  string
	arrived chan int
	done    chan *api.Error
}

func (r *benchRig) watch(method string, encoded jsontext.Value) *benchWatcher {
	r.b.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	w := &benchWatcher{
		method:  method,
		arrived: make(chan int, 4),
		done:    make(chan *api.Error, 1),
	}

	go func() {
		_, refused := r.reg.Call(ctx, owner, method, encoded, func(ev jsontext.Value) error {
			select {
			case w.arrived <- len(ev):
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
		w.done <- refused
	}()

	r.b.Cleanup(func() {
		cancel()
		if refused := <-w.done; refused != nil && refused.Code != api.CodeCanceled {
			r.b.Errorf("%s ended with %s: %s", method, refused.Code, refused.Message)
		}
	})

	return w
}

func (w *benchWatcher) recv(b *testing.B) int {
	b.Helper()

	select {
	case n := <-w.arrived:
		return n
	case refused := <-w.done:
		w.done <- refused
		b.Fatalf("%s ended before next snapshot: %v", w.method, refused)
		return 0
	}
}

type benchClaim struct {
	claimed
	done    chan *api.Error
	once    sync.Once
	refused *api.Error
}

func (c *benchClaim) wait(b *testing.B) {
	b.Helper()

	c.once.Do(func() {
		c.refused = <-c.done
	})
	if c.refused != nil && c.refused.Code != api.CodeCanceled {
		b.Errorf("runs.claim ended with %s: %s", c.refused.Code, c.refused.Message)
	}
}

func (r *benchRig) claim() *benchClaim {
	r.b.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	got := make(chan claimed, 1)
	done := make(chan *api.Error, 1)
	encoded := mustJSON(r.b, params{"wait": true})

	go func() {
		_, refused := r.reg.Call(ctx, engine, "runs.claim", encoded, func(ev jsontext.Value) error {
			var c claimed
			if err := json.Unmarshal(ev, &c); err != nil {
				return err
			}
			got <- c
			return nil
		})
		done <- refused
	}()

	bc := &benchClaim{done: done}
	r.b.Cleanup(func() {
		cancel()
		bc.wait(r.b)
	})

	select {
	case c := <-got:
		bc.claimed = c
		return bc
	case refused := <-done:
		bc.once.Do(func() {})
		r.b.Fatalf("runs.claim ended before claiming: %v", refused)
		return nil
	}
}

func seedTurns(b *testing.B, r *benchRig, count int) string {
	b.Helper()

	chatID := newID("chat")
	r.call(owner, "chats.create", params{"id": chatID, "title": "Benchmark conversation"})

	promptBody := strings.Repeat("prompt context ", 12)
	answerBody := strings.Repeat("detailed response text ", 65)

	for i := range count {
		r.call(owner, "chats.send", params{
			"chat": chatID,
			"id":   newID("entry"),
			"text": fmt.Sprintf("Turn %02d: %s", i, promptBody),
		})
		held := r.claim()
		r.call(engine, "runs.append", params{
			"run":   held.Run.ID,
			"id":    newID("entry"),
			"parts": said(fmt.Sprintf("Answer %02d: %s", i, answerBody)),
		})
		r.call(engine, "runs.finish", params{"run": held.Run.ID})
		held.wait(b)
	}
	return chatID
}

func BenchmarkChatsWatchFanout10(b *testing.B) {
	b.ReportAllocs()

	r := openBenchRig(b)
	var firstChat string
	for i := range 50 {
		chatID := newID("chat")
		if i == 0 {
			firstChat = chatID
		}
		r.call(owner, "chats.create", params{
			"id":     chatID,
			"title":  fmt.Sprintf("Conversation %02d — snapshot feed benchmark", i),
			"folder": "/workspace/nyte",
		})
	}

	watchInput := jsontext.Value("{}")
	watchers := make([]*benchWatcher, 10)
	for i := range watchers {
		watchers[i] = r.watch("chats.watch", watchInput)
		if n := watchers[i].recv(b); n == 0 {
			b.Fatal("empty initial chats.watch snapshot")
		}
	}

	updates := [2]jsontext.Value{
		mustJSON(b, params{"chat": firstChat, "title": "Conversation 00 — state A"}),
		mustJSON(b, params{"chat": firstChat, "title": "Conversation 00 — state B"}),
	}

	var totalBytes int
	i := 0
	for b.Loop() {
		r.callRaw(owner, "chats.update", updates[i&1])
		i++
		for _, w := range watchers {
			totalBytes += w.recv(b)
		}
	}
	if totalBytes == 0 {
		b.Fatal("no snapshot bytes delivered")
	}
}

func BenchmarkTurnsWatchLiveTick20Turns(b *testing.B) {
	b.ReportAllocs()

	r := openBenchRig(b)
	chatID := seedTurns(b, r, 19)

	r.call(owner, "chats.send", params{
		"chat": chatID,
		"id":   newID("entry"),
		"text": "Turn 19: " + strings.Repeat("prompt context ", 12),
	})
	held := r.claim()

	watchInput := mustJSON(b, params{"chat": chatID})
	watchers := make([]*benchWatcher, 5)
	for i := range watchers {
		watchers[i] = r.watch("turns.watch", watchInput)
		if n := watchers[i].recv(b); n < 32<<10 {
			b.Fatalf("initial turns.watch snapshot = %d bytes, want >= 32 KB", n)
		}
	}

	tickParams := mustJSON(b, params{"run": held.Run.ID, "item": "r1", "kind": "text", "text": "x"})

	var totalBytes int
	for b.Loop() {
		r.callRaw(engine, "runs.progress", tickParams)
		for _, w := range watchers {
			totalBytes += w.recv(b)
		}
	}
	if totalBytes == 0 {
		b.Fatal("no snapshot bytes delivered")
	}
}

func BenchmarkWorkWatchLiveTick(b *testing.B) {
	b.ReportAllocs()

	r := openBenchRig(b)
	chatID := newID("chat")
	r.call(owner, "chats.create", params{"id": chatID, "title": "Work benchmark"})

	turnID := newID("entry")
	r.call(owner, "chats.send", params{"chat": chatID, "id": turnID, "text": "inspect 25 files"})
	held := r.claim()

	resultText := strings.Repeat("tool output line 0123456789abcdef\n", 42)
	for i := range 25 {
		callID := fmt.Sprintf("c%02d", i)
		r.call(engine, "runs.append", params{
			"run":   held.Run.ID,
			"id":    newID("entry"),
			"parts": []params{called(callID, "read")},
		})
		r.call(engine, "runs.result", params{
			"run":  held.Run.ID,
			"call": callID,
			"text": resultText,
		})
	}

	watchInput := mustJSON(b, params{"chat": chatID, "turn": turnID})
	watchers := make([]*benchWatcher, 5)
	for i := range watchers {
		watchers[i] = r.watch("work.watch", watchInput)
		if n := watchers[i].recv(b); n < 32<<10 {
			b.Fatalf("initial work.watch snapshot = %d bytes, want >= 32 KB", n)
		}
	}

	tickParams := mustJSON(b, params{"run": held.Run.ID, "item": "th1", "kind": "thinking", "text": "x"})

	var totalBytes int
	for b.Loop() {
		r.callRaw(engine, "runs.progress", tickParams)
		for _, w := range watchers {
			totalBytes += w.recv(b)
		}
	}
	if totalBytes == 0 {
		b.Fatal("no snapshot bytes delivered")
	}
}

func BenchmarkTurnsWatchFirstSnapshotWarm(b *testing.B) {
	b.ReportAllocs()

	r := openBenchRig(b)
	chatID := seedTurns(b, r, 20)
	watchInput := mustJSON(b, params{"chat": chatID})

	warm := r.watch("turns.watch", watchInput)
	if n := warm.recv(b); n < 32<<10 {
		b.Fatalf("warm turns.watch snapshot = %d bytes, want >= 32 KB", n)
	}

	ctx := b.Context()
	var totalBytes int
	for b.Loop() {
		var got int
		_, refused := r.reg.Call(ctx, owner, "turns.watch", watchInput, func(ev jsontext.Value) error {
			got = len(ev)
			return context.Canceled
		})
		if got == 0 {
			b.Fatalf("turns.watch emitted empty snapshot (refused: %v)", refused)
		}
		if refused != nil && refused.Code != api.CodeCanceled {
			b.Fatalf("turns.watch refused: %s: %s", refused.Code, refused.Message)
		}
		totalBytes += got
	}
	if totalBytes == 0 {
		b.Fatal("no snapshot bytes delivered")
	}
}
