package app_test

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"math"
	"testing"
	"uuid"
)

type usage struct {
	Input      int64   `json:"input"`
	Output     int64   `json:"output"`
	CacheRead  int64   `json:"cache_read"`
	CacheWrite int64   `json:"cache_write"`
	Cost       float64 `json:"cost"`
}

type usageRead struct {
	Chat struct {
		Context int `json:"context"`
	} `json:"chat"`
	Runs []struct {
		Usage *usage `json:"usage"`
	} `json:"runs"`
}

func TestARunAddsUpItsUsageAndTheChatShowsHowFullItsContextIs(t *testing.T) {
	t.Parallel()

	r := serve(t)
	chat := "chat_" + uuid.NewV7().String()

	for _, step := range []struct {
		method string
		input  params
	}{
		{"chats.create", params{"id": chat}},
		{"chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hi"}},
	} {
		if err := r.owner.Call(t.Context(), step.method, step.input, nil); err != nil {
			t.Fatalf("%s: %v", step.method, err)
		}
	}

	claimed := make(chan string, 1)

	go func() {
		_ = r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
			var got struct {
				Run struct {
					ID string `json:"id"`
				} `json:"run"`
			}

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			claimed <- got.Run.ID

			return nil
		}, nil)
	}()

	run := <-claimed
	second := "entry_" + uuid.NewV7().String()

	for _, step := range []struct {
		id    string
		usage params
	}{
		{"entry_" + uuid.NewV7().String(), params{"input": 1000, "output": 50, "cache_read": 200, "cost": 0.01}},
		{second, params{"input": 1300, "output": 80, "cache_write": 100, "cost": 0.02}},
	} {
		if err := r.engine.Call(t.Context(), "runs.append", params{"run": run, "id": step.id, "parts": []params{{"type": "text", "text": "thinking it over"}}, "usage": step.usage}, nil); err != nil {
			t.Fatalf("runs.append: %v", err)
		}
	}

	var read usageRead
	if err := r.owner.Call(t.Context(), "chats.read", params{"chat": chat}, &read); err != nil {
		t.Fatal(err)
	}

	if len(read.Runs) != 1 || read.Runs[0].Usage == nil {
		t.Fatalf("the chat shows the runs %+v, want one with its usage", read.Runs)
	}

	if got := *read.Runs[0].Usage; got.Input != 2300 || got.Output != 130 || got.CacheRead != 200 || got.CacheWrite != 100 || math.Abs(got.Cost-0.03) > 1e-9 {
		t.Errorf("the run's usage is %+v, want both responses added up", got)
	}

	if read.Chat.Context != 1480 {
		t.Errorf("the chat's context is %d, want 1480: every token of its latest response", read.Chat.Context)
	}

	var entry struct {
		Entry struct {
			Message struct {
				Usage *usage `json:"usage"`
			} `json:"message"`
		} `json:"entry"`
	}

	if err := r.owner.Call(t.Context(), "entries.read", params{"chat": chat, "entry": second}, &entry); err != nil {
		t.Fatal(err)
	}

	if got := entry.Entry.Message.Usage; got == nil || got.Input != 1300 || got.Output != 80 {
		t.Errorf("the second response reads with the usage %+v, want its own", got)
	}

	if err := r.engine.Call(t.Context(), "runs.compact", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "text": "they said hi"}, nil); err != nil {
		t.Fatalf("runs.compact: %v", err)
	}

	var compacted usageRead
	if err := r.owner.Call(t.Context(), "chats.read", params{"chat": chat}, &compacted); err != nil {
		t.Fatal(err)
	}

	if compacted.Chat.Context != 0 {
		t.Errorf("the chat's context is %d right after a compaction, want none until the next response says", compacted.Chat.Context)
	}
}
