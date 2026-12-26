package chats_test

import (
	"slices"
	"testing"
)

func TestAFailedRunGoesOnFromItsEntriesWhenItIsTriedAgain(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	failed := s.held.ID
	s.call("call_1")
	s.held.Respond("call_1", "the log")
	s.held.Progress("text_1", "text", "I am looking at")
	s.held.Fail("the model is overloaded")

	saved := s.transcript(s.chat)
	waiting := s.engine.Watch("runs.claim", params{"wait": true})
	retry := params{"chat": s.chat, "run": failed}
	s.Owner().Call("runs.retry", retry).AssertOK()
	s.Owner().Call("runs.retry", retry).AssertOK()
	waiting.Next().Equals("run.id", failed)

	if runs := s.read(s.chat).Runs; len(runs) != 1 || runs[0].Status != "running" {
		t.Errorf("want the same run going again, but the chat's runs are %+v", runs)
	}
	if now := s.transcript(s.chat); !slices.Equal(now, saved[:len(saved)-1]) {
		t.Errorf("want the chat to go on from %q, but it is at %q", saved[:len(saved)-1], now)
	}

	waiting.Cancel()
}

func TestOnlyTheNewestRunOfAChatIsTriedAgainAndOnlyOnceItFailed(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "")
	s.claims()
	first := s.held.ID
	s.held.Fail("the model is overloaded")
	s.say("second", "")
	s.claims()
	s.held.Finish()

	s.Owner().Call("runs.retry", params{"chat": s.chat, "run": first}).AssertCode("conflict")
	s.Owner().Call("runs.retry", params{"chat": s.chat, "run": s.held.ID}).AssertCode("conflict")
}
