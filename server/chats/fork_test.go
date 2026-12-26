package chats_test

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func TestForking(t *testing.T) {
	t.Parallel()

	t.Run("a fork copies the path up to the entry, and the two chats go on apart", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")
		s.held.Finish()
		s.say("second", "steer")
		s.claims()
		s.held.Reply("answer again")
		s.held.Finish()

		forked := newID("chat")
		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked, "entry": answer}).AssertOK()

		if got, want := s.transcript(forked), []string{"user: first", "assistant: answer"}; !slices.Equal(got, want) || len(s.entries(forked)) != len(want) {
			t.Errorf("the fork holds %d entries with the transcript %q, want only %q", len(s.entries(forked)), got, want)
		}

		if copied := s.read(forked); !slices.Equal(turns(copied), []string{"completed: first"}) || copied.Chat.Title != "first copy" {
			t.Errorf("the fork, titled %q, has the runs %q; want completed: first, titled first copy", copied.Chat.Title, turns(copied))
		}

		again := newID("chat")
		s.Owner().Call("chats.fork", params{"chat": forked, "id": again}).AssertOK()
		if title := s.read(again).Chat.Title; title != "first copy 2" {
			t.Errorf("a fork of the fork is titled %q, want first copy 2", title)
		}

		s.send(forked, "elsewhere", "steer")
		s.claims()

		if got, want := history(s.held), []string{"user: first", "assistant: answer", "user: elsewhere"}; s.held.Chat != forked || !slices.Equal(got, want) {
			t.Errorf("the engine was given chat %s with %q, want the fork with %q", s.held.Chat, got, want)
		}

		if got, want := s.transcript(s.chat), []string{"user: first", "assistant: answer", "user: second", "assistant: answer again"}; !slices.Equal(got, want) {
			t.Errorf("after the fork went on, the chat it came from reads %q, want %q", got, want)
		}
	})

	t.Run("without an entry the fork ends at the head, past every edit's other branch", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.held.Reply("answer")
		s.held.Finish()
		s.say("second", "steer")
		s.claims()
		s.held.Finish()
		s.edit("second", "second, reworded")
		s.claims()
		s.held.Reply("answer to the rewording")
		s.held.Finish()

		forked := newID("chat")
		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked}).AssertOK()

		if got, want := s.transcript(forked), s.transcript(s.chat); !slices.Equal(got, want) || len(s.entries(forked)) != len(want) {
			t.Errorf("the fork holds %d entries with the transcript %q, want only the chat's path %q", len(s.entries(forked)), got, want)
		}

		if got, want := turns(s.read(forked)), []string{"completed: first", "completed: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("the fork's runs are %q, want %q", got, want)
		}
	})

	t.Run("a resent fork answers as the first did, and an ID used for another chat is refused", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")
		s.held.Finish()

		forked := newID("chat")
		fork := params{"chat": s.chat, "id": forked, "entry": answer}

		for range 2 {
			s.Owner().Call("chats.fork", fork).AssertOK()
		}

		if got := len(s.entries(forked)); got != 2 {
			t.Errorf("after the fork was resent it holds %d entries, want 2", got)
		}

		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked, "entry": s.entry("first").ID}).AssertCode(api.CodeConflict)
		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": s.create()}).AssertCode(api.CodeConflict)
	})

	t.Run("a fork can't take part of a run still going, or leave a tool call without its result", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")
		s.held.Finish()
		s.say("second", "steer")
		s.claims()
		s.call("c1")

		for _, at := range []params{
			{"chat": s.chat, "id": newID("chat")},
			{"chat": s.chat, "id": newID("chat"), "entry": s.entry("second").ID},
		} {
			s.Owner().Call("chats.fork", at).AssertCode(api.CodeConflict)
		}

		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": newID("chat"), "entry": answer}).AssertOK()

		s.held.Respond("c1", "found")
		s.held.Finish()

		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": newID("chat"), "entry": s.entry("call c1 read").ID}).AssertCode(api.CodeConflict)
	})
}

func TestForkingARunThatSeveralMessagesStarted(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.call("c1")
	s.say("one", "steer")
	s.say("two", "steer")
	s.say("three", "steer")
	s.held.Respond("c1", "found")
	s.held.Finish()
	s.claims()
	s.held.Equals("run.input", s.entry("three").ID)
	s.held.Reply("answer")
	s.held.Finish()

	before := []string{"user: first", "assistant: call c1 read", "tool c1 read ok: found"}

	for _, c := range []struct {
		at         string
		transcript []string
		turn       string
	}{
		{"one", []string{"user: one"}, "completed: one"},
		{"two", []string{"user: one", "user: two"}, "completed: one, two"},
		{"three", []string{"user: one", "user: two", "user: three"}, "completed: one, two, three"},
		{"answer", []string{"user: one", "user: two", "user: three", "assistant: answer"}, "completed: one, two, three"},
	} {
		forked, again := newID("chat"), newID("chat")
		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked, "entry": s.entry(c.at).ID}).AssertOK()
		s.Owner().Call("chats.fork", params{"chat": forked, "id": again}).AssertOK()

		want := slices.Concat(before, c.transcript)
		for _, made := range []string{forked, again} {
			if got := s.transcript(made); !slices.Equal(got, want) {
				t.Errorf("forked at %q, the chat reads %q, want %q", c.at, got, want)
			}
			if got, want := turns(s.read(made)), []string{"completed: first", c.turn}; !slices.Equal(got, want) {
				t.Errorf("forked at %q, the chat has the runs %q, want %q", c.at, got, want)
			}
		}

		s.send(forked, "and then?", "")
		s.claims()
		if got, want := history(s.held), slices.Concat(want, []string{"user: and then?"}); s.held.Chat != forked || !slices.Equal(got, want) {
			t.Errorf("forked at %q, the engine was given chat %s with %q, want the fork with %q", c.at, s.held.Chat, got, want)
		}
		s.held.Finish()
	}
}

func TestForkRefusesDeletedChatID(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "")
	s.claims()
	s.held.Reply("answer")
	s.held.Finish()

	deleted := s.create()
	s.Owner().Call("chats.delete", params{"chat": deleted}).AssertOK()

	s.Owner().Call("chats.fork", params{"chat": s.chat, "id": deleted}).AssertCode(api.CodeConflict)
	s.Owner().Call("chats.read", params{"chat": deleted}).AssertCode(api.CodeNotFound)
	s.Owner().Call("chats.list", params{}).JSON().Count("chats", 1).Equals("chats.0.id", s.chat)
}
