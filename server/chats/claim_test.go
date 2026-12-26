package chats_test

import (
	"context"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// holdsClaim lets a claim read the chat's history, and holds it before its write.
func (s *scene) holdsClaim(chat, method string, ask params) (claim *nytetest.Stream, release func()) {
	s.t.Helper()

	var named id.Chat
	if err := named.UnmarshalText([]byte(chat)); err != nil {
		s.t.Fatal(err)
	}
	held, release := chats.HoldClaim(named)
	s.t.Cleanup(release)
	claim = s.engine.Watch(method, ask)
	<-held

	return claim, release
}

func TestAClaimHasWhatItsChatGainedAndLostSinceItWasReadAhead(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("a line of an answer\n", 4<<10)

	for _, race := range []struct {
		name   string
		change func(s *scene)
		want   []string
	}{
		{"nothing", func(*scene) {}, []string{"user: first", "assistant: " + long, "user: go"}},
		{"a steer", func(s *scene) { s.say("more", "steer") }, []string{"user: first", "assistant: " + long, "user: go", "user: more"}},
		{"a Stop that takes the message back", func(s *scene) {
			s.stop()
			s.say("instead", "")
		}, []string{"user: first", "assistant: " + long, "user: instead"}},
		{"an edit of the message", func(s *scene) { s.edit("go", "went") }, []string{"user: first", "assistant: " + long, "user: went"}},
		{"an edit of the first message", func(s *scene) { s.edit("first", "anew") }, []string{"user: anew"}},
		{"a delete", func(s *scene) {
			s.Owner().Call("chats.delete", params{"chat": s.chat, "stop": true}).AssertOK()
			s.chat = s.create()
			s.say("elsewhere", "")
		}, []string{"user: elsewhere"}},
		{"a Stop, and the ID of the message taken back used for an answer in its place", func(s *scene) {
			back := s.entry("go").ID
			s.stop()
			went := s.engine.Continue(s.chat, s.entry(long).ID)
			went.Call("runs.append", params{"id": back, "parts": []params{{"type": "text", "text": "said instead"}}}).AssertOK()
			went.Finish()
			s.say("next", "")
		}, []string{"user: first", "assistant: " + long, "assistant: said instead", "user: next"}},
		{"another engine's claim", func(s *scene) {
			s.claims()
			s.held.Finish()
			s.say("next", "")
		}, []string{"user: first", "assistant: " + long, "user: go", "user: next"}},
	} {
		t.Run(race.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("first", "")
			s.claims()
			s.held.Reply(long)
			s.held.Finish()
			s.say("go", "")

			claim, release := s.holdsClaim(s.chat, "runs.claim", params{"wait": true})
			race.change(s)
			s.Server().Costs()
			release()
			claimed := claim.Next()

			s.claimedWhole(claimed, race.want)
			if read := s.Server().Costs().ReadHeld; read > int64(len(long)) {
				t.Errorf("the claim read %d bytes of messages in its write, and so the answer it had already", read)
			}
		})
	}
}

func TestAClaimTakesTheRunThatBecameTheOldestSinceItReadAhead(t *testing.T) {
	t.Parallel()

	s := play(t)
	older := s.chat
	s.say("older", "")
	s.claims()
	s.call("c1")
	s.held.Respond("c1", "contents")
	first := s.held

	s.chat = s.create()
	s.say("newer", "")
	claim, release := s.holdsClaim(s.chat, "runs.claim", params{"wait": true})
	if err := s.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}
	first.End()
	if err := s.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}
	release()

	s.chat = older
	claimed := claim.Next()
	claimed.Equals("run.id", first.ID)
	s.claimedWhole(claimed, []string{"user: older", "assistant: call c1 read", "tool c1 read ok: contents"})
}

func TestAContinuationHasThePathOfWhereItsChatStandsNow(t *testing.T) {
	t.Parallel()

	setting := func(t *testing.T) *scene {
		t.Helper()

		s := play(t)
		for _, said := range []string{"first", "second"} {
			s.say(said, "")
			s.claims()
			s.held.Reply("to " + said)
			s.held.Finish()
		}
		return s
	}

	t.Run("a move", func(t *testing.T) {
		t.Parallel()

		s := setting(t)
		claim, release := s.holdsClaim(s.chat, "runs.continue", params{"chat": s.chat})
		s.move("to first").AssertOK()
		release()
		s.claimedWhole(claim.Next(), []string{"user: first", "assistant: to first"})
	})

	t.Run("a move from where it was to go on", func(t *testing.T) {
		t.Parallel()

		s := setting(t)
		claim, release := s.holdsClaim(s.chat, "runs.continue", params{"chat": s.chat, "after": s.read(s.chat).Head})
		s.move("to first").AssertOK()
		release()
		claim.End().AssertCode(api.CodeConflict)
	})

	t.Run("a message", func(t *testing.T) {
		t.Parallel()

		s := setting(t)
		claim, release := s.holdsClaim(s.chat, "runs.continue", params{"chat": s.chat})
		s.say("third", "")
		release()
		claim.End().AssertCode(api.CodeConflict)
	})

	t.Run("a delete", func(t *testing.T) {
		t.Parallel()

		s := setting(t)
		claim, release := s.holdsClaim(s.chat, "runs.continue", params{"chat": s.chat})
		s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
		release()
		claim.End().AssertCode(api.CodeNotFound)
	})
}

func TestAContinuationThatIsRefusedReadsNoHistory(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "")
	s.claims()
	reply := s.held.Reply("an answer")
	refused := func(why string, ask params) {
		t.Helper()

		s.Server().Costs()
		s.engine.Call("runs.continue", ask).AssertCode(api.CodeConflict)
		if read := s.Server().Costs().Read; read > 0 {
			t.Errorf("a continuation refused because %s read %d bytes of messages", why, read)
		}
	}

	refused("a run is live", params{"chat": s.chat})
	s.held.Finish()
	refused("the chat moved on", params{"chat": s.chat, "after": newID("entry")})
	s.engine.Continue(s.chat, reply).Finish()
}

// claimedWhole checks a claim's history against what was said, and against the
// chat's path as its entries are read one by one.
func (s *scene) claimedWhole(claimed *nytetest.JSON, want []string) {
	s.t.Helper()

	got := claimed.Decode[[]entry]("history")
	lines := make([]string, len(got))
	for i, e := range got {
		lines[i] = e.line()
	}
	if !slices.Equal(lines, want) {
		s.t.Errorf("the run was claimed with the history %.200q, want %.200q", lines, want)
	}
	if path := s.path(claimed.String("chat.id")); !reflect.DeepEqual(got, path) {
		s.t.Errorf("the run was claimed with the entries %.400v, want the chat's path %.400v", got, path)
	}
	claimed.Equals("chat.head", got[len(got)-1].ID)
}
