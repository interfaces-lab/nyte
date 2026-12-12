package chats_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

type sideRow struct {
	ID     string `json:"id"`
	Parent string `json:"parent"`
	Side   bool   `json:"side"`
}

// reading are the tool kinds a side chat may use: those that only read.
var reading = []string{"delegate", "fetch", "list", "read", "render", "script", "search"}

type section struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

func sectionsOf(held *enginetest.Run) []section {
	return held.Decode[struct {
		Instructions struct {
			Sections []section `json:"sections"`
		} `json:"instructions"`
	}]("").Instructions.Sections
}

func (s *scene) side(of string) string {
	s.t.Helper()

	made := newID("chat")
	s.Owner().Call("chats.create", params{"id": made, "side_of": of}).AssertOK()

	return made
}

func TestSideChats(t *testing.T) {
	t.Parallel()

	t.Run("a side chat reads the chat beside it as it stood when it opened, and may only read", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("plan the move", "steer")
		s.claims()
		s.held.Append(called("c1", "shell")).AssertOK()
		s.held.Respond("c1", "done")
		s.held.Reply("moved it")
		s.held.Finish()

		side := s.side(s.chat)
		s.say("and now the rest", "steer")
		s.claims()
		s.held.Finish()

		s.send(side, "why did it move?", "")
		s.claims()

		if got, want := history(s.held), []string{"user: why did it move?"}; s.held.Chat != side || !slices.Equal(got, want) {
			t.Errorf("the engine was given chat %s with %q, want the side chat with only %q", s.held.Chat, got, want)
		}

		s.held.Equals("tools", reading)
		sections := sectionsOf(s.held)
		at := slices.IndexFunc(sections, func(given section) bool { return given.ID == "side-chat" })
		if at == -1 {
			t.Fatalf("the side chat's run was given the sections %+v, want one with the chat it sits beside", sections)
		}

		told := sections[at].Text
		for _, said := range []string{"User: plan the move", "[shell]", "Assistant: moved it", "don't edit files"} {
			if !strings.Contains(told, said) {
				t.Errorf("the side chat's run was told %q, want it to hold %q", told, said)
			}
		}
		if strings.Contains(told, "the rest") {
			t.Errorf("the side chat's run was told %q, which the chat beside it said after the side chat opened", told)
		}
	})

	t.Run("a chat that isn't a side chat, or one beside nothing yet, is told so", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		side := s.side(s.chat)
		s.say("go", "steer")
		s.claims()

		s.held.Missing("tools")
		for _, given := range sectionsOf(s.held) {
			if given.ID == "side-chat" {
				t.Errorf("a chat that isn't a side chat was told of another: %s", given.Text)
			}
		}
		s.held.Finish()

		s.send(side, "anything?", "")
		s.claims()
		s.held.Equals("tools", reading)
	})

	t.Run("a side chat lists beside its chat, never among the roots", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		side := s.side(s.chat)

		for _, listed := range s.Owner().Call("chats.list", params{}).Decode[[]sideRow]("chats") {
			if listed.ID == side {
				t.Errorf("the side chat lists among the roots as %+v", listed)
			}
		}

		listed := s.Owner().Call("chats.list", params{"parent": s.chat, "side": true}).Decode[[]sideRow]("chats")
		if want := []sideRow{{ID: side, Parent: s.chat, Side: true}}; !slices.Equal(listed, want) {
			t.Errorf("the chat's side chats are %+v, want %+v", listed, want)
		}

		s.Owner().Call("chats.list", params{"side": true}).AssertCode(api.CodeBadRequest)
	})

	t.Run("a side chat keeps its chat's folder and model unless given, and can't sit beside a side chat", func(t *testing.T) {
		t.Parallel()

		s := start(t)
		folder := t.TempDir()
		main := newID("chat")
		s.Owner().Call("chats.create", params{"id": main, "folder": folder, "thinking": "high"}).AssertOK()

		side := newID("chat")
		made := params{"id": side, "side_of": main}
		for range 2 {
			s.Owner().Call("chats.create", made).AssertOK()
		}

		if seen := s.read(side); seen.Chat.Folder != folder {
			t.Errorf("the side chat runs in %q, want its chat's folder %q", seen.Chat.Folder, folder)
		}
		s.Owner().Call("chats.read", params{"chat": side}).JSON().Equals("chat.thinking", "high")

		s.Owner().Call("chats.create", params{"id": side, "side_of": s.create()}).AssertCode(api.CodeConflict)
		s.Owner().Call("chats.create", params{"id": newID("chat"), "side_of": side}).AssertCode(api.CodeBadRequest)
		s.Owner().Call("chats.create", params{"id": newID("chat"), "side_of": main, "folder": t.TempDir()}).AssertCode(api.CodeBadRequest)
		s.Owner().Call("chats.create", params{"id": newID("chat"), "side_of": newID("chat")}).AssertCode(api.CodeNotFound)
	})

	t.Run("a side chat never reports to its chat, a stop of that chat doesn't reach it, and deleting that chat deletes it", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		side := s.side(s.chat)
		s.say("go", "steer")
		s.claims()
		mainRun := s.held

		s.send(side, "what is it doing?", "")
		sideRun := enginetest.New(s.App).Claim()

		s.stop()

		if runs := s.read(side).Runs; len(runs) != 1 || runs[0].Status != "running" {
			t.Errorf("after its chat was stopped the side chat's runs are %+v, want one still running", runs)
		}

		sideRun.Reply("it is moving files")
		sideRun.Finish()

		if inbox := s.read(s.chat).Inbox; len(inbox) != 0 {
			t.Errorf("the side chat's answer reached its chat's inbox: %+v", inbox)
		}

		mainRun.End()
		s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
		s.Owner().Call("chats.read", params{"chat": side}).AssertCode(api.CodeNotFound)
	})
}
