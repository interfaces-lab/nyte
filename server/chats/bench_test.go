package chats_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/store"
)

type benchServer struct {
	api *api.Registry
}

func startBench(b *testing.B) *benchServer {
	b.Helper()

	records, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	conversations := chats.New(records, nil, "bench", nil, nil)
	if err = conversations.Recover(b.Context()); err != nil {
		_ = records.Close()
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = records.Close() })

	return &benchServer{api: api.NewRegistry(conversations.Methods()...)}
}

func (s *benchServer) callRaw(b *testing.B, caller api.Caller, method string, payload jsontext.Value) jsontext.Value {
	b.Helper()

	res, refused := s.api.Call(context.Background(), caller, method, payload, func(jsontext.Value) error { return nil })
	if refused != nil {
		b.Fatalf("%s refused: %s: %s", method, refused.Code, refused.Message)
	}

	return res
}

func (s *benchServer) call(b *testing.B, caller api.Caller, method string, input any) jsontext.Value {
	b.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		b.Fatal(err)
	}

	return s.callRaw(b, caller, method, encoded)
}

func (s *benchServer) completeToolTurn(b *testing.B, chatID, prompt, resultText, answer string) string {
	b.Helper()

	turnID := newID("entry")
	s.call(b, owner, "chats.send", params{"chat": chatID, "id": turnID, "text": prompt})

	claimPayload, err := json.Marshal(params{})
	if err != nil {
		b.Fatal(err)
	}

	_, refused := s.api.Call(context.Background(), engine, "runs.claim", claimPayload, func(ev jsontext.Value) error {
		var c claimed
		if unmarshalErr := json.Unmarshal(ev, &c); unmarshalErr != nil {
			return unmarshalErr
		}

		s.call(b, engine, "runs.append", params{
			"run":   c.Run.ID,
			"id":    newID("entry"),
			"parts": []params{called("c1", "read")},
		})
		s.call(b, engine, "runs.result", params{
			"run":  c.Run.ID,
			"call": "c1",
			"text": resultText,
		})
		s.call(b, engine, "runs.append", params{
			"run":   c.Run.ID,
			"id":    newID("entry"),
			"parts": said(answer),
		})
		s.call(b, engine, "runs.finish", params{"run": c.Run.ID})

		return nil
	})
	if refused != nil {
		b.Fatalf("runs.claim refused: %s: %s", refused.Code, refused.Message)
	}

	return turnID
}

type benchSendReq struct {
	Chat string `json:"chat"`
	ID   string `json:"id"`
	Text string `json:"text"`
}

func BenchmarkAcceptedMessageCommit(b *testing.B) {
	b.Run("Single", func(b *testing.B) {
		s := startBench(b)
		chatID := newID("chat")
		s.call(b, owner, "chats.create", params{"id": chatID})

		b.ReportAllocs()

		for b.Loop() {
			s.call(b, owner, "chats.send", benchSendReq{
				Chat: chatID,
				ID:   newID("entry"),
				Text: "hello world",
			})
		}
	})

	b.Run("Concurrent16", func(b *testing.B) {
		const workers = 16

		s := startBench(b)
		chatIDs := make([]string, workers)
		for i := range workers {
			chatIDs[i] = newID("chat")
			s.call(b, owner, "chats.create", params{"id": chatIDs[i]})
		}

		b.ReportAllocs()
		b.ResetTimer()

		var (
			next   atomic.Int64
			failed atomic.Pointer[string]
			wg     sync.WaitGroup
		)

		wg.Add(workers)
		for w := range workers {
			chatID := chatIDs[w]
			go func() {
				defer wg.Done()

				for next.Add(1) <= int64(b.N) {
					encoded, err := json.Marshal(benchSendReq{
						Chat: chatID,
						ID:   newID("entry"),
						Text: "hello world",
					})
					if err != nil {
						msg := err.Error()
						failed.CompareAndSwap(nil, &msg)
						return
					}

					if _, refused := s.api.Call(context.Background(), owner, "chats.send", encoded, func(jsontext.Value) error { return nil }); refused != nil {
						msg := string(refused.Code) + ": " + refused.Message
						failed.CompareAndSwap(nil, &msg)
						return
					}
				}
			}()
		}

		wg.Wait()
		b.StopTimer()

		if msg := failed.Load(); msg != nil {
			b.Fatalf("chats.send failed: %s", *msg)
		}
	})
}

func BenchmarkLongChatReads(b *testing.B) {
	s := startBench(b)
	chatID := newID("chat")
	s.call(b, owner, "chats.create", params{"id": chatID})

	toolOutput := strings.Repeat("a", 4096)
	var lastTurnID string

	for i := range 100 {
		lastTurnID = s.completeToolTurn(
			b,
			chatID,
			"turn prompt "+strconv.Itoa(i),
			toolOutput,
			"assistant answer "+strconv.Itoa(i),
		)
	}

	readReq, err := json.Marshal(params{"chat": chatID})
	if err != nil {
		b.Fatal(err)
	}

	var initial change
	if err = json.Unmarshal(s.callRaw(b, owner, "chats.read", readReq), &initial); err != nil {
		b.Fatal(err)
	}
	if initial.Earlier == "" {
		b.Fatal("expected chats.read on 100-turn chat to report earlier cursor")
	}

	turnsReq, err := json.Marshal(params{"chat": chatID, "before": initial.Earlier})
	if err != nil {
		b.Fatal(err)
	}

	workReq, err := json.Marshal(params{"chat": chatID, "turn": lastTurnID})
	if err != nil {
		b.Fatal(err)
	}

	b.Run("ChatsRead", func(b *testing.B) {
		b.ReportAllocs()

		for b.Loop() {
			s.callRaw(b, owner, "chats.read", readReq)
		}
	})

	b.Run("TurnsList", func(b *testing.B) {
		b.ReportAllocs()

		for b.Loop() {
			s.callRaw(b, owner, "turns.list", turnsReq)
		}
	})

	b.Run("WorkList", func(b *testing.B) {
		b.ReportAllocs()

		for b.Loop() {
			s.callRaw(b, owner, "work.list", workReq)
		}
	})
}

type benchToolCallPart struct {
	Type  string            `json:"type"`
	ID    string            `json:"id"`
	Name  string            `json:"name"`
	Input map[string]string `json:"input"`
}

type benchAppendReq struct {
	Run   string              `json:"run"`
	ID    string              `json:"id"`
	Parts []benchToolCallPart `json:"parts"`
}

type benchResultReq struct {
	Run  string `json:"run"`
	Call string `json:"call"`
	Text string `json:"text"`
}

type benchTakeReq struct {
	Run   string `json:"run"`
	After string `json:"after"`
	Wait  bool   `json:"wait"`
}

func BenchmarkRunStep(b *testing.B) {
	s := startBench(b)
	chatID := newID("chat")
	s.call(b, owner, "chats.create", params{"id": chatID})

	// 50 completed turns * 4 entries (user, tool_call, tool_result, answer) = 200 prior entries.
	for i := range 50 {
		s.completeToolTurn(
			b,
			chatID,
			"prior prompt "+strconv.Itoa(i),
			"prior output",
			"prior answer "+strconv.Itoa(i),
		)
	}

	inputID := newID("entry")
	s.call(b, owner, "chats.send", params{"chat": chatID, "id": inputID, "text": "active run"})

	claimCtx, cancelClaim := context.WithCancel(context.Background())
	claimedCh := make(chan claimed, 1)
	claimDone := make(chan struct{})

	claimPayload, err := json.Marshal(params{"wait": true})
	if err != nil {
		b.Fatal(err)
	}

	go func() {
		defer close(claimDone)

		_, _ = s.api.Call(claimCtx, engine, "runs.claim", claimPayload, func(ev jsontext.Value) error {
			var c claimed
			if unmarshalErr := json.Unmarshal(ev, &c); unmarshalErr != nil {
				return unmarshalErr
			}
			claimedCh <- c
			return nil
		})
	}()

	b.Cleanup(func() {
		cancelClaim()
		<-claimDone
	})

	held := <-claimedCh
	runID := held.Run.ID
	lastEntryID := inputID

	type entryWrap struct {
		Entry struct {
			ID string `json:"id"`
		} `json:"entry"`
	}

	runStep := func(callID string) {
		b.Helper()

		s.call(b, engine, "runs.append", benchAppendReq{
			Run: runID,
			ID:  newID("entry"),
			Parts: []benchToolCallPart{{
				Type:  "tool_call",
				ID:    callID,
				Name:  "read",
				Input: map[string]string{"path": "a.txt"},
			}},
		})

		resBytes := s.call(b, engine, "runs.result", benchResultReq{
			Run:  runID,
			Call: callID,
			Text: "contents",
		})

		var wrapped entryWrap
		if unmarshalErr := json.Unmarshal(resBytes, &wrapped); unmarshalErr != nil {
			b.Fatal(unmarshalErr)
		}
		lastEntryID = wrapped.Entry.ID
	}

	// Execute 20 prior tool-call/result steps in this run before timing.
	for i := range 20 {
		runStep("init-" + strconv.Itoa(i))
	}

	b.ReportAllocs()

	step := 0
	for b.Loop() {
		step++
		runStep("step-" + strconv.Itoa(step))
		s.call(b, engine, "runs.take", benchTakeReq{
			Run:   runID,
			After: lastEntryID,
			Wait:  false,
		})
	}
}
