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
		answer := s.reply(s.held, "answer")
		s.finishes()
		s.say("second", "steer")
		s.claims()
		s.reply(s.held, "answer again")
		s.finishes()

		forked := newID("chat")
		ask[written](s.server, owner, "chats.fork", params{"chat": s.chat, "id": forked, "entry": answer.ID})

		copied := s.read(forked)

		if got, want := transcript(t, copied), []string{"user: first", "assistant: answer"}; !slices.Equal(got, want) || len(copied.Entries) != len(want) {
			t.Errorf("the fork holds %d entries with the transcript %q, want only %q", len(copied.Entries), got, want)
		}

		if got, want := turns(copied), []string{"completed: first"}; !slices.Equal(got, want) || copied.Chat.Title != "first" {
			t.Errorf("the fork, titled %q, has the runs %q; want %q, titled first", copied.Chat.Title, got, want)
		}

		s.send(forked, "elsewhere", "steer")
		s.claims()

		var history []string

		for _, e := range s.held.History {
			history = append(history, e.line())
		}

		if want := []string{"user: first", "assistant: answer", "user: elsewhere"}; s.held.Chat.ID != forked || !slices.Equal(history, want) {
			t.Errorf("the engine was given chat %s with %q, want the fork with %q", s.held.Chat.ID, history, want)
		}

		if got, want := transcript(t, s.read(s.chat)), []string{"user: first", "assistant: answer", "user: second", "assistant: answer again"}; !slices.Equal(got, want) {
			t.Errorf("after the fork went on, the chat it came from reads %q, want %q", got, want)
		}
	})

	t.Run("without an entry the fork ends at the head, past every edit's other branch", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.reply(s.held, "answer")
		s.finishes()
		s.say("second", "steer")
		s.claims()
		s.finishes()
		s.edit("second", "second, reworded")
		s.claims()
		s.reply(s.held, "answer to the rewording")
		s.finishes()

		forked := newID("chat")
		ask[written](s.server, owner, "chats.fork", params{"chat": s.chat, "id": forked})

		copied := s.read(forked)

		if got, want := transcript(t, copied), transcript(t, s.read(s.chat)); !slices.Equal(got, want) || len(copied.Entries) != len(want) {
			t.Errorf("the fork holds %d entries with the transcript %q, want only the chat's path %q", len(copied.Entries), got, want)
		}

		if got, want := turns(copied), []string{"completed: first", "completed: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("the fork's runs are %q, want %q", got, want)
		}
	})

	t.Run("a resent fork answers as the first did, and an ID used for another chat is refused", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.reply(s.held, "answer")
		s.finishes()

		forked := newID("chat")
		fork := params{"chat": s.chat, "id": forked, "entry": answer.ID}
		ask[written](s.server, owner, "chats.fork", fork)
		ask[written](s.server, owner, "chats.fork", fork)

		if got := len(s.read(forked).Entries); got != 2 {
			t.Errorf("after the fork was resent it holds %d entries, want 2", got)
		}

		elsewhere := params{"chat": s.chat, "id": forked, "entry": s.entry("first")}
		if refused := refusal(s.server, owner, "chats.fork", elsewhere); refused.Code != api.CodeConflict {
			t.Errorf("forking from another entry under a used ID was refused with %s, want conflict", refused.Code)
		}

		taken := params{"chat": s.chat, "id": s.create()}
		if refused := refusal(s.server, owner, "chats.fork", taken); refused.Code != api.CodeConflict {
			t.Errorf("forking under the ID of a chat made with chats.create was refused with %s, want conflict", refused.Code)
		}
	})

	t.Run("a fork can't take part of a run still going, or leave a tool call without its result", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.reply(s.held, "answer")
		s.finishes()
		s.say("second", "steer")
		s.claims()

		if refused := s.tell("runs.append", params{"parts": []params{called("c1", "read")}}); refused != nil {
			t.Fatal(refused.Message)
		}

		for _, at := range []params{
			{"chat": s.chat, "id": newID("chat")},
			{"chat": s.chat, "id": newID("chat"), "entry": s.entry("second")},
		} {
			if refused := refusal(s.server, owner, "chats.fork", at); refused.Code != api.CodeConflict {
				t.Errorf("forking %v while its run is going was refused with %s, want conflict", at["entry"], refused.Code)
			}
		}

		before := params{"chat": s.chat, "id": newID("chat"), "entry": answer.ID}
		if _, refused := raw(s.server, owner, "chats.fork", before); refused != nil {
			t.Errorf("forking from the run before the one going was refused: %s", refused.Message)
		}

		s.result("c1", "found")
		s.finishes()

		entries := s.read(s.chat).Entries
		calling := entries[slices.IndexFunc(entries, func(e entry) bool {
			return slices.ContainsFunc(e.Message.Parts, func(p part) bool { return p.Type == "tool_call" })
		})]

		if refused := refusal(s.server, owner, "chats.fork", params{"chat": s.chat, "id": newID("chat"), "entry": calling.ID}); refused.Code != api.CodeConflict {
			t.Errorf("forking from an entry with its tool call still open was refused with %s, want conflict", refused.Code)
		}
	})
}

func TestForkRefusesDeletedChatID(t *testing.T) {
	t.Parallel()

	r := openSocketRig(t)

	chatA, chatB := newID("chat"), newID("chat")
	r.call(t, "chats.create", params{"id": chatA}, nil)
	r.completeTurn(t, chatA, "first", "answer")

	r.call(t, "chats.create", params{"id": chatB}, nil)
	r.call(t, "chats.delete", params{"chat": chatB}, nil)

	r.refused(t, "chats.fork", params{"chat": chatA, "id": chatB}, api.CodeConflict)
	r.refused(t, "chats.read", params{"chat": chatB}, api.CodeNotFound)

	var listed struct {
		Chats []struct {
			ID string `json:"id"`
		} `json:"chats"`
	}
	r.call(t, "chats.list", params{}, &listed)
	if len(listed.Chats) != 1 || listed.Chats[0].ID != chatA {
		t.Errorf("chats.list after refused fork returned %+v, want only %s", listed.Chats, chatA)
	}
}
