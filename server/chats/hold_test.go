package chats_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func (s *scene) failsFor(class string) {
	s.t.Helper()

	s.held.Call("runs.finish", params{"error": "refused", "failure": class}).AssertOK()
	s.held.End()
}

func (s *scene) stands(held bool, runs []string, waiting ...string) {
	s.t.Helper()

	seen := s.read(s.chat)
	inbox := make([]string, len(seen.Inbox))
	for i, item := range seen.Inbox {
		inbox[i] = item.Text
	}
	if seen.Chat.Held != held || !slices.Equal(turns(seen), runs) || !slices.Equal(inbox, waiting) {
		s.t.Errorf("want runs %q and %q waiting with held %v, but the chat has %q and %q with held %v", runs, waiting, held, turns(seen), inbox, seen.Chat.Held)
	}
}

func TestARunThatFailsForWhatTheNextWouldHitTooHoldsTheQueue(t *testing.T) {
	t.Parallel()

	for class, held := range map[string]bool{
		"quota": true, "auth": true, "context_window": true,
		"rate_limit": false, "overloaded": false, "network": false, "provider": false, "runner": false,
	} {
		t.Run(class, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("first", "steer")
			s.claims()
			s.say("later", "queue")
			s.say("after that", "queue")
			s.failsFor(class)

			if !held {
				s.stands(false, []string{"failed: first", "queued: later"}, "after that")
				return
			}
			s.stands(true, []string{"failed: first"}, "later", "after that")
			s.deliver()
			s.claims()
			s.stands(false, []string{"failed: first", "running: later"}, "after that")
			s.failsFor(class)
			s.stands(true, []string{"failed: first", "failed: later"}, "after that")
		})
	}
}

func TestAFailedRunWithNothingWaitingHoldsNothing(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.failsFor("quota")
	s.stands(false, []string{"failed: first"})
	s.say("again", "queue")
	s.stands(false, []string{"failed: first", "queued: again"})
}

func TestAHeldQueueWaitsForTheOwnerAfterTryAgainAndACompaction(t *testing.T) {
	t.Parallel()

	t.Run("Try Again", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.say("later", "queue")
		s.say("also", "steer")
		s.failsFor("auth")
		s.stands(true, []string{"failed: first"}, "later", "also")

		s.retry()
		s.claims()
		if took := s.takes(); len(took) > 0 {
			t.Errorf("the run tried again took %q, which the owner didn't send on", took)
		}
		s.held.Reply("done")
		s.held.Finish()
		s.stands(true, []string{"completed: first"}, "later", "also")

		s.deliver()
		s.stands(false, []string{"completed: first", "queued: also"}, "later")
	})

	t.Run("a compaction", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.held.Reply("on it")
		s.say("later", "queue")
		s.failsFor("context_window")

		compacting := s.Owner().Watch("chats.compact", params{"chat": s.chat, "id": newID("entry")})
		s.claims()
		s.held.Finish()
		compacting.End()

		if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 1 {
			t.Errorf("want the queue still held after the compaction, but held is %v with %+v waiting", seen.Chat.Held, seen.Inbox)
		}
	})
}

func TestAReportReachesARunTriedAgainPastTheQueueItHolds(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.say("mine", "steer")
	s.failsFor("quota")
	s.retry()
	s.claims()
	s.engine.Call("runs.report", params{"chat": s.chat, "command": "make", "text": "built", "outcome": "ok"}).AssertOK()

	took := s.takes()
	if len(took) != 1 || !strings.Contains(took[0], "built") {
		t.Errorf("the run took %q, want only the report, and the owner's message left waiting", took)
	}
}

func (s *scene) goes() bool {
	return slices.ContainsFunc(s.read(s.chat).Runs, func(r run) bool { return r.EndedAt == "" && !r.Partial })
}

func TestStoppingARunTriedAgainLeavesTheQueueItsFailureHeld(t *testing.T) {
	t.Parallel()

	stopped := func(t *testing.T, before func(*scene)) *scene {
		t.Helper()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.say("held steer", "steer")
		s.say("later", "queue")
		s.failsFor("quota")
		s.retry()
		before(s)
		s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.live(), "keep": true}).AssertOK()
		return s
	}

	for name, before := range map[string]func(*scene){
		"before it is claimed":  func(*scene) {},
		"before it answers":     func(s *scene) { s.claims() },
		"after it has answered": func(s *scene) { s.claims(); s.held.Reply("on it") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			s := stopped(t, before)
			seen := s.read(s.chat)
			if len(seen.Inbox) != 2 || !seen.Chat.Held {
				t.Errorf("want both messages still held, but held is %v with %+v waiting and runs %q", seen.Chat.Held, seen.Inbox, turns(seen))
			}
			if s.goes() {
				t.Errorf("the queue started by itself: %q", turns(seen))
			}
		})
	}

	t.Run("a message sent meanwhile", func(t *testing.T) {
		t.Parallel()

		s := stopped(t, func(s *scene) { s.claims(); s.held.Reply("on it"); s.say("go on", "steer") })
		if !s.goes() || s.read(s.chat).Chat.Held {
			t.Errorf("want the steers to go on, which the owner's message sent on, but the chat has %q", turns(s.read(s.chat)))
		}
	})
}

func TestARunTheOwnerStopsSaysWhetherTheSteersWaitingAreHeld(t *testing.T) {
	t.Parallel()

	for name, test := range map[string]struct {
		before func(*scene)
		free   bool
	}{
		"a steer sent the run is free while it stops":                       {func(*scene) {}, true},
		"a steer a failure held stays held while the run tried again stops": {func(s *scene) { s.failsFor("quota"); s.retry(); s.claims() }, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("first", "steer")
			s.claims()
			s.say("also", "steer")
			test.before(s)
			tool, stopped := s.stopsWhileRunning("c1")

			seen := s.read(s.chat)
			if last := seen.Runs[len(seen.Runs)-1]; last.Status != "stopping" || !seen.Chat.Held || last.SteersFree != test.free {
				t.Errorf("the run is %s with held %v and steers_free %v, want it stopping and held with steers_free %v", last.Status, seen.Chat.Held, last.SteersFree, test.free)
			}
			s.ends(tool, stopped)
		})
	}
}

func TestStoppingACompactionLeavesAHeldQueue(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.held.Reply("on it")
	s.say("also", "steer")
	s.failsFor("context_window")
	s.Owner().Watch("chats.compact", params{"chat": s.chat, "id": newID("entry")})
	s.claims()
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).AssertOK()

	if seen := s.read(s.chat); !seen.Chat.Held || len(seen.Inbox) != 1 {
		t.Errorf("want the queue still held, but held is %v with %+v waiting", seen.Chat.Held, seen.Inbox)
	}
}

func TestAnAgentsMessageRunsInAHeldSubagentPastTheOwnersQueue(t *testing.T) {
	t.Parallel()

	s := play(t)
	parent, child := s.chat, s.delegating()
	s.claims()
	s.held.Reply("looking")
	s.send(child, "mine", "queue")
	s.Owner().Call("runs.stop", params{"chat": child, "run": s.held.ID}).AssertOK()

	s.say("go on", "steer")
	s.claims()
	s.held.Append(enginetest.ToolCall("c2", "send", params{"chat": child, "text": "look again"})).AssertOK()
	s.held.Call("tools.call", params{"call": "c2"}).AssertOK()

	s.chat = child
	if seen := s.read(child); !s.goes() || !seen.Chat.Held || len(seen.Inbox) != 1 || seen.Inbox[0].Text != "mine" {
		t.Errorf("want the agent's message going and the owner's held, but held is %v with %+v waiting and runs %q", seen.Chat.Held, seen.Inbox, turns(seen))
	}
	s.chat = parent
}

func TestAHoldEndsWithTheLastOfTheOwnersMessagesAndTheReportsGoOn(t *testing.T) {
	t.Parallel()

	// reporting is a chat with a run going and the report of a subagent waiting.
	reporting := func(t *testing.T, answered bool) *scene {
		t.Helper()

		s := play(t)
		s.say("go", "")
		s.claims()
		inner := s.engine.Delegate(params{"chat": s.chat, "task": "look", "background": true})
		s.held.Reply("on it")
		s.held.Finish()
		s.say("again", "")
		s.claims()
		if answered {
			s.held.Reply("on it again")
		}
		inner.Reply("found it")
		inner.Finish()
		return s
	}
	goesOn := func(t *testing.T, s *scene) {
		t.Helper()

		if seen := s.read(s.chat); seen.Chat.Held || len(seen.Inbox) > 0 || !s.goes() {
			t.Errorf("want a run with the report, but held is %v with %+v waiting and runs %q", seen.Chat.Held, seen.Inbox, turns(seen))
		}
	}

	t.Run("removed", func(t *testing.T) {
		t.Parallel()

		s := reporting(t, true)
		s.say("later", "queue")
		s.failsFor("quota")
		if s.goes() {
			t.Fatal("the held chat went on by itself")
		}
		s.remove("later")
		goesOn(t, s)
	})
	t.Run("taken back", func(t *testing.T) {
		t.Parallel()

		s := reporting(t, false)
		s.stop()
		goesOn(t, s)
	})
	t.Run("a run that fails", func(t *testing.T) {
		t.Parallel()

		s := reporting(t, true)
		s.failsFor("quota")
		goesOn(t, s)
	})
	t.Run("an edit stops the run", func(t *testing.T) {
		t.Parallel()

		s := reporting(t, true)
		s.edit("again", "once more")
		if seen := s.read(s.chat); !s.goes() || !slices.Contains(turns(seen), "queued: once more") {
			t.Errorf("want the edited message going, but the runs are %q", turns(seen))
		}
	})
}
