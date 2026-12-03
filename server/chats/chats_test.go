package chats_test

import (
	"cmp"
	"encoding/json/jsontext"
	"fmt"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
)

type scene struct {
	*server

	chat string
	held *claim
}

func (s *scene) say(text, delivery string) { s.send(s.chat, text, delivery) }

func (s *scene) claims() { s.held = s.claim() }

func (s *scene) finishes() { s.finish(s.held, "") }

func (s *scene) stop() { ask[struct{}](s.server, owner, "runs.stop", params{"chat": s.chat}) }

func (s *scene) deliver() { ask[struct{}](s.server, owner, "inbox.deliver", params{"chat": s.chat}) }

// takes calls runs.take from the run's first entry and returns the text of
// the user messages it answers with.
func (s *scene) takes() []string {
	taken := ask[struct {
		Entries []entry `json:"entries"`
	}](s.server, engine, "runs.take", params{"run": s.held.Run.ID, "after": s.held.Run.Tip})

	var steered []string

	for _, e := range taken.Entries {
		if e.Message.Role == "user" {
			steered = append(steered, e.Message.text())
		}
	}

	return steered
}

func (s *scene) retarget(text, delivery string) {
	inbox := *s.snapshot(s.chat).Inbox
	at := slices.IndexFunc(inbox, func(item waiting) bool { return item.Text == text })

	ask[struct{}](s.server, owner, "inbox.edit", params{"chat": s.chat, "item": inbox[at].ID, "text": text, "delivery": delivery})
}

func (s *scene) entry(text string) string {
	return find(s.t, s.snapshot(s.chat).Entries, text).ID
}

func (s *scene) edit(old, text string) {
	ask[struct{}](s.server, owner, "chats.edit", params{"chat": s.chat, "request": request(), "entry": s.entry(old), "text": text})
}

func (s *scene) move(to string) {
	ask[struct{}](s.server, owner, "chats.move", params{"chat": s.chat, "request": request(), "entry": s.entry(to)})
}

func (s *scene) tell(method string, input params) *api.Error {
	input["run"] = s.held.Run.ID

	if method != "runs.finish" {
		input["request"] = request()
	}

	_, refused := raw(s.server, engine, method, input)

	return refused
}

func calls(ids ...string) params {
	parts := make([]params, len(ids))

	for i, id := range ids {
		parts[i] = called(id, "read")
	}

	return params{"parts": parts}
}

func (s *scene) call(ids ...string) {
	if refused := s.tell("runs.append", calls(ids...)); refused != nil {
		s.t.Fatalf("runs.append was refused: %s", refused.Message)
	}
}

func (s *scene) result(call, text string) {
	if refused := s.tell("runs.result", params{"call": call, "text": text}); refused != nil {
		s.t.Fatalf("runs.result was refused: %s", refused.Message)
	}
}

func TestToolCalls(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		play    func(*scene) *api.Error
		refused api.Code
		entries []string
		run     string
	}{
		{
			name: "a call, its result, then the reply",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.result("c1", "contents")
				s.reply(s.held, "done")

				return s.tell("runs.finish", params{})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents", "assistant: done"},
			run:     "completed",
		},
		{
			name: "calls made together take their results in any order",
			play: func(s *scene) *api.Error {
				s.call("c1", "c2")
				s.result("c2", "second")

				return s.tell("runs.result", params{"call": "c1", "text": "first"})
			},
			entries: []string{"assistant: call c1 read + call c2 read", "tool c2 read ok: second", "tool c1 read ok: first"},
			run:     "running",
		},
		{
			name: "a tool that failed is recorded as an error",
			play: func(s *scene) *api.Error {
				s.call("c1")

				return s.tell("runs.result", params{"call": "c1", "text": "no such file", "error": true})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read error: no such file"},
			run:     "running",
		},
		{
			name: "the next message waits for every result",
			play: func(s *scene) *api.Error {
				s.call("c1", "c2")
				s.result("c1", "first")

				return s.tell("runs.append", params{"parts": said("too early")})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read + call c2 read", "tool c1 read ok: first"},
			run:     "running",
		},
		{
			name: "a steered message lands after the open call's result, not between them",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.say("by the way", "steer")
				s.takes()
				s.result("c1", "contents")
				s.takes()

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents", "user: by the way"},
			run:     "running",
		},
		{
			name: "a result needs a call the run made",
			play: func(s *scene) *api.Error {
				s.call("c1")

				return s.tell("runs.result", params{"call": "c9", "text": "contents"})
			},
			refused: api.CodeNotFound,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "a call takes one result",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.result("c1", "contents")

				return s.tell("runs.result", params{"call": "c1", "text": "again"})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a call id can't be used twice in a run",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.result("c1", "contents")

				return s.tell("runs.append", calls("c1"))
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a run can't complete with a call open",
			play: func(s *scene) *api.Error {
				s.call("c1")

				return s.tell("runs.finish", params{})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "runs.stop gives every open call an unknown outcome",
			play: func(s *scene) *api.Error {
				s.call("c1", "c2")
				s.result("c1", "first")
				s.stop()

				return nil
			},
			entries: []string{"assistant: call c1 read + call c2 read", "tool c1 read ok: first", "tool c2 read unknown"},
			run:     "stopped",
		},
		{
			name:    "a message needs a part",
			play:    func(s *scene) *api.Error { return s.tell("runs.append", params{"parts": []params{}}) },
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name: "a tool call needs a name and an input",
			play: func(s *scene) *api.Error {
				return s.tell("runs.append", params{"parts": []params{{"type": "tool_call", "id": "c1"}}})
			},
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name: "a text part isn't a call",
			play: func(s *scene) *api.Error {
				return s.tell("runs.append", params{"parts": []params{{"type": "text", "text": "hi", "name": "read"}}})
			},
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name:    "one message can't make the same call twice",
			play:    func(s *scene) *api.Error { return s.tell("runs.append", calls("c1", "c1")) },
			refused: api.CodeBadRequest,
			run:     "running",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := &scene{server: start(t)}
			s.chat = s.create()

			s.say("go", "steer")
			s.claims()

			refused := c.play(s)
			seen := s.snapshot(s.chat)

			if (refused == nil) != (c.refused == "") || (refused != nil && refused.Code != c.refused) {
				t.Errorf("the last call answered %v, want %q", refused, c.refused)
			}

			var got []string

			for _, e := range seen.Entries[1:] {
				line := e.Message.Role + ": " + e.Message.text()

				if e.Message.Role == "tool" && e.Message.Outcome == "unknown" {
					line = "tool " + e.Message.Call + " " + e.Message.Name + " unknown"
				} else if e.Message.Role == "tool" {
					line = "tool " + e.Message.Call + " " + e.Message.Name + " " + e.Message.Outcome + ": " + e.Message.text()
				}

				got = append(got, line)
			}

			if !slices.Equal(got, c.entries) {
				t.Errorf("the run wrote %q, want %q", got, c.entries)
			}

			last := seen.Entries[len(seen.Entries)-1]

			if seen.Runs[0].Status != c.run || seen.Runs[0].Tip != last.ID || seen.Head != last.ID {
				t.Errorf("the run is %s at %s with the head at %s; want %s with both at the last entry, %s", seen.Runs[0].Status, seen.Runs[0].Tip, seen.Head, c.run, last.ID)
			}
		})
	}
}

func TestTakeAnswersWithEverythingSinceTheEntryGiven(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	s.say("go", "steer")
	s.claims()

	if got := s.takes(); len(got) != 0 {
		t.Errorf("runs.take with nothing steered answered %q", got)
	}

	s.say("also", "steer")

	if got, want := s.takes(), []string{"also"}; !slices.Equal(got, want) {
		t.Errorf("runs.take answered %q, want %q", got, want)
	}

	s.say("and this", "steer")

	if got, want := s.takes(), []string{"also", "and this"}; !slices.Equal(got, want) {
		t.Errorf("runs.take from the same entry answered %q, want %q, so a retry misses nothing", got, want)
	}
}

func TestMovingNeverLeavesAToolCallOpen(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	s.say("go", "steer")
	s.claims()
	s.call("c1", "c2")
	s.result("c1", "first")
	s.result("c2", "second")
	s.reply(s.held, "done")
	s.finishes()

	entries := s.snapshot(s.chat).Entries

	cases := []struct {
		to      string
		refused api.Code
	}{
		{to: "call c1 read + call c2 read", refused: api.CodeConflict},
		{to: "first", refused: api.CodeConflict},
		{to: "second"},
		{to: "go"},
	}

	for _, c := range cases {
		_, refused := raw(s.server, owner, "chats.move", params{"chat": s.chat, "request": request(), "entry": find(t, entries, c.to).ID})

		if (refused == nil) != (c.refused == "") || (refused != nil && refused.Code != c.refused) {
			t.Errorf("moving to %q answered %v, want %q", c.to, refused, c.refused)
		}
	}
}

func TestInboxDelivery(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		play    func(*scene)
		turns   []string
		waiting []string
		held    bool
		head    string
	}{
		{
			name: "a queued message waits for the run, then starts the next one",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.finishes()
			},
			turns: []string{"completed: first", "queued: later"},
			head:  "later",
		},
		{
			name: "a steer joins the run at the engine's next step",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("also", "steer")
				s.takes()
				s.finishes()
			},
			turns: []string{"completed: first, also"},
			head:  "also",
		},
		{
			name: "a steer the engine never took runs before a queued message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("now", "steer")
				s.finishes()
			},
			turns:   []string{"completed: first", "queued: now"},
			waiting: []string{"later"},
			head:    "now",
		},
		{
			name: "an attached message goes along with the next delivery",
			play: func(s *scene) {
				s.say("context", "attach")
				s.say("question", "steer")
			},
			turns: []string{"queued: context, question"},
			head:  "question",
		},
		{
			name: "an attached message alone starts nothing and isn't held",
			play: func(s *scene) {
				s.say("context", "attach")
			},
			turns:   []string{},
			waiting: []string{"context"},
		},
		{
			name: "an attached message doesn't hold back a move",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.reply(s.held, "reply")
				s.finishes()
				s.say("context", "attach")
				s.move("first")
			},
			turns:   []string{"completed: first"},
			waiting: []string{"context"},
			head:    "first",
		},
		{
			name: "runs.stop holds the waiting messages",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.stop()
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
		},
		{
			name: "inbox.deliver starts the held message, and only once",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("after that", "queue")
				s.stop()
				s.deliver()
				s.deliver()
			},
			turns:   []string{"stopped: first", "queued: later"},
			waiting: []string{"after that"},
			head:    "later",
		},
		{
			name: "a steer sent while held gets its own run, and the held message follows it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.stop()
				s.say("resume", "steer")
				s.claims()
				s.finishes()
			},
			turns: []string{"stopped: first", "completed: resume", "queued: later"},
			head:  "later",
		},
		{
			name: "a queue message sent while held releases the oldest one first",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.stop()
				s.say("last", "queue")
			},
			turns:   []string{"stopped: first", "queued: later"},
			waiting: []string{"last"},
			head:    "later",
		},
		{
			name: "an edit sent while held starts at once, and the held message follows its run",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.stop()
				s.edit("first", "reworded")
				s.claims()
				s.finishes()
			},
			turns: []string{"stopped: first", "completed: reworded", "queued: later"},
			head:  "later",
		},
		{
			name: "a move sent while held applies at once, and the hold stays",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.reply(s.held, "reply")
				s.say("later", "queue")
				s.stop()
				s.move("first")
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
		},
		{
			name: "an attached message changed to a steer on an idle chat is delivered",
			play: func(s *scene) {
				s.say("context", "attach")
				s.retarget("context", "steer")
			},
			turns: []string{"queued: context"},
			head:  "context",
		},
		{
			name: "an attached message changed to a steer on a held chat stays held",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("context", "attach")
				s.stop()
				s.retarget("context", "steer")
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later", "context"},
			held:    true,
			head:    "first",
		},
		{
			name: "runs.stop applies a waiting edit at once",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.edit("first", "first, reworded")
				s.stop()
			},
			turns: []string{"stopped: first", "queued: first, reworded"},
			head:  "first, reworded",
		},
		{
			name: "runs.stop applies a waiting move at once, and keeps holding what is behind it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.finishes()
				s.say("second", "steer")
				s.claims()
				s.move("first")
				s.say("later", "queue")
				s.stop()
			},
			turns:   []string{"completed: first", "stopped: second"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
		},
		{
			name: "an edit waits behind the run, then starts its own",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.edit("first", "first, reworded")
				s.finishes()
			},
			turns: []string{"completed: first", "queued: first, reworded"},
			head:  "first, reworded",
		},
		{
			name: "a failed run starts the next waiting message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.finish(s.held, "the model refused")
			},
			turns: []string{"failed: first", "queued: later"},
			head:  "later",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := &scene{server: start(t)}
			s.chat = s.create()

			c.play(s)

			seen := s.snapshot(s.chat)
			state := ask[summary](s.server, owner, "chats.get", params{"chat": s.chat})

			if got := turns(seen); !slices.Equal(got, c.turns) {
				t.Errorf("runs are %q, want %q", got, c.turns)
			}

			if got := texts(*seen.Inbox); !slices.Equal(got, c.waiting) {
				t.Errorf("the inbox holds %q, want %q", got, c.waiting)
			}

			if seen.Held != c.held || state.Held != c.held || state.Waiting != len(c.waiting) {
				t.Errorf("held is %t on the watch and %t with %d waiting on chats.get, want %t with %d", seen.Held, state.Held, state.Waiting, c.held, len(c.waiting))
			}

			if c.head != "" && seen.Head != find(t, seen.Entries, c.head).ID {
				t.Errorf("the head isn't %q", c.head)
			}
		})
	}
}

func TestClaimHoldsTheRun(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		end    func(*scene)
		status string
		reason string
		answer api.Code
		late   api.Code
	}{
		{name: "runs.finish completes it", end: func(s *scene) { s.finishes() }, status: "completed"},
		{name: "runs.finish with an error fails it", end: func(s *scene) { s.finish(s.held, "the model refused") }, status: "failed", reason: "the model refused"},
		{name: "runs.stop reaches the engine through the claim", end: func(s *scene) { s.stop() }, status: "stopped"},
		{name: "canceling the claim fails the run as interrupted", end: func(s *scene) { s.held.cancel() }, status: "failed", reason: "interrupted: the engine let go of the run before finishing it", answer: api.CodeCanceled},
		{name: "the server stopping leaves the run for the next start", end: func(s *scene) { s.held.abort(api.ErrStopping) }, status: "running", answer: api.CodeCanceled, late: api.CodeDenied},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := &scene{server: start(t)}
			s.chat = s.create()

			waiting := open[claimed, ended](s.server, engine, "runs.claim", params{"wait": true})
			sent := s.send(s.chat, "hello", "steer")
			s.held = &claim{stream: waiting, claimed: waiting.next(t)}

			if s.held.Run.ID != sent.Run.ID || s.held.Run.Status != "running" || len(s.held.History) != 1 {
				t.Fatalf("the waiting claim got %+v, want run %s running with one entry", s.held.claimed, sent.Run.ID)
			}

			c.end(s)

			answer, refused := s.held.end(t)

			if c.answer == "" && (refused != nil || answer.Run == nil || answer.Run.Status != c.status) {
				t.Errorf("the claim answered %+v, %v; want the run as %s", answer.Run, refused, c.status)
			}

			if c.answer != "" && (refused == nil || refused.Code != c.answer) {
				t.Errorf("the claim answered %v, want %s", refused, c.answer)
			}

			saved := ask[struct {
				Run run `json:"run"`
			}](s.server, owner, "runs.get", params{"run": sent.Run.ID}).Run

			if saved.Status != c.status || saved.Error != c.reason {
				t.Errorf("the run is %s (%q), want %s (%q)", saved.Status, saved.Error, c.status, c.reason)
			}

			if late := refusal(s.server, engine, "runs.append", params{"run": sent.Run.ID, "request": request(), "parts": said("late")}); late.Code != cmp.Or(c.late, api.CodeEnded) {
				t.Errorf("a late runs.append answered %s, want %s", late.Code, cmp.Or(c.late, api.CodeEnded))
			}
		})
	}
}

func TestOnlyTheClaimingConnectionWritesTheRun(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	s.say("go", "steer")
	s.claims()
	s.call("c1")

	another := api.Engine{Connection: 7}
	held := s.held.Run.ID

	cases := []struct {
		method string
		input  params
	}{
		{"runs.append", params{"run": held, "request": request(), "parts": said("mine now")}},
		{"runs.result", params{"run": held, "request": request(), "call": "c1", "text": "contents"}},
		{"runs.take", params{"run": held, "after": s.held.Run.Tip}},
		{"runs.finish", params{"run": held}},
	}

	for _, c := range cases {
		if refused := refusal(s.server, another, c.method, c.input); refused.Code != api.CodeDenied {
			t.Errorf("%s from another connection answered %s: %s; want denied", c.method, refused.Code, refused.Message)
		}
	}

	s.result("c1", "contents")
	s.finishes()

	if got, want := turns(s.snapshot(s.chat)), []string{"completed: go"}; !slices.Equal(got, want) {
		t.Errorf("after the refusals the runs are %q, want %q", got, want)
	}
}

func TestStopOnlyStopsTheRunItNames(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	first := s.send(s.chat, "first", "steer").Run.ID
	s.claims()
	s.say("later", "queue")
	s.finishes()

	type stopped struct {
		Run *run `json:"run"`
	}

	late := ask[stopped](s.server, owner, "runs.stop", params{"chat": s.chat, "run": first})

	if late.Run == nil || late.Run.ID != first || late.Run.Status != "completed" {
		t.Errorf("stopping a run that had completed answered %+v, want that run as completed", late.Run)
	}

	if got, want := turns(s.snapshot(s.chat)), []string{"completed: first", "queued: later"}; !slices.Equal(got, want) {
		t.Errorf("after the late stop the runs are %q, want %q", got, want)
	}

	elsewhere := s.send(s.create(), "elsewhere", "steer").Run.ID

	if refused := refusal(s.server, owner, "runs.stop", params{"chat": s.chat, "run": elsewhere}); refused.Code != api.CodeNotFound {
		t.Errorf("stopping another chat's run answered %s, want not_found", refused.Code)
	}

	live := s.snapshot(s.chat).Runs[1].ID

	if now := ask[stopped](s.server, owner, "runs.stop", params{"chat": s.chat, "run": live}); now.Run == nil || now.Run.ID != live || now.Run.Status != "stopped" {
		t.Errorf("stopping the live run answered %+v, want it stopped", now.Run)
	}
}

func TestAChatThatDoesNotExistIsRefused(t *testing.T) {
	t.Parallel()

	s := start(t)
	missing := "chat_" + uuid.NewV7().String()

	cases := []struct {
		method string
		input  params
	}{
		{"chats.get", params{"chat": missing}},
		{"chats.send", params{"chat": missing, "request": request(), "text": "hello"}},
		{"chats.history", params{"chat": missing}},
		{"chats.tree", params{"chat": missing}},
		{"inbox.list", params{"chat": missing}},
		{"inbox.reorder", params{"chat": missing, "items": []string{}}},
		{"inbox.deliver", params{"chat": missing}},
		{"runs.stop", params{"chat": missing}},
	}

	for _, c := range cases {
		if refused := refusal(s, owner, c.method, c.input); refused.Code != api.CodeNotFound {
			t.Errorf("%s for a chat that doesn't exist answered %s, want not_found", c.method, refused.Code)
		}
	}
}

func TestClaimWithoutWaitAnswersAtOnce(t *testing.T) {
	t.Parallel()

	s := start(t)

	if answer := ask[ended](s, engine, "runs.claim", params{}); answer.Run != nil {
		t.Errorf("runs.claim with nothing queued answered %+v, want no run", answer.Run)
	}
}

func TestWatchResumesFromACursor(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	live := open[frame, struct{}](s.server, owner, "chats.watch", params{"chat": s.chat})
	empty := live.next(t)

	first := s.send(s.chat, "first", "steer")
	landed := live.next(t)

	s.claims()
	live.next(t)
	s.say("held back", "queue")

	if queued := live.next(t); queued.Inbox == nil || len(*queued.Inbox) != 1 || len(queued.Entries) != 0 {
		t.Errorf("the frame after a message was queued is %+v, want only the inbox with it", queued)
	}

	ask[struct{}](s.server, owner, "inbox.remove", params{"chat": s.chat, "item": (*s.snapshot(s.chat).Inbox)[0].ID})
	live.next(t)

	appended := s.reply(s.held, "reply")
	replied := live.next(t)
	s.finishes()
	finished := live.next(t)

	if !empty.Snapshot || len(empty.Entries) != 0 || empty.Inbox == nil || empty.Head != "" {
		t.Errorf("a new chat's first frame is %+v, want an empty snapshot with its inbox", empty)
	}

	if landed.Cursor != first.Cursor || landed.Snapshot || len(landed.Entries) != 1 || landed.Entries[0].ID != first.Item || landed.Head != first.Item {
		t.Errorf("the frame after chats.send is %+v, want the sent entry and the head at cursor %s", landed, first.Cursor)
	}

	if len(landed.Runs) != 1 || landed.Runs[0].ID != first.Run.ID || landed.Entries[0].Run != first.Run.ID || landed.Inbox != nil {
		t.Errorf("the frame after chats.send is %+v, want the run it started on the entry and no inbox", landed)
	}

	if len(replied.Entries) != 1 || replied.Entries[0].Number != 2 || replied.Entries[0].Run != first.Run.ID || replied.Head != replied.Entries[0].ID {
		t.Errorf("the frame after runs.append is %+v, want entry 2 on the same run", replied)
	}

	if appended.Parent != first.Item || !reflect.DeepEqual(appended, replied.Entries[0]) {
		t.Errorf("runs.append answered %+v, want the entry the watch saw, under the sent message: %+v", appended, replied.Entries[0])
	}

	if len(finished.Runs) != 1 || finished.Runs[0].Status != "completed" || len(finished.Entries) != 0 || finished.Head != "" {
		t.Errorf("the frame after runs.finish is %+v, want only the completed run", finished)
	}

	ahead := strconv.Itoa(1 << 40)

	cases := []struct {
		name     string
		after    string
		snapshot bool
		entries  []int
		runs     int
	}{
		{name: "no cursor reads the whole chat", snapshot: true, entries: []int{1, 2}, runs: 1},
		{name: "the first cursor reads everything after it", after: empty.Cursor, entries: []int{1, 2}, runs: 1},
		{name: "a cursor mid-run reads the entries and run changes after it", after: landed.Cursor, entries: []int{2}, runs: 1},
		{name: "the latest cursor reads nothing new", after: finished.Cursor, entries: []int{}, runs: 0},
		{name: "a cursor from another history reads the whole chat again", after: ahead, snapshot: true, entries: []int{1, 2}, runs: 1},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			input := params{"chat": s.chat}

			if c.after != "" {
				input["after"] = c.after
			}

			resumed := open[frame, struct{}](s.server, owner, "chats.watch", input)
			got := resumed.next(t)
			resumed.cancel()

			numbers := make([]int, len(got.Entries))

			for i, e := range got.Entries {
				numbers[i] = e.Number
			}

			if got.Snapshot != c.snapshot || !slices.Equal(numbers, c.entries) || len(got.Runs) != c.runs {
				t.Errorf("the first frame is %+v, want snapshot %t, entries %v and %d runs", got, c.snapshot, c.entries, c.runs)
			}

			if got.Cursor != finished.Cursor || got.Head != replied.Head || got.Inbox == nil {
				t.Errorf("the first frame is %+v, want cursor %s, the head and the inbox", got, finished.Cursor)
			}

			if _, refused := resumed.end(t); refused == nil || refused.Code != api.CodeCanceled {
				t.Errorf("the canceled watch answered %v, want canceled", refused)
			}
		})
	}
}

func TestSameRequestGivesTheSameResult(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	s.say("first", "steer")
	s.claims()

	first, other := s.entry("first"), s.create()

	cases := []struct {
		method  string
		caller  api.Caller
		input   params
		changed params
	}{
		{"chats.create", owner, params{"title": "one"}, params{"title": "two"}},
		{"chats.send", owner, params{"chat": s.chat, "text": "again"}, params{"chat": s.chat, "text": "different"}},
		{"chats.edit", owner, params{"chat": s.chat, "entry": first, "text": "reworded"}, params{"chat": s.chat, "entry": first, "text": "different"}},
		{"chats.move", owner, params{"chat": s.chat, "entry": first}, params{"chat": other, "entry": first}},
		{"runs.append", engine, params{"run": s.held.Run.ID, "parts": []params{called("c1", "read")}}, params{"run": s.held.Run.ID, "parts": said("different")}},
		{"runs.result", engine, params{"run": s.held.Run.ID, "call": "c1", "text": "contents"}, params{"run": s.held.Run.ID, "call": "c1", "text": "different"}},
	}

	for _, c := range cases {
		used := request()
		c.input["request"], c.changed["request"] = used, used

		once, refused := raw(s.server, c.caller, c.method, c.input)
		if refused != nil {
			t.Fatalf("%s was refused: %s", c.method, refused.Message)
		}

		again, _ := raw(s.server, c.caller, c.method, c.input)

		if string(once) != string(again) {
			t.Errorf("%s answered %s, then %s for the same request", c.method, once, again)
		}

		if reused := refusal(s.server, c.caller, c.method, c.changed); reused.Code != api.CodeConflict {
			t.Errorf("%s with a used request ID and other params answered %s, want conflict", c.method, reused.Code)
		}
	}

	sent := `{"run":"` + s.held.Run.ID + `","request":"` + request() + `","parts":[{"type":"tool_call","id":"c2","name":"read","input":%s}]}`
	once, err := s.api.Call(t.Context(), engine, "runs.append", jsontext.Value(fmt.Sprintf(sent, `{"path":"a.txt","limit":10}`)), nil)
	again, againErr := s.api.Call(t.Context(), engine, "runs.append", jsontext.Value(fmt.Sprintf(sent, `{"limit":10,"path":"a.txt"}`)), nil)

	if err != nil || againErr != nil || string(once) != string(again) {
		t.Errorf("runs.append answered %s (%v), then %s (%v) for the same request with its input's keys in another order", once, err, again, againErr)
	}

	if waiting := ask[struct {
		Items []waiting `json:"items"`
	}](s.server, owner, "inbox.list", params{"chat": s.chat}).Items; len(waiting) != 3 {
		t.Errorf("the inbox holds %d items after every call ran twice, want 3", len(waiting))
	}
}

func TestEditingTheFirstMessageStartsAnotherRoot(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t)}
	s.chat = s.create()

	s.say("first", "steer")
	s.claims()
	s.reply(s.held, "reply")
	s.finishes()
	s.edit("first", "reworded")

	tree := s.snapshot(s.chat)
	reply, reworded := find(t, tree.Entries, "reply"), find(t, tree.Entries, "reworded")

	if reworded.Parent != "" || reworded.Number != 3 || tree.Head != reworded.ID {
		t.Errorf("the edit landed as %+v, want entry 3 with no parent at the head", reworded)
	}

	compared := ask[struct {
		Ancestor *entry  `json:"ancestor"`
		A        []entry `json:"a"`
		B        []entry `json:"b"`
	}](s.server, owner, "chats.compare", params{"chat": s.chat, "a": reply.ID, "b": reworded.ID})

	if compared.Ancestor != nil || len(compared.A) != 2 || len(compared.B) != 1 {
		t.Errorf("chats.compare across roots answered %+v, want no ancestor and each whole branch", compared)
	}
}

func TestListPages(t *testing.T) {
	t.Parallel()

	s := start(t)
	made := make([]string, 5)

	for i := range made {
		made[len(made)-1-i] = s.create()
	}

	type page struct {
		Chats []struct {
			Chat struct {
				ID string `json:"id"`
			} `json:"chat"`
		} `json:"chats"`
		Next string `json:"next"`
	}

	var listed []string

	input := params{"limit": 2}

	for sizes := []int{2, 2, 1}; len(sizes) > 0; sizes = sizes[1:] {
		got := ask[page](s, owner, "chats.list", input)

		if len(got.Chats) != sizes[0] || (got.Next == "") != (len(sizes) == 1) {
			t.Fatalf("a page has %d chats and next %q with %d pages left", len(got.Chats), got.Next, len(sizes)-1)
		}

		for _, chat := range got.Chats {
			listed = append(listed, chat.Chat.ID)
		}

		input["before"] = got.Next
	}

	if !slices.Equal(listed, made) {
		t.Errorf("the pages list %v, want every chat newest first: %v", listed, made)
	}

	for _, limit := range []int{-1, 501} {
		if refused := refusal(s, owner, "chats.list", params{"limit": limit}); refused.Code != api.CodeBadRequest {
			t.Errorf("chats.list with limit %d answered %s, want bad_request", limit, refused.Code)
		}
	}
}

func TestRestartInterruptsRunningRuns(t *testing.T) {
	t.Parallel()

	database := filepath.Join(t.TempDir(), "nyte.db")
	before := &scene{server: serve(t, database)}
	before.chat = before.create()

	before.say("first", "steer")
	before.claims()
	before.say("later", "queue")

	// A stopping server ends its claims first, saying why, and closes its
	// store last.
	before.held.abort(api.ErrStopping)

	if _, refused := before.held.end(t); refused == nil || refused.Code != api.CodeCanceled {
		t.Fatalf("the claim of a stopping server answered %v, want canceled", refused)
	}

	before.close()

	after := serve(t, database)
	seen := after.snapshot(before.chat)

	if got, want := turns(seen), []string{"failed: first", "queued: later"}; !slices.Equal(got, want) {
		t.Errorf("after a restart the runs are %q, want %q", got, want)
	}

	if reason := seen.Runs[0].Error; reason != "interrupted: the server stopped while the run was running" {
		t.Errorf("the interrupted run says %q", reason)
	}
}
