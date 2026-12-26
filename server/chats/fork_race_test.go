package chats_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/store"
)

// after makes a move or fork of the chat, and meanwhile once it has read the
// path and before its write.
func (s *scene) after(method string, input params, meanwhile func()) *nytetest.Result {
	s.t.Helper()

	var chat id.Chat
	parsed(s.t, &chat, s.chat)
	read, goOn := make(chan struct{}), make(chan struct{})
	chats.AfterPathRead(chat, func() {
		close(read)
		<-goOn
	})
	input["chat"] = s.chat
	asked := s.Owner().Dial().Watch(method, input)
	select {
	case <-read:
	case <-time.After(nytetest.Patience):
		s.t.Fatalf("%s never read the path", method)
	}
	func() {
		defer close(goOn)
		meanwhile()
	}()

	return asked.End()
}

func answered(t *testing.T) *scene {
	t.Helper()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.held.Reply("answer")
	s.held.Finish()

	return s
}

func TestAForkWhoseChatChangesAfterItReadThePath(t *testing.T) {
	t.Parallel()

	first := []string{"user: first", "assistant: answer"}

	cases := []struct {
		name string
		// starts is what the chat has past its first turn.
		starts    func(*scene)
		meanwhile func(s *scene, made string)
		refused   api.Code
		says      string
		reads     []string
	}{
		{
			name:      "a message sent is left out",
			meanwhile: func(s *scene, _ string) { s.say("second", "") },
			reads:     first,
		},
		{
			name: "an edit and its answer are left out",
			meanwhile: func(s *scene, _ string) {
				s.edit("first", "reworded")
				s.claims()
				s.held.Reply("another answer")
				s.held.Finish()
			},
			reads: first,
		},
		{
			name:      "the head moved back",
			meanwhile: func(s *scene, _ string) { s.move("first").AssertOK() },
			reads:     first,
		},
		{
			name:      "the message at the head taken back, it ends at the entry before",
			starts:    func(s *scene) { s.say("second", "") },
			meanwhile: func(s *scene, _ string) { s.stop() },
			reads:     first,
		},
		{
			name:   "the message at the head taken back, and its ID used for a reply that makes a call",
			starts: func(s *scene) { s.say("second", "") },
			meanwhile: func(s *scene, _ string) {
				second := s.entry("second").ID
				s.stop()
				s.say("third", "")
				s.claims()
				s.held.Call("runs.append", params{"id": second, "parts": []params{called("c1", "read")}}).AssertOK()
			},
			refused: api.CodeConflict,
			says:    `leaves tool call "c1" without its result; fork from an entry after the results`,
		},
		{
			name:      "the run at its end still going",
			starts:    func(s *scene) { s.say("second", ""); s.claims() },
			meanwhile: func(s *scene, _ string) { s.held.Reply("on it") },
			refused:   api.CodeConflict,
			says:      "which is running; stop it, or fork from an entry before it",
		},
		{
			name: "the same fork made",
			meanwhile: func(s *scene, made string) {
				s.Owner().Call("chats.fork", params{"chat": s.chat, "id": made}).AssertOK()
				s.say("second", "")
			},
			reads: first,
		},
		{
			name: "its ID given to another chat",
			meanwhile: func(s *scene, made string) {
				s.Owner().Call("chats.create", params{"id": made}).AssertOK()
			},
			refused: api.CodeConflict,
			says:    "is already used for another chat",
		},
		{
			name: "its ID given to a chat since deleted",
			meanwhile: func(s *scene, made string) {
				s.Owner().Call("chats.create", params{"id": made}).AssertOK()
				s.Owner().Call("chats.delete", params{"chat": made}).AssertOK()
			},
			refused: api.CodeConflict,
			says:    "belonged to a chat that was deleted",
		},
		{
			name: "its chat deleted",
			meanwhile: func(s *scene, _ string) {
				s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
			},
			refused: api.CodeNotFound,
			says:    "doesn't exist",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := answered(t)
			if c.starts != nil {
				c.starts(s)
			}
			made := newID("chat")
			forked := s.after("chats.fork", params{"id": made}, func() { c.meanwhile(s, made) })

			if c.refused != "" {
				if err := forked.AssertCode(c.refused).Err(); err == nil || !strings.Contains(err.Message, c.says) {
					t.Errorf("the fork was refused with %v, want %q", err, c.says)
				}
				return
			}
			forked.AssertOK()
			if got := s.transcript(made); !slices.Equal(got, c.reads) {
				t.Errorf("the fork reads %q, want %q", got, c.reads)
			}
		})
	}
}

func TestAForkAtAMessageTakenBackAfterItReadThePathIsRefused(t *testing.T) {
	t.Parallel()

	s := answered(t)
	second := s.say("second", "")
	made := newID("chat")

	s.after("chats.fork", params{"id": made, "entry": second}, s.stop).AssertCode(api.CodeNotFound)
	s.Owner().Call("chats.read", params{"chat": made}).AssertCode(api.CodeNotFound)
}

func TestAMoveWhoseChatChangesAfterItReadThePath(t *testing.T) {
	t.Parallel()

	reworded := func(s *scene) {
		s.edit("first", "reworded")
		s.claims()
		s.held.Reply("another answer")
		s.held.Finish()
	}

	cases := []struct {
		name      string
		meanwhile func(*scene)
		refused   api.Code
		reads     []string
	}{
		{
			name:      "an edit made and answered",
			meanwhile: reworded,
			reads:     []string{"user: first"},
		},
		{
			name:      "another move made",
			meanwhile: func(s *scene) { s.move("answer").AssertOK() },
			reads:     []string{"user: first"},
		},
		{
			name:      "a message sent, whose run still goes",
			meanwhile: func(s *scene) { s.say("second", "") },
			refused:   api.CodeConflict,
			reads:     []string{"user: first", "assistant: answer", "user: second"},
		},
		{
			name:      "a message sent and taken back",
			meanwhile: func(s *scene) { s.say("second", ""); s.stop() },
			reads:     []string{"user: first"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := answered(t)
			moved := s.after("chats.move", params{"entry": s.entry("first").ID}, func() { c.meanwhile(s) })

			if c.refused != "" {
				moved.AssertCode(c.refused)
			} else {
				moved.AssertOK()
			}
			if got := s.transcript(s.chat); !slices.Equal(got, c.reads) {
				t.Errorf("after the move the chat reads %q, want %q", got, c.reads)
			}
		})
	}

	t.Run("the chat deleted", func(t *testing.T) {
		t.Parallel()

		s := answered(t)
		s.after("chats.move", params{"entry": s.entry("first").ID}, func() {
			s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
		}).AssertCode(api.CodeNotFound)
	})
}

func TestACallAnOlderRunLeftOpenRefusesAMoveAndAFork(t *testing.T) {
	t.Parallel()

	s := answered(t)
	var chat id.Chat
	var head id.Entry
	parsed(t, &chat, s.chat)
	parsed(t, &head, s.read(s.chat).Head)

	s.Close()
	ctx := t.Context()
	db, err := store.Open(ctx, filepath.Join(s.Home(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	asked, call, run := id.NewEntry(), id.NewEntry(), id.NewRun()
	if err := db.Write(ctx, func(tx *store.Tx) error {
		if _, err := store.Append(ctx, tx, chat, asked, &head, run, chats.Message{Role: chats.RoleUser, Parts: []chats.Part{{Type: chats.PartText, Text: "look"}}}); err != nil {
			return err
		}
		if _, err := store.Append(ctx, tx, chat, call, &asked, run, chats.Message{Role: chats.RoleAssistant, Parts: []chats.Part{{Type: chats.PartToolCall, ID: "c1", Name: "read", Input: []byte(`{}`)}}}); err != nil {
			return err
		}
		if err := store.AdmitRun(ctx, tx, run, chat, asked); err != nil {
			return err
		}
		if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", ""); err != nil {
			return err
		}
		return store.MoveHead(ctx, tx, chat, call)
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s.Restart()
	s.engine = enginetest.New(s.App)

	s.say("and then?", "")
	s.claims()
	last := s.held.Reply("done")
	s.held.Finish()

	leaves := "entry " + last + ` leaves tool call "c1" without its result; `
	for _, c := range []struct {
		method string
		input  params
		says   string
	}{
		{"chats.move", params{"chat": s.chat, "entry": last}, leaves + "move to an entry after the results"},
		{"chats.fork", params{"chat": s.chat, "entry": last, "id": newID("chat")}, leaves + "fork from an entry after the results"},
	} {
		if err := s.Owner().Call(c.method, c.input).AssertCode(api.CodeConflict).Err(); err == nil || !strings.Contains(err.Message, c.says) {
			t.Errorf("%s was refused with %v, want %q", c.method, err, c.says)
		}
	}
}
