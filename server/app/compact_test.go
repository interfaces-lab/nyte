package app_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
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

func claim(r *nytetest.App) claimEvent {
	r.T().Helper()
	return r.Engine().Watch("runs.claim", params{"wait": true}).Next().Decode[claimEvent]("")
}

func newChat(r *nytetest.App) string {
	r.T().Helper()
	made := nytetest.NewID("chat")
	r.Owner().Call("chats.create", params{"id": made}).AssertOK()
	return made
}

func TestCompactAnswersWithTheCompactionAndSteersLandTogetherAfterIt(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hi"}).AssertOK()

	first := claim(r)
	if first.Compact != nil {
		t.Errorf("a run started by a message claims as a compaction: %+v", first.Compact)
	}

	r.Engine().Call("runs.append", params{"run": first.Run.ID, "id": nytetest.NewID("entry"), "parts": []params{{"type": "text", "text": "hello"}}}).AssertOK()
	r.Engine().Call("runs.finish", params{"run": first.Run.ID}).AssertOK()

	summary := nytetest.NewID("entry")
	done := r.Owner().Watch("chats.compact", params{"chat": chat, "id": summary, "instructions": "keep the names"})

	compaction := claim(r)
	if compaction.Compact == nil || compaction.Compact.ID != summary || compaction.Compact.Instructions != "keep the names" || len(compaction.History) == 0 {
		t.Fatalf("the compaction run claims with %+v and %d entries of history, want its id, its instructions and the chat so far", compaction.Compact, len(compaction.History))
	}

	steered := []string{nytetest.NewID("entry"), nytetest.NewID("entry")}
	r.Owner().Call("chats.send", params{"chat": chat, "id": steered[0], "text": "and then?"}).AssertOK()
	r.Owner().Call("chats.send", params{"chat": chat, "id": steered[1], "text": "and after that?"}).AssertOK()

	r.Engine().Call("runs.take", params{"run": compaction.Run.ID, "after": compaction.History[len(compaction.History)-1].ID}).JSON().Count("entries", 0)
	r.Owner().Call("chats.read", params{"chat": chat}).JSON().Count("inbox", 2).Each("inbox", func(j *nytetest.JSON) { j.Equals("delivery", "steer") })

	if done.Answered() {
		t.Fatal("chats.compact answered before the compaction landed")
	}
	r.Engine().Call("runs.compact", params{"run": compaction.Run.ID, "id": summary, "text": "they said hi"}).AssertOK()
	r.Engine().Call("runs.finish", params{"run": compaction.Run.ID}).AssertOK()

	done.End().JSON().Equals("entry.id", summary).Equals("entry.message.role", "compaction")
	after := claim(r)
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

	r.Owner().Call("chats.compact", params{"chat": chat, "id": summary, "instructions": "keep the names"}).JSON().Equals("entry.id", summary).Equals("entry.message.role", "compaction")
}

func TestCompactFailsWhileARunIsGoing(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hi"}).AssertOK()

	going := claim(r)

	r.Owner().Call("chats.compact", params{"chat": chat, "id": nytetest.NewID("entry")}).AssertCode(api.CodeConflict)
	steered := nytetest.NewID("entry")
	r.Owner().Call("chats.send", params{"chat": chat, "id": steered, "text": "and then?"}).AssertOK()

	r.Owner().Call("chats.read", params{"chat": chat}).JSON().Count("inbox", 1).Equals("inbox.0.delivery", "steer")

	r.Engine().Call("runs.finish", params{"run": going.Run.ID}).AssertOK()

	if after := claim(r); after.Compact != nil {
		t.Errorf("the run after the refused compaction claims as a compaction: %+v", after.Compact)
	}
}

func TestACompactionThatDoesntLandAnswersWithWhy(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hi"}).AssertOK()

	first := claim(r)
	r.Engine().Call("runs.finish", params{"run": first.Run.ID}).AssertOK()

	done := r.Owner().Watch("chats.compact", params{"chat": chat, "id": nytetest.NewID("entry")})
	compaction := claim(r)

	r.Engine().Call("runs.finish", params{"run": compaction.Run.ID, "error": "the model is overloaded"}).AssertOK()

	err := done.End().Err()
	if err == nil || !strings.Contains(err.Message, "the model is overloaded") {
		t.Errorf("chats.compact answered %v when its run failed, want the run's error", err)
	}
}
