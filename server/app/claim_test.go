package app_test

import (
	"context"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestARunThatCompactedIsClaimedAgainWithWhatItWasAsked(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	chat := newChat(r)
	asked := nytetest.NewID("entry")
	r.Owner().Call("chats.send", params{"chat": chat, "id": asked, "text": "fix the build"}).AssertOK()

	held := claims.take()
	r.Engine().Call("runs.append", params{"run": held.Run.ID, "id": nytetest.NewID("entry"), "parts": []params{{"type": "text", "text": "reading the logs"}}}).AssertOK()
	summary := nytetest.NewID("entry")
	r.Engine().Call("runs.compact", params{"run": held.Run.ID, "id": summary, "text": "the build fails on a missing import"}).AssertOK()

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	held.claim.End()

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	again := claims.take()

	var got []string
	for _, entry := range again.History {
		got = append(got, entry.ID)
	}

	if len(got) != 3 || got[0] != asked || got[2] != summary {
		t.Errorf("the run that compacted is claimed again with the history %q, want its message %s through its compaction %s", got, asked, summary)
	}
}
