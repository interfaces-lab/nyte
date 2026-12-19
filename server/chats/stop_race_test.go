package chats_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

// The owner's Stop that lands while the run is already ending, because its
// engine finished, failed or let go, is still the owner's Stop: the run reads
// stopped, as a stop wins over an end asked first, and what runs.stop
// promises the owner happens. A tool the engine runs itself keeps the run
// ending until the test answers it.
func TestTheOwnersStopThatLandsWhileTheRunEndsIsStillTheOwners(t *testing.T) {
	t.Parallel()

	ending := func(t *testing.T, answer bool, finish params) (*scene, *nytetest.Stream, *nytetest.Stream) {
		t.Helper()

		s := play(t)
		s.say("go", "")
		s.claims()
		if answer {
			s.held.Reply("on it")
		}

		slow := extensiontest.Register(s.App, params{"name": "slow", "tools": []params{{"name": "wait", "description": "Wait until told.", "input": params{"type": "object"}}}})
		s.held.Watch("tools.run", params{"call": "x1", "name": "wait", "input": params{}})
		tool := slow.Await("wait")

		finished := s.held.Watch("runs.finish", finish)
		s.held.End()

		stopped := s.stopsAfter(tool)

		return s, finished, stopped
	}

	t.Run("a steer sent before the Stop starts the next run once it answers", func(t *testing.T) {
		t.Parallel()

		s, finished, stopped := ending(t, true, params{})
		stopped.End().AssertOK()
		finished.End().AssertOK()

		seen := s.read(s.chat)
		if len(seen.Runs) != 2 || seen.Runs[0].Status != "stopped" || seen.Chat.Held || len(seen.Inbox) != 0 {
			t.Fatalf("after the Stop the chat has runs %+v, held %t and inbox %+v, want the run stopped and the steer starting the next, nothing held", seen.Runs, seen.Chat.Held, seen.Inbox)
		}
		s.claims()
		if got := history(s.held); got[len(got)-1] != "user: more" {
			t.Errorf("the next run's history is %q, want it to end with the steer", got)
		}
	})

	t.Run("a run that answered nothing is taken back", func(t *testing.T) {
		t.Parallel()

		s, finished, stopped := ending(t, false, params{"error": "the model refused"})
		taken := stopped.End().Decode[[]withdrawn]("withdrawn")
		// The run it ended left the chat, as any run taken back does.
		finished.End().AssertCode(api.CodeNotFound)

		if len(taken) != 2 || taken[0].Text != "go" || taken[1].Text != "more" {
			t.Errorf("runs.stop took back %+v, want go and the steer more", taken)
		}
		if seen := s.read(s.chat); len(seen.Runs) != 0 || len(seen.Inbox) != 0 || seen.Chat.Held {
			t.Errorf("after the Stop the chat has runs %+v, held %t and inbox %+v, want it as it was before go", seen.Runs, seen.Chat.Held, seen.Inbox)
		}
	})
}

// stopsAfter sends a steer to the ending run, has the owner stop it, and
// once the run reads stopping lets tool, which kept it ending, answer.
func (s *scene) stopsAfter(tool *extensiontest.Call) *nytetest.Stream {
	s.t.Helper()

	s.say("more", "steer")
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	watching.Until(func(j *nytetest.JSON) bool { return j.Count("runs", 1).String("runs.0.status") == "stopping" })
	watching.Cancel()
	s.ends(tool, stopped)

	return stopped
}
