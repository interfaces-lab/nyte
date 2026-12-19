package app_test

import (
	"math"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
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

	r := nytetest.New(t)
	chat := nytetest.NewID("chat")

	r.Owner().Call("chats.create", params{"id": chat}).AssertOK()
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hi"}).AssertOK()
	run := claim(r).Run.ID
	second := nytetest.NewID("entry")

	for _, step := range []struct {
		id    string
		usage params
	}{
		{nytetest.NewID("entry"), params{"input": 1000, "output": 50, "cache_read": 200, "cost": 0.01}},
		{second, params{"input": 1300, "output": 80, "cache_write": 100, "cost": 0.02}},
	} {
		r.Engine().Call("runs.append", params{"run": run, "id": step.id, "parts": []params{{"type": "text", "text": "thinking it over"}}, "usage": step.usage}).AssertOK()
	}

	read := r.Owner().Call("chats.read", params{"chat": chat}).Decode[usageRead]("")

	if len(read.Runs) != 1 || read.Runs[0].Usage == nil {
		t.Fatalf("the chat shows the runs %+v, want one with its usage", read.Runs)
	}

	if got := *read.Runs[0].Usage; got.Input != 2300 || got.Output != 130 || got.CacheRead != 200 || got.CacheWrite != 100 || math.Abs(got.Cost-0.03) > 1e-9 {
		t.Errorf("the run's usage is %+v, want both responses added up", got)
	}

	if read.Chat.Context != 1480 {
		t.Errorf("the chat's context is %d, want 1480: every token of its latest response", read.Chat.Context)
	}

	entry := r.Owner().Call("entries.read", params{"chat": chat, "entry": second}).Decode[struct {
		Entry struct {
			Message struct {
				Usage *usage `json:"usage"`
			} `json:"message"`
		} `json:"entry"`
	}]("")

	if got := entry.Entry.Message.Usage; got == nil || got.Input != 1300 || got.Output != 80 {
		t.Errorf("the second response reads with the usage %+v, want its own", got)
	}

	r.Engine().Call("runs.compact", params{"run": run, "id": nytetest.NewID("entry"), "text": "they said hi"}).AssertOK()

	compacted := r.Owner().Call("chats.read", params{"chat": chat}).Decode[usageRead]("")

	if compacted.Chat.Context != 0 {
		t.Errorf("the chat's context is %d right after a compaction, want none until the next response says", compacted.Chat.Context)
	}
}
