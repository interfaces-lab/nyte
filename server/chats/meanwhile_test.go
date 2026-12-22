package chats_test

import (
	"database/sql"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

// meanwhile makes requests while something else writes to the database, so each
// is still on its way to disk when the next arrives.
func (s *scene) meanwhile(requests ...func() *nytetest.Stream) []*nytetest.Result {
	s.T().Helper()

	db, err := sql.Open("sqlite", filepath.Join(s.Home(), "nyte.db"))
	if err != nil {
		s.T().Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.ExecContext(s.T().Context(), "BEGIN IMMEDIATE"); err != nil {
		s.T().Fatal(err)
	}
	sent := make([]*nytetest.Stream, len(requests))
	for i, request := range requests {
		sent[i] = request()
		for range 20 {
			s.Owner().Call("chats.list", params{}).AssertOK()
		}
	}
	if _, err := db.ExecContext(s.T().Context(), "ROLLBACK"); err != nil {
		s.T().Fatal(err)
	}
	answers := make([]*nytetest.Result, len(sent))
	for i, stream := range sent {
		answers[i] = stream.End()
	}
	return answers
}

func TestAMessageEditedWhileItLandsLandsAsEdited(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("first", "")
	s.claims()
	item := s.say("old", "steer")

	answers := s.meanwhile(
		func() *nytetest.Stream {
			return s.Owner().Watch("inbox.edit", params{"chat": s.chat, "item": item, "text": "new"})
		},
		func() *nytetest.Stream { return s.held.Watch("runs.take", params{"after": first}) },
	)
	answers[1].AssertOK()

	if got := s.transcript(s.chat); answers[0].Err() == nil && slices.Contains(got, "user: old") {
		t.Errorf("the edit was accepted, and the chat reads %q", got)
	}
}

func TestACallAnsweredWhileItStartsHasOneResult(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Append(called("a", "wait")).AssertOK()
	slow := extensiontest.Register(s.App, params{"name": "slow", "tools": []params{{"name": "wait", "description": "Wait.", "input": params{"type": "object"}}}})
	slow.Respond("wait", func(*extensiontest.Call) any { return params{"output": "two", "outcome": "ok"} })

	s.meanwhile(
		func() *nytetest.Stream { return s.held.Watch("runs.result", params{"call": "a", "text": "one"}) },
		func() *nytetest.Stream { return s.held.Watch("tools.call", params{"call": "a"}) },
	)

	results := 0
	for _, line := range s.transcript(s.chat) {
		if strings.HasPrefix(line, "tool a ") {
			results++
		}
	}
	if results != 1 {
		t.Errorf("the chat reads %q, want one result of the call", s.transcript(s.chat))
	}
}

func TestTakeReadsFromAnyEntryOfTheBranchAndLandsNothingOtherwise(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("first", "")
	s.claims()
	s.held.Reply("reply")
	s.held.Finish()
	s.say("second", "")
	s.claims()

	if got := s.held.Call("runs.take", params{"after": first}).Decode[[]entry]("entries"); len(got) != 2 {
		t.Errorf("from the run before it, runs.take read %d entries, want the reply and the second message", len(got))
	}

	s.say("wait", "steer")
	head := s.read(s.chat).Head
	s.held.Call("runs.take", params{"after": newID("entry")}).AssertCode("bad_request")

	if now := s.read(s.chat); len(now.Inbox) != 1 || now.Head != head {
		t.Errorf("a refused runs.take left %d messages waiting and the head at %s, want 1 and %s", len(now.Inbox), now.Head, head)
	}
}
