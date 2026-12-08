package app_test

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
)

type claimEvent struct {
	Run struct {
		ID     string `json:"id"`
		Before string `json:"before"`
	} `json:"run"`
	History []struct {
		ID string `json:"id"`
	} `json:"history"`
	Compact *struct {
		ID           string `json:"id"`
		Instructions string `json:"instructions"`
	} `json:"compact"`
}

type entryAnswer struct {
	Entry struct {
		ID      string `json:"id"`
		Message struct {
			Role  string `json:"role"`
			Parts []struct {
				Text string `json:"text"`
			} `json:"parts"`
		} `json:"message"`
	} `json:"entry"`
}

func (r rig) claims(t *testing.T) <-chan claimEvent {
	t.Helper()

	claimed := make(chan claimEvent, 8)

	var next func()

	next = func() {
		go func() {
			opened := false

			_ = r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
				var got claimEvent
				if err := json.Unmarshal(event, &got); err != nil {
					return err
				}

				if !opened {
					opened = true
					next()
				}

				claimed <- got

				return nil
			}, nil)
		}()
	}

	next()

	return claimed
}

func (r rig) must(t *testing.T, caller string, method string, input params, result any) {
	t.Helper()

	c := r.owner
	if caller == "engine" {
		c = r.engine
	}

	if err := c.Call(t.Context(), method, input, result); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

func next(t *testing.T, claimed <-chan claimEvent) claimEvent {
	t.Helper()

	select {
	case got := <-claimed:
		return got
	case <-time.After(30 * time.Second):
		t.Fatal("no run was queued for the engine within 30s")

		return claimEvent{}
	}
}

func (r rig) chat(t *testing.T) string {
	t.Helper()

	made := "chat_" + uuid.NewV7().String()
	r.must(t, "owner", "chats.create", params{"id": made}, nil)

	return made
}

func (r rig) compacting(t *testing.T, input params) <-chan error {
	t.Helper()

	done := make(chan error, 1)

	go func() {
		var got entryAnswer

		err := r.owner.Call(t.Context(), "chats.compact", input, &got)
		if err == nil && (got.Entry.ID != input["id"] || got.Entry.Message.Role != "compaction") {
			err = errors.New("chats.compact answered with the entry " + got.Entry.ID + " of role " + got.Entry.Message.Role)
		}

		done <- err
	}()

	return done
}

func TestCompactAnswersWithTheCompactionAndSteersLandTogetherAfterIt(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claimed := r.claims(t)
	chat := r.chat(t)

	r.must(t, "owner", "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hi"}, nil)

	first := next(t, claimed)
	if first.Compact != nil {
		t.Errorf("a run started by a message claims as a compaction: %+v", first.Compact)
	}

	r.must(t, "engine", "runs.append", params{"run": first.Run.ID, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "text", "text": "hello"}}}, nil)
	r.must(t, "engine", "runs.finish", params{"run": first.Run.ID}, nil)

	summary := "entry_" + uuid.NewV7().String()
	done := r.compacting(t, params{"chat": chat, "id": summary, "instructions": "keep the names"})

	compaction := next(t, claimed)
	if compaction.Compact == nil || compaction.Compact.ID != summary || compaction.Compact.Instructions != "keep the names" || len(compaction.History) == 0 {
		t.Fatalf("the compaction run claims with %+v and %d entries of history, want its id, its instructions and the chat so far", compaction.Compact, len(compaction.History))
	}

	steered := []string{"entry_" + uuid.NewV7().String(), "entry_" + uuid.NewV7().String()}
	r.must(t, "owner", "chats.send", params{"chat": chat, "id": steered[0], "text": "and then?"}, nil)
	r.must(t, "owner", "chats.send", params{"chat": chat, "id": steered[1], "text": "and after that?"}, nil)

	var took struct {
		Entries []struct {
			ID string `json:"id"`
		} `json:"entries"`
	}

	r.must(t, "engine", "runs.take", params{"run": compaction.Run.ID, "after": compaction.History[len(compaction.History)-1].ID}, &took)

	if len(took.Entries) != 0 {
		t.Errorf("a message steered during the compaction landed in it: %+v", took.Entries)
	}

	var read struct {
		Inbox []struct {
			ID       string `json:"id"`
			Delivery string `json:"delivery"`
		} `json:"inbox"`
	}

	r.must(t, "owner", "chats.read", params{"chat": chat}, &read)

	if len(read.Inbox) != 2 || read.Inbox[0].Delivery != "steer" || read.Inbox[1].Delivery != "steer" {
		t.Errorf("the inbox holds %+v, want both messages waiting as the steers they were sent as", read.Inbox)
	}

	select {
	case err := <-done:
		t.Fatalf("chats.compact answered %v before the compaction landed", err)
	default:
	}

	r.must(t, "engine", "runs.compact", params{"run": compaction.Run.ID, "id": summary, "text": "they said hi"}, nil)
	r.must(t, "engine", "runs.finish", params{"run": compaction.Run.ID}, nil)

	if err := <-done; err != nil {
		t.Fatalf("chats.compact answered %v, want the compaction", err)
	}

	after := next(t, claimed)
	if after.Compact != nil {
		t.Errorf("the run after the compaction claims as another compaction: %+v", after.Compact)
	}

	var landed []string
	for _, entry := range after.History {
		if slices.Contains(steered, entry.ID) {
			landed = append(landed, entry.ID)
		}
	}

	if !slices.Equal(landed, steered) {
		t.Errorf("the run after the compaction holds %q of the steered messages, want both, in the order they were sent", landed)
	}

	if err := <-r.compacting(t, params{"chat": chat, "id": summary, "instructions": "keep the names"}); err != nil {
		t.Errorf("chats.compact sent again with the same id answered %v, want the same compaction", err)
	}
}

func TestCompactFailsWhileARunIsGoing(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claimed := r.claims(t)
	chat := r.chat(t)

	r.must(t, "owner", "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hi"}, nil)

	going := next(t, claimed)

	var err error

	select {
	case err = <-r.compacting(t, params{"chat": chat, "id": "entry_" + uuid.NewV7().String()}):
	case <-time.After(30 * time.Second):
		t.Fatal("chats.compact didn't answer within 30s while a run was going, want it refused at once")
	}

	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
		t.Fatalf("chats.compact while a run is going answered %v, want conflict", err)
	}

	steered := "entry_" + uuid.NewV7().String()
	r.must(t, "owner", "chats.send", params{"chat": chat, "id": steered, "text": "and then?"}, nil)

	var read struct {
		Inbox []struct {
			ID       string `json:"id"`
			Delivery string `json:"delivery"`
		} `json:"inbox"`
	}

	r.must(t, "owner", "chats.read", params{"chat": chat}, &read)

	if len(read.Inbox) != 1 || read.Inbox[0].Delivery != "steer" {
		t.Errorf("after the refused compaction the inbox holds %+v, want the message waiting as the steer it was sent as", read.Inbox)
	}

	r.must(t, "engine", "runs.finish", params{"run": going.Run.ID}, nil)

	if after := next(t, claimed); after.Compact != nil {
		t.Errorf("the run after the refused compaction claims as a compaction: %+v", after.Compact)
	}
}

func TestACompactionThatDoesntLandAnswersWithWhy(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claimed := r.claims(t)
	chat := r.chat(t)

	r.must(t, "owner", "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hi"}, nil)

	first := next(t, claimed)
	r.must(t, "engine", "runs.finish", params{"run": first.Run.ID}, nil)

	done := r.compacting(t, params{"chat": chat, "id": "entry_" + uuid.NewV7().String()})
	compaction := next(t, claimed)

	r.must(t, "engine", "runs.finish", params{"run": compaction.Run.ID, "error": "the model is overloaded"}, nil)

	err := <-done
	if refused, ok := errors.AsType[*api.Error](err); !ok || !strings.Contains(refused.Message, "the model is overloaded") {
		t.Errorf("chats.compact answered %v when its run failed, want the run's error", err)
	}
}
