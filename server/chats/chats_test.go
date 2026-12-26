package chats_test

import (
	"bytes"
	"cmp"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

func TestToolCalls(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		play    func(*scene) *nytetest.Result
		refused api.Code
		entries []string
		run     string
	}{
		{
			name: "a call, its result, then the reply",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Respond("c1", "contents")
				s.held.Reply("done")

				return s.held.Call("runs.finish", params{})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents", "assistant: done"},
			run:     "completed",
		},
		{
			name: "calls made together take their results in any order",
			play: func(s *scene) *nytetest.Result {
				s.call("c1", "c2")
				s.held.Respond("c2", "second")

				return s.held.Call("runs.result", params{"call": "c1", "text": "first"})
			},
			entries: []string{"assistant: call c1 read + call c2 read", "tool c2 read ok: second", "tool c1 read ok: first"},
			run:     "running",
		},
		{
			name: "a tool that failed is recorded as an error",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")

				return s.held.Call("runs.result", params{"call": "c1", "text": "no such file", "outcome": "error"})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read error: no such file"},
			run:     "running",
		},
		{
			name: "the next message waits for every result",
			play: func(s *scene) *nytetest.Result {
				s.call("c1", "c2")
				s.held.Respond("c1", "first")

				return s.held.Append(said("too early")...)
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read + call c2 read", "tool c1 read ok: first"},
			run:     "running",
		},
		{
			name: "a steered message lands after the open call's result, not between them",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.say("by the way", "steer")
				s.takes()
				s.held.Respond("c1", "contents")
				s.takes()

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents", "user: by the way"},
			run:     "running",
		},
		{
			name: "a result needs a call the run made",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")

				return s.held.Call("runs.result", params{"call": "c9", "text": "contents"})
			},
			refused: api.CodeNotFound,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "a second result for a call changes nothing",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Respond("c1", "contents")

				return s.held.Call("runs.result", params{"call": "c1", "text": "again"})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a call id can't be used twice in a run",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Respond("c1", "contents")

				return s.held.Append(called("c1", "read"))
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a run can't complete with a call open",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")

				return s.held.Call("runs.finish", params{})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "runs.stop gives every open call an unknown outcome",
			play: func(s *scene) *nytetest.Result {
				s.call("c1", "c2")
				s.held.Respond("c1", "first")
				s.stop()

				return nil
			},
			entries: []string{"assistant: call c1 read + call c2 read", "tool c1 read ok: first", "tool c2 read unknown: " + unknown},
			run:     "stopped",
		},
		{
			name: "runs.finish with an error gives every open call an unknown outcome",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Fail("the model refused")

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read unknown: " + unknown},
			run:     "failed",
		},
		{
			name: "a dropped claim gives every open call an unknown outcome",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Drop()

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read unknown: " + unknown},
			run:     "failed",
		},
		{
			name: "the engine can't record a result for a call the server is running",
			play: func(s *scene) *nytetest.Result {
				s.held.Append(called("c1", "wait")).AssertOK()
				s.runs("c1")

				return s.held.Call("runs.result", params{"call": "c1", "text": "mine"})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 wait"},
			run:     "running",
		},
		{
			name: "the server can't start a call it is already running",
			play: func(s *scene) *nytetest.Result {
				s.held.Append(called("c1", "wait")).AssertOK()
				s.runs("c1")

				return s.held.Call("tools.call", params{"call": "c1"})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 wait"},
			run:     "running",
		},
		{
			name: "the server can't start a call that has its result",
			play: func(s *scene) *nytetest.Result {
				s.call("c1")
				s.held.Respond("c1", "contents")

				return s.held.Call("tools.call", params{"call": "c1"})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a call the server ran takes its result from there",
			play: func(s *scene) *nytetest.Result {
				s.held.Append(called("c1", "wait")).AssertOK()

				tool, running := s.runs("c1")
				tool.Answer(params{"output": "ran"})
				running.End().AssertOK()

				return s.held.Call("runs.result", params{"call": "c1", "text": "mine"})
			},
			entries: []string{"assistant: call c1 wait", "tool c1 wait ok: ran"},
			run:     "running",
		},
		{
			name:    "a message needs a part",
			play:    func(s *scene) *nytetest.Result { return s.held.Append() },
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name: "a tool call needs a name and an input",
			play: func(s *scene) *nytetest.Result {
				return s.held.Append(params{"type": "tool_call", "id": "c1"})
			},
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name: "a text part isn't a call",
			play: func(s *scene) *nytetest.Result {
				return s.held.Append(params{"type": "text", "text": "hi", "name": "read"})
			},
			refused: api.CodeBadRequest,
			run:     "running",
		},
		{
			name:    "one message can't make the same call twice",
			play:    func(s *scene) *nytetest.Result { return s.held.Append(called("c1", "read"), called("c1", "read")) },
			refused: api.CodeBadRequest,
			run:     "running",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()

			last := c.play(s)

			switch {
			case c.refused != "":
				last.AssertCode(c.refused)
			case last != nil:
				last.AssertOK()
			}

			if got := s.transcript(s.chat)[1:]; !slices.Equal(got, c.entries) {
				t.Errorf("the run wrote %q, want %q", got, c.entries)
			}

			if status := s.read(s.chat).Runs[0].Status; status != c.run {
				t.Errorf("the run is %s, want %s", status, c.run)
			}
		})
	}
}

func TestResendingAnIDChangesNothing(t *testing.T) {
	t.Parallel()

	byOwner := func(s *scene) *nytetest.Client { return s.Owner() }
	byEngine := func(s *scene) *nytetest.Client { return s.engine.Client }

	cases := []struct {
		name    string
		by      func(*scene) *nytetest.Client
		method  string
		prepare func(*scene) params
		between func(*scene)
	}{
		{
			name:    "chats.create",
			by:      byOwner,
			method:  "chats.create",
			prepare: func(s *scene) params { s.chat = newID("chat"); return params{"id": s.chat, "title": "one"} },
		},
		{
			name:    "chats.send to an idle chat",
			by:      byOwner,
			method:  "chats.send",
			prepare: func(s *scene) params { return params{"chat": s.chat, "id": newID("entry"), "text": "hello"} },
		},
		{
			name:   "chats.send while the message waits in the inbox",
			by:     byOwner,
			method: "chats.send",
			prepare: func(s *scene) params {
				s.say("first", "steer")
				s.claims()

				return params{"chat": s.chat, "id": newID("entry"), "text": "later", "delivery": "queue"}
			},
		},
		{
			name:   "chats.send after the message landed",
			by:     byOwner,
			method: "chats.send",
			prepare: func(s *scene) params {
				s.say("first", "steer")
				s.claims()

				return params{"chat": s.chat, "id": newID("entry"), "text": "also"}
			},
			between: func(s *scene) { s.takes() },
		},
		{
			name:   "chats.edit",
			by:     byOwner,
			method: "chats.edit",
			prepare: func(s *scene) params {
				first := s.say("first", "steer")
				s.claims()
				s.held.Finish()

				return params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "reworded"}
			},
		},
		{
			name:   "runs.append",
			by:     byEngine,
			method: "runs.append",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()

				return params{"run": s.held.ID, "id": newID("entry"), "parts": []params{called("c1", "read")}}
			},
		},
		{
			name:   "runs.append after the run ended",
			by:     byEngine,
			method: "runs.append",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()

				return params{"run": s.held.ID, "id": newID("entry"), "parts": said("done")}
			},
			between: func(s *scene) { s.held.Finish() },
		},
		{
			name:   "runs.result",
			by:     byEngine,
			method: "runs.result",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()
				s.call("c1")

				return params{"run": s.held.ID, "call": "c1", "text": "contents"}
			},
		},
	}

	type state struct {
		Read       change
		Transcript []string
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			input := c.prepare(s)
			once := c.by(s).Call(c.method, input).JSON().Raw("")

			if c.between != nil {
				c.between(s)
			}

			before := state{s.read(s.chat), s.transcript(s.chat)}
			again := c.by(s).Call(c.method, input).JSON().Raw("")

			if _, isMessage := input["text"]; isMessage && input["id"] != nil {
				other := maps.Clone(input)
				other["text"] = "different"

				c.by(s).Call(c.method, other).AssertCode(api.CodeConflict)
			}

			if after := (state{s.read(s.chat), s.transcript(s.chat)}); !reflect.DeepEqual(after, before) {
				t.Errorf("resending %s changed the chat from\n%+v\nto\n%+v", c.method, before, after)
			}

			if (c.between == nil || c.method != "chats.send") && string(again) != string(once) {
				t.Errorf("%s answered %s, then %s", c.method, once, again)
			}
		})
	}
}

func TestAnIDUsedForAnotherCallIsAConflict(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		call func(s *scene, used string) *nytetest.Result
	}{
		{
			name: "chats.send naming another chat's message",
			call: func(s *scene, used string) *nytetest.Result {
				return s.Owner().Call("chats.send", params{"chat": s.create(), "id": used, "text": "elsewhere"})
			},
		},
		{
			name: "runs.append naming the owner's message",
			call: func(s *scene, used string) *nytetest.Result {
				return s.held.Call("runs.append", params{"id": used, "parts": said("mine")})
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			used := s.say("first", "steer")
			s.claims()

			c.call(s, used).AssertCode(api.CodeConflict)
		})
	}
}

func TestTakeAnswersWithEverythingSinceTheEntryGiven(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	if got := s.takes(); len(got) != 0 {
		t.Errorf("runs.take with nothing steered answered %q", got)
	}

	s.say("also", "steer")
	s.say("later", "queue")

	if got, want := s.takes(), []string{"also"}; !slices.Equal(got, want) {
		t.Errorf("runs.take answered %q, want %q", got, want)
	}

	s.say("and this", "steer")

	if got, want := s.takes(), []string{"also", "and this"}; !slices.Equal(got, want) {
		t.Errorf("runs.take from the same entry answered %q, want %q, so a retry misses nothing", got, want)
	}
}

func TestASteerWaitingForTheClaimIsInTheHistoryTheEngineReads(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("first", "steer")
	s.say("later", "queue")
	s.say("also", "steer")
	s.claims()

	if got, want := history(s.held), []string{"user: first", "user: also"}; !slices.Equal(got, want) || s.held.String("run.input") != first {
		t.Errorf("the claim brought %q for input %s, want %q for %s", got, s.held.String("run.input"), want, first)
	}

	if got := texts(s.read(s.chat).Inbox); !slices.Equal(got, []string{"later"}) {
		t.Errorf("after the claim the inbox holds %q, want the queued message", got)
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
			name:  "a message to an idle chat lands at once and starts a run",
			play:  func(s *scene) { s.say("first", "steer") },
			turns: []string{"queued: first"},
			head:  "first",
		},
		{
			name: "messages sent while a run is queued wait for it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.say("also", "steer")
				s.say("later", "queue")
			},
			turns:   []string{"queued: first"},
			waiting: []string{"also", "later"},
			head:    "first",
		},
		{
			name: "a queued message waits for the run, then starts the next one alone",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("after that", "queue")
				s.held.Finish()
			},
			turns:   []string{"completed: first", "queued: later"},
			waiting: []string{"after that"},
			head:    "later",
		},
		{
			name: "a steer joins the run at the engine's next step",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("also", "steer")
				s.takes()
				s.held.Finish()
			},
			turns: []string{"completed: first, also"},
			head:  "also",
		},
		{
			name: "steers the engine never took go together, before a queued message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("now", "steer")
				s.say("too", "steer")
				s.held.Finish()
			},
			turns:   []string{"completed: first", "queued: now, too"},
			waiting: []string{"later"},
			head:    "too",
		},
		{
			name: "a failed run starts the next waiting message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.held.Fail("the model refused")
			},
			turns: []string{"failed: first", "queued: later"},
			head:  "later",
		},
		{
			name: "a dropped claim fails the run and starts the next waiting message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.held.Drop()
			},
			turns: []string{"failed: first", "queued: later"},
			head:  "later",
		},
		{
			name: "the owner's Stop starts the steers they sent, and holds the queued messages behind them",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
				s.say("later", "queue")
				s.say("also", "steer")
				s.stop()
			},
			turns:   []string{"stopped: first", "queued: also"},
			waiting: []string{"later"},
			head:    "also",
		},
		{
			name: "the owner's Stop takes back a run that answered nothing, with the steers sent to join it",
			play: func(s *scene) {
				s.say("before", "steer")
				s.claims()
				s.held.Finish()
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("also", "steer")
				s.stop()
			},
			turns:   []string{"completed: before"},
			waiting: []string{"later"},
			held:    true,
			head:    "before",
		},
		{
			name: "a run that showed text before the Stop isn't taken back",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Call("runs.progress", params{"item": "0", "kind": "text", "text": "Looking"}).AssertOK()
				s.stop()
			},
			turns: []string{"stopped: first"},
		},
		{
			name: "a subagent's report waiting alone stays held after the owner's Stop",
			play: func(s *scene) {
				s.delegating()
				s.claims()
				child := s.held
				s.say("again", "steer")
				s.claims()
				s.held.Reply("on it")
				child.Reply("found it")
				child.Finish()
				s.stop()
			},
			turns:   []string{"completed: go", "stopped: again"},
			waiting: []string{"found it"},
			held:    true,
		},
		{
			name: "runs.stop with nothing waiting holds nothing",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
				s.stop()
			},
			turns: []string{"stopped: first"},
			head:  "on it",
		},
		{
			name: "stopping a queued run takes its message back, and holds the messages behind it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.say("later", "queue")
				s.stop()
			},
			waiting: []string{"later"},
			held:    true,
		},
		{
			name: "messages waiting when a stop is asked stay held after the run has stopped",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.ends(s.stopsWhileRunning("c1"))
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
		},
		{
			name: "a message sent while the run is stopping lifts the hold, and the steers start once it has stopped",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()

				tool, stopped := s.stopsWhileRunning("c1")

				s.say("later", "queue")
				s.say("now", "steer")
				s.say("too", "steer")
				s.ends(tool, stopped)
			},
			turns:   []string{"stopped: first", "queued: now, too"},
			waiting: []string{"later"},
			head:    "too",
		},
		{
			name: "inbox.deliver while the run is stopping starts the waiting message once it has stopped",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")

				tool, stopped := s.stopsWhileRunning("c1")

				s.deliver()
				s.ends(tool, stopped)
			},
			turns: []string{"stopped: first", "queued: later"},
			head:  "later",
		},
		{
			name: "inbox.deliver starts the held message, and only once",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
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
				s.held.Reply("on it")
				s.say("later", "queue")
				s.stop()
				s.say("resume", "steer")
				s.claims()
				s.held.Finish()
			},
			turns: []string{"stopped: first", "completed: resume", "queued: later"},
			head:  "later",
		},
		{
			name: "a queued message sent while held releases the oldest one first",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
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
				s.held.Reply("on it")
				s.say("later", "queue")
				s.stop()
				s.edit("first", "reworded")
				s.claims()
				s.held.Finish()
			},
			turns: []string{"completed: reworded", "queued: later"},
			head:  "later",
		},
		{
			name: "a move while held keeps the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("reply")
				s.say("later", "queue")
				s.stop()
				s.move("first").AssertOK()
			},
			turns:   []string{"partial: first"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
		},
		{
			name: "removing the last held message ends the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
				s.say("later", "queue")
				s.stop()
				s.remove("later")
			},
			turns: []string{"stopped: first"},
			head:  "on it",
		},
		{
			name: "removing one of several held messages keeps the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.held.Reply("on it")
				s.say("later", "queue")
				s.say("after that", "queue")
				s.stop()
				s.remove("later")
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"after that"},
			held:    true,
			head:    "on it",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			c.play(s)

			seen := s.read(s.chat)
			listed := s.Owner().Call("chats.list", params{}).Decode[row]("chats.0")

			if got := turns(seen); !slices.Equal(got, c.turns) {
				t.Errorf("runs are %q, want %q", got, c.turns)
			}

			if got := texts(seen.Inbox); !slices.Equal(got, c.waiting) {
				t.Errorf("the inbox holds %q, want %q", got, c.waiting)
			}

			if seen.Chat.Held != c.held || listed.Waiting != len(c.waiting) {
				t.Errorf("held is %t with %d waiting on chats.list, want %t with %d", seen.Chat.Held, listed.Waiting, c.held, len(c.waiting))
			}

			if c.head != "" && seen.Head != s.entry(c.head).ID {
				t.Errorf("the head isn't %q", c.head)
			}
		})
	}
}

func TestAMessageKeepsItsIDWhenItLands(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("first", "steer")
	s.claims()

	waiting := s.say("also", "steer")

	if inbox := s.read(s.chat).Inbox; len(inbox) != 1 || inbox[0].ID != waiting || inbox[0].Delivery != "steer" {
		t.Errorf("the inbox holds %+v, want the steer with ID %s", inbox, waiting)
	}

	s.takes()

	if s.entry("first").ID != first || s.entry("also").ID != waiting {
		t.Errorf("the messages landed as %q, want them under the IDs they were sent with", s.transcript(s.chat))
	}
}

func TestEditing(t *testing.T) {
	t.Parallel()

	t.Run("a later message's edit is its sibling, under the same parent", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")
		s.held.Finish()
		second := s.say("second", "steer")
		s.claims()
		s.held.Reply("answer again")
		s.held.Finish()

		edited := s.edit("second", "second, reworded")

		if landed := s.entry("second, reworded"); landed.ID != edited || landed.Parent != answer || s.entry("second").ID != second || s.entry("second").Parent != answer {
			t.Errorf("the edit landed as %+v, want %s under %s beside the old message", landed, edited, answer)
		}

		if got, want := s.transcript(s.chat), []string{"user: first", "assistant: answer", "user: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("the transcript is %q, want %q", got, want)
		}

		if got, want := turns(s.read(s.chat)), []string{"completed: first", "queued: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("runs are %q, want %q", got, want)
		}
	})

	t.Run("the first message's edit is another root", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.held.Reply("reply")
		s.held.Finish()
		s.edit("first", "reworded")

		if reworded := s.entry("reworded"); reworded.Parent != "" || reworded.Number != 3 || s.read(s.chat).Head != reworded.ID {
			t.Errorf("the edit landed as %+v, want entry 3 with no parent at the head", reworded)
		}
	})

	t.Run("an edit stops the live run first, and the waiting messages follow the new run", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.say("later", "queue")
		s.edit("first", "reworded")

		s.held.End().JSON().Equals("run.id", s.held.ID).Equals("run.status", "stopping")
		s.held.Append(said("late")...).AssertCode(api.CodeEnded)

		seen := s.read(s.chat)

		if got, want := turns(seen), []string{"queued: reworded"}; !slices.Equal(got, want) || seen.Chat.Held || !slices.Equal(texts(seen.Inbox), []string{"later"}) {
			t.Errorf("after the edit the runs are %q, held %t with %q waiting; want %q, not held, with later waiting", got, seen.Chat.Held, texts(seen.Inbox), want)
		}

		s.claims()
		s.held.Finish()

		if got, want := turns(s.read(s.chat)), []string{"completed: reworded", "queued: later"}; !slices.Equal(got, want) {
			t.Errorf("after the edit's run the runs are %q, want %q", got, want)
		}
	})

	t.Run("a resent edit doesn't stop the run it started", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		first := s.say("first", "steer")
		s.claims()
		s.held.Finish()

		edit := params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "reworded"}
		s.Owner().Call("chats.edit", edit).AssertOK()
		s.claims()
		s.Owner().Call("chats.edit", edit).AssertOK()

		if got, want := turns(s.read(s.chat)), []string{"running: reworded"}; !slices.Equal(got, want) {
			t.Errorf("after the edit was resent the runs are %q, want %q", got, want)
		}
	})

	t.Run("an edit answers with the thinking level it names, and a refused one leaves the chat's", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		first := s.say("first", "steer")
		s.claims()
		s.held.Finish()

		thinking := func(entry, thinking string) string {
			s.Owner().Call("chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": entry, "text": "reworded", "thinking": thinking})
			return s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[string]("chat.thinking")
		}
		if got := thinking(first, "high"); got != "high" {
			t.Errorf("after an edit with high thinking the chat's is %q", got)
		}
		if got := thinking(newID("entry"), "low"); got != "high" {
			t.Errorf("after a refused edit the chat's thinking is %q, want high", got)
		}
	})

	t.Run("only your messages can be edited", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")
		s.held.Finish()

		cases := []struct {
			entry string
			code  api.Code
		}{
			{answer, api.CodeBadRequest},
			{newID("entry"), api.CodeNotFound},
		}

		for _, c := range cases {
			s.Owner().Call("chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": c.entry, "text": "mine now"}).AssertCode(c.code)
		}

		if got := turns(s.read(s.chat)); !slices.Equal(got, []string{"completed: first"}) {
			t.Errorf("after the refused edits the runs are %q", got)
		}
	})

	t.Run("a refused edit leaves the live run alone", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.held.Reply("answer")

		s.Owner().Call("chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": answer, "text": "mine now"}).AssertCode(api.CodeBadRequest)

		if got, want := turns(s.read(s.chat)), []string{"running: first"}; !slices.Equal(got, want) {
			t.Errorf("after a refused edit the runs are %q, want %q", got, want)
		}
	})
}

func TestMovingNeverLeavesAToolCallOpen(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.call("c1", "c2")
	s.held.Respond("c1", "first")
	s.held.Respond("c2", "second")
	s.held.Reply("done")
	s.held.Finish()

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
		if moved := s.move(c.to); c.refused != "" {
			moved.AssertCode(c.refused)
		} else {
			moved.AssertOK()
		}
	}
}

func TestMovingNeedsAnIdleChatAndContinuesFromTheEntry(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.held.Reply("answer")

	s.move("first").AssertCode(api.CodeConflict)
	s.held.Finish()
	s.move("first").AssertOK()

	if got, want := s.transcript(s.chat), []string{"user: first"}; !slices.Equal(got, want) {
		t.Errorf("after the move the transcript is %q, want %q", got, want)
	}

	s.say("again", "steer")
	s.move("answer").AssertCode(api.CodeConflict)

	if got, want := s.transcript(s.chat), []string{"user: first", "user: again"}; !slices.Equal(got, want) {
		t.Errorf("the next message continued as %q, want %q", got, want)
	}
}

func TestClaimHoldsTheRun(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		end    func(*scene)
		status string
		reason string
		ended  api.Code
	}{
		{name: "runs.finish completes it", end: func(s *scene) { s.held.Call("runs.finish", params{}).AssertOK() }, status: "completed"},
		{name: "runs.finish with an error fails it", end: func(s *scene) { s.held.Call("runs.finish", params{"error": "the model refused"}).AssertOK() }, status: "failed", reason: "the model refused"},
		{name: "runs.stop reaches the engine through the claim", end: func(s *scene) { s.held.Reply("on it"); s.stop() }, status: "stopped"},
		{name: "canceling the claim fails the run as interrupted", end: func(s *scene) { s.held.Drop() }, status: "failed", reason: "interrupted: the engine let go of the run before finishing it", ended: api.CodeCanceled},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			sent := s.say("hello", "steer")
			s.claims()

			s.held.Equals("run.input", sent).Equals("run.status", "running").Equals("chat.id", s.chat).Count("history", 1)

			c.end(s)

			if c.ended != "" {
				s.held.End().AssertCode(c.ended)
			} else {
				s.held.End().JSON().Equals("run.id", s.held.ID)
			}

			if saved := s.read(s.chat).Runs[0]; saved.Status != c.status || saved.Error != c.reason || saved.EndedAt == "" {
				t.Errorf("the run is %s (%q) ended at %q, want %s (%q) with an end time", saved.Status, saved.Error, saved.EndedAt, c.status, c.reason)
			}

			s.held.Append(said("late")...).AssertCode(api.CodeEnded)
		})
	}
}

func TestAFailedRunKeepsTheClassItsEngineGave(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		finish  params
		status  string
		failure string
	}{
		{name: "a class with the error", finish: params{"error": "prompt is too long", "failure": "context_window"}, status: "failed", failure: "context_window"},
		{name: "an error without a class", finish: params{"error": "the model refused"}, status: "failed"},
		{name: "a class without an error completes", finish: params{"failure": "auth"}, status: "completed"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("hello", "steer")
			s.claims()
			s.held.Call("runs.finish", c.finish).AssertOK()

			if saved := s.read(s.chat).Runs[0]; saved.Status != c.status || saved.Failure != c.failure {
				t.Errorf("turns.watch shows the run %s with failure %q, want %s with %q", saved.Status, saved.Failure, c.status, c.failure)
			}
		})
	}

	t.Run("a class the server doesn't know is refused", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("hello", "steer")
		s.claims()
		s.held.Call("runs.finish", params{"error": "odd", "failure": "cosmic_rays"}).AssertCode(api.CodeBadRequest)
	})
}

func TestOnlyTheClaimingConnectionWritesTheRun(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.call("c1")

	held := s.held.ID

	for _, c := range []struct {
		method string
		input  params
	}{
		{"runs.append", params{"run": held, "id": newID("entry"), "parts": said("mine now")}},
		{"runs.result", params{"run": held, "call": "c1", "text": "contents"}},
		{"runs.take", params{"run": held, "after": s.held.String("run.input")}},
		{"runs.progress", params{"run": held, "item": "0", "kind": "text", "text": "mine now"}},
		{"runs.finish", params{"run": held}},
	} {
		s.Engine().Call(c.method, c.input).AssertCode(api.CodeDenied)
	}

	s.held.Respond("c1", "contents")
	s.held.Finish()

	if got, want := turns(s.read(s.chat)), []string{"completed: go"}; !slices.Equal(got, want) {
		t.Errorf("after the refusals the runs are %q, want %q", got, want)
	}
}

func TestStopOnlyStopsTheRunItNames(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.say("later", "queue")
	s.held.Finish()

	first := s.read(s.chat).Runs[0].ID

	for range 2 {
		s.Owner().Call("runs.stop", params{"chat": s.chat, "run": first}).AssertOK()
	}

	if got, want := turns(s.read(s.chat)), []string{"completed: first", "queued: later"}; !slices.Equal(got, want) {
		t.Errorf("after late stops the runs are %q, want %q", got, want)
	}

	elsewhere := s.create()
	s.send(elsewhere, "elsewhere", "steer")

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.read(elsewhere).Runs[0].ID}).AssertCode(api.CodeNotFound)
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.read(s.chat).Runs[1].ID}).AssertOK()

	if got, want := turns(s.read(s.chat)), []string{"completed: first"}; !slices.Equal(got, want) {
		t.Errorf("after stopping the live run, which answered nothing, the runs are %q, want %q", got, want)
	}

	if got := turns(s.read(elsewhere)); !slices.Equal(got, []string{"queued: elsewhere"}) {
		t.Errorf("the other chat's runs are %q, want it still queued", got)
	}
}

func TestAQueuedRunStopsInOneStep(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next()
	s.stop()

	for runs := watching.Next().Decode[[]run]("runs"); len(runs) > 0; runs = watching.Next().Decode[[]run]("runs") {
		t.Errorf("a queued run being stopped read %s, want it taken back at once", runs[0].Status)
	}

	s.engine.Call("runs.claim", params{}).JSON().Missing("run")
}

func TestARunningRunReadsStoppingUntilItsToolsHaveEnded(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	tool, stopped := s.stopsWhileRunning("c1")

	if seen := s.read(s.chat); seen.Runs[0].Status != "stopping" || !seen.Chat.Held {
		t.Errorf("while its tool runs the run is %s with held %t, want stopping and held from the moment the stop was asked", seen.Runs[0].Status, seen.Chat.Held)
	}

	if stopped.Answered() {
		t.Fatalf("runs.stop answered (%v) while the run was still stopping", stopped.End().Err())
	}

	s.held.End().JSON().Equals("run.id", s.held.ID)

	for _, c := range []struct {
		method string
		input  params
	}{
		{"runs.append", params{"id": newID("entry"), "parts": said("late")}},
		{"runs.result", params{"call": "c1", "text": "mine"}},
		{"runs.progress", params{"item": "0", "kind": "text", "text": "late"}},
		{"runs.take", params{"after": s.held.String("run.input")}},
	} {
		s.held.Call(c.method, c.input).AssertCode(api.CodeEnded)
	}

	s.held.Call("runs.finish", params{}).JSON().Equals("run.status", "stopping")
	s.ends(tool, stopped)

	if seen := s.read(s.chat); seen.Runs[0].Status != "stopped" || seen.Chat.Held {
		t.Errorf("once its tool ended the run is %s with held %t, want stopped and nothing held", seen.Runs[0].Status, seen.Chat.Held)
	}

	if got, want := s.transcript(s.chat), []string{"user: go", "assistant: call c1 wait", "tool c1 wait stopped: partial"}; !slices.Equal(got, want) {
		t.Errorf("the transcript is %q, want %q", got, want)
	}
}

func TestAStopWinsOverAFailureAskedFirst(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.held.Append(called("c1", "wait")).AssertOK()

	tool, _ := s.runs("c1")
	failed := s.held.Watch("runs.finish", params{"error": "the model refused"})

	s.held.End()

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.live()})

	watching.Until(func(j *nytetest.JSON) bool { return j.Count("runs", 1).String("runs.0.status") == "stopping" })
	s.ends(tool, stopped)
	failed.End().AssertOK()

	if saved := s.read(s.chat).Runs[0]; saved.Status != "stopped" || saved.Error != "" {
		t.Errorf("the run is %s (%q), want stopped", saved.Status, saved.Error)
	}
}

func TestAChatThatDoesNotExistIsRefused(t *testing.T) {
	t.Parallel()

	s := start(t)
	missing := newID("chat")

	for _, c := range []struct {
		method string
		input  params
	}{
		{"chats.update", params{"chat": missing, "title": "renamed"}},
		{"chats.read", params{"chat": missing}},
		{"turns.watch", params{"chat": missing}},
		{"chats.send", params{"chat": missing, "id": newID("entry"), "text": "hello"}},
		{"chats.edit", params{"chat": missing, "id": newID("entry"), "entry": newID("entry"), "text": "hello"}},
		{"chats.move", params{"chat": missing, "entry": newID("entry")}},
		{"inbox.remove", params{"chat": missing, "item": newID("entry")}},
		{"inbox.deliver", params{"chat": missing}},
		{"runs.stop", params{"chat": missing, "run": newID("run")}},
	} {
		s.Owner().Call(c.method, c.input).AssertCode(api.CodeNotFound)
	}
}

func TestAChatKeepsWhatItWasCreatedWith(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("word ", 20)

	cases := []struct {
		name   string
		create params
		send   string
		title  string
	}{
		{name: "a title given stays", create: params{"title": "Plans"}, send: "hello", title: "Plans"},
		{name: "without one, the first line of the first message is the title", send: "  hello there\nmore", title: "hello there"},
		{name: "a long first line is cut", send: long, title: strings.TrimSpace(long[:60]) + "…"},
		{name: "the folder is kept", create: params{"folder": "/work/site"}, send: "hello", title: "hello"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := start(t)
			made := newID("chat")

			input := params{"id": made}
			maps.Copy(input, c.create)

			s.Owner().Call("chats.create", input).AssertOK()
			s.send(made, c.send, "steer")
			s.send(made, "a second message", "queue")

			folder, _ := c.create["folder"].(string)

			s.Owner().Call("chats.read", params{"chat": made}).JSON().
				Equals("chat.id", made).
				Equals("chat.title", c.title).
				Where("chat", func(chat struct {
					Folder string `json:"folder"`
				},
				) bool {
					return chat.Folder == folder
				})
		})
	}

	t.Run("chats.update renames it", func(t *testing.T) {
		t.Parallel()

		s := start(t)
		made := s.create()
		s.send(made, "hello", "steer")
		s.Owner().Call("chats.update", params{"chat": made, "title": "Renamed"}).AssertOK()

		s.Owner().Call("chats.read", params{"chat": made}).JSON().Equals("chat.title", "Renamed")
	})

	t.Run("a folder that isn't absolute is refused", func(t *testing.T) {
		t.Parallel()

		start(t).Owner().Call("chats.create", params{"id": newID("chat"), "folder": "work/site"}).AssertCode(api.CodeBadRequest)
	})
}

func TestAnEngineOfAnotherVersionIsRefused(t *testing.T) {
	t.Parallel()

	s := start(t)

	s.Engine().Call("engine.hello", params{"version": "older"}).AssertCode(api.CodeDenied)
	s.Engine().Call("engine.hello", params{"version": "test"}).AssertOK()
}

func TestAWatchFollowsTheChatTurnByTurn(t *testing.T) {
	t.Parallel()

	s := play(t)
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	empty := watching.Next()

	first := s.say("first", "steer")
	landed := watching.Next()

	s.claims()

	claimedRun := watching.Next()
	queued := s.say("held back", "queue")
	waiting := watching.Next()
	appended := s.held.Reply("reply")
	replied := watching.Next()

	s.remove("held back")

	removed := watching.Next()

	s.held.Finish()

	finished := watching.Next()

	empty.Count("turns", 0).Count("runs", 0).Count("inbox", 0).Equals("chat.id", s.chat).Missing("head")

	landed.Count("turns", 1).
		Equals("turns.0.id", first).
		Equals("turns.0.text", "first").
		Equals("head", first).
		Equals("chat.title", "first").
		Count("runs", 1).
		Equals("runs.0.status", "queued").
		Equals("turns.0.run", landed.String("runs.0.id"))

	claimedRun.Count("runs", 1).Equals("runs.0.status", "running").Count("turns", 1).Equals("turns.0.text", "first")

	waiting.Count("turns", 1).Count("runs", 1).Equals("inbox.0.text", "held back").Count("inbox", 1).Equals("waiting", 1).Equals("waiting_ids", []string{queued})

	replied.Count("turns", 1).
		Equals("turns.0.id", first).
		Equals("turns.0.text", "first").
		Equals("turns.0.answer.id", appended).
		Equals("turns.0.answer.text", "reply").
		Equals("turns.0.work.steps", 1).
		Equals("head", appended).
		Equals("inbox.0.text", "held back").
		Equals("chat.title", "first")

	removed.Count("inbox", 0).Count("turns", 1).Count("runs", 1).Equals("head", appended)

	finished.Count("runs", 1).Equals("runs.0.status", "completed").Count("turns", 1).Equals("turns.0.text", "first")

	again := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	got := again.Next()
	again.Cancel()

	if string(got.Raw("")) != string(finished.Raw("")) {
		t.Errorf("a watch opened again first sent %s, want it identical to the latest event: %s", got.Raw(""), finished.Raw(""))
	}

	if read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON(); string(read.Raw("")) != string(got.Raw("")) {
		t.Errorf("chats.read answered %s, want the first event of the watch: %s", read.Raw(""), got.Raw(""))
	}

	again.End().AssertCode(api.CodeCanceled)
}

func TestTheChatListFollowsEveryChat(t *testing.T) {
	t.Parallel()

	s := start(t)
	watching := s.Owner().Watch("chats.watch", params{})
	watching.Next().Count("chats", 0)

	first, second := newID("chat"), newID("chat")

	describe := func(listed []row) []string {
		described := make([]string, len(listed))

		for i, chat := range listed {
			described[i] = chat.ID + " " + chat.Title + ": " + cmp.Or(chat.Status, "idle") + ", " + strconv.Itoa(chat.Waiting) + " waiting"
		}

		return described
	}

	var claimed *enginetest.Run

	steps := []struct {
		name  string
		write func()
		want  []string
	}{
		{
			name:  "a chat is created",
			write: func() { s.Owner().Call("chats.create", params{"id": first}).AssertOK() },
			want:  []string{first + " : idle, 0 waiting"},
		},
		{
			name:  "it is renamed",
			write: func() { s.Owner().Call("chats.update", params{"chat": first, "title": "Plans"}).AssertOK() },
			want:  []string{first + " Plans: idle, 0 waiting"},
		},
		{
			name:  "another is created",
			write: func() { s.Owner().Call("chats.create", params{"id": second}).AssertOK() },
			want:  []string{second + " : idle, 0 waiting", first + " Plans: idle, 0 waiting"},
		},
		{
			name:  "it gets a message",
			write: func() { s.send(first, "go", "steer") },
			want:  []string{first + " Plans: queued, 0 waiting", second + " : idle, 0 waiting"},
		},
		{
			name:  "its run is claimed",
			write: func() { claimed = s.engine.Claim() },
			want:  []string{first + " Plans: running, 0 waiting", second + " : idle, 0 waiting"},
		},
		{
			name:  "a message waits in its inbox",
			write: func() { s.send(first, "later", "queue") },
			want:  []string{first + " Plans: running, 1 waiting", second + " : idle, 0 waiting"},
		},
		{
			name:  "its run ends and the next starts",
			write: func() { claimed.Finish() },
			want:  []string{first + " Plans: queued, 0 waiting", second + " : idle, 0 waiting"},
		},
	}

	for _, step := range steps {
		step.write()

		if got := describe(watching.Next().Decode[[]row]("chats")); !slices.Equal(got, step.want) {
			t.Errorf("after %s the list's event is %q, want %q", step.name, got, step.want)
		}
	}

	everything := []string{first + " Plans: queued, 0 waiting", second + " : idle, 0 waiting"}

	again := s.Owner().Watch("chats.watch", params{}).Next()
	listed := s.Owner().Call("chats.list", params{}).JSON()

	for _, got := range []*nytetest.JSON{again, listed} {
		got.Missing("more")

		if described := describe(got.Decode[[]row]("chats")); !slices.Equal(described, everything) {
			t.Errorf("a list read again is %q, want %q as a snapshot", described, everything)
		}
	}
}

func TestTheChatListComesAPageAtATime(t *testing.T) {
	t.Parallel()

	s := start(t)

	made := map[string]bool{}

	for range 120 {
		made[s.create()] = true
	}

	seen := map[string]bool{}

	var before params

	for pages := 0; ; pages++ {
		input := params{}
		if before != nil {
			input["before"] = before
		}

		page := s.Owner().Call("chats.list", input).Decode[struct {
			Chats []row `json:"chats"`
			More  bool  `json:"more"`
		}]("")

		if len(page.Chats) > 50 {
			t.Fatalf("a page holds %d chats, want at most 50", len(page.Chats))
		}

		for _, chat := range page.Chats {
			if seen[chat.ID] {
				t.Fatalf("chat %s came on two pages", chat.ID)
			}

			seen[chat.ID] = true
		}

		if !page.More {
			break
		}

		last := page.Chats[len(page.Chats)-1]
		before = params{"sequence": last.Sequence, "chat": last.ID}

		if pages > 5 {
			t.Fatal("the list never ended")
		}
	}

	if len(seen) != len(made) {
		t.Errorf("the pages held %d chats, want all %d", len(seen), len(made))
	}

	s.Owner().Watch("chats.watch", params{}).Next().Count("chats", 50).Equals("more", true)
}

func TestBusySubagentsLeaveTheChatListEveryRootChat(t *testing.T) {
	t.Parallel()

	s := start(t)
	roots := map[string]bool{}
	for range 30 {
		roots[s.create()] = true
	}
	parent := s.create()
	roots[parent] = true

	for i := range 50 {
		side := newID("chat")
		s.Owner().Call("chats.create", params{"id": side, "side_of": parent, "title": fmt.Sprintf("%03d %s", i, strings.Repeat("t", 190))}).AssertOK()
		s.send(side, "go", "")
		run := s.engine.Claim()
		run.Call("runs.progress", params{"item": "call", "kind": "tool", "name": "bash", "input": params{"command": strings.Repeat("c", 480)}}).AssertOK()
	}

	listed := s.Owner().Watch("chats.watch", params{}).Until(func(j *nytetest.JSON) bool {
		return len(j.Decode[[]struct{}]("chats")) > len(roots)
	}).Decode[[]struct {
		ID     string `json:"id"`
		Parent string `json:"parent"`
	}]("chats")

	shown := 0
	for _, chat := range listed {
		if chat.Parent == "" && roots[chat.ID] {
			shown++
		}
	}
	if shown != len(roots) {
		t.Errorf("chats.watch listed %d of the %d root chats while 50 subagents worked, want every one", shown, len(roots))
	}
}

func TestRestartQueuesOrEndsTheRunsTheServerLeft(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		leave   func(*scene)
		turns   []string
		waiting []string
		held    bool
	}{
		{
			name: "a running run with no call open goes back in the queue, and the next message waits for it",
			leave: func(s *scene) {
				s.Restart()
				s.held.End().AssertCode(api.CodeCanceled)
			},
			turns:   []string{"queued: first"},
			waiting: []string{"later"},
		},
		{
			name: "a running run with a call open goes back in the queue, and the call's result is unknown",
			leave: func(s *scene) {
				s.call("c1")
				s.Restart()
			},
			turns:   []string{"queued: first"},
			waiting: []string{"later"},
		},
		{
			name: "a stopping run is stopped and its inbox stays held",
			leave: func(s *scene) {
				s.stopsWhileRunning("c1")
				s.Restart()
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("first", "steer")
			s.claims()
			s.say("later", "queue")

			c.leave(s)

			seen := s.read(s.chat)

			if got := turns(seen); !slices.Equal(got, c.turns) || seen.Runs[0].Error != "" {
				t.Errorf("after a restart the runs are %q with %q, want %q with no error", got, seen.Runs[0].Error, c.turns)
			}

			if got := texts(seen.Inbox); !slices.Equal(got, c.waiting) || seen.Chat.Held != c.held {
				t.Errorf("after a restart the inbox holds %q, held %t; want %q, held %t", got, seen.Chat.Held, c.waiting, c.held)
			}

			for _, e := range s.path(s.chat) {
				if e.Message.Role == "tool" && e.Message.Outcome != "unknown" {
					t.Errorf("the call left open has the result %q, want unknown", e.line())
				}
			}
		})
	}
}

func TestARunRemembersItsFolderBeforeAndAfterHoweverItEnds(t *testing.T) {
	t.Parallel()

	ran := func(tool *extensiontest.Call, running *nytetest.Stream) {
		tool.Answer(params{"output": "ran"})
		running.End().AssertOK()
	}

	cases := []struct {
		name     string
		snapshot bool
		end      func(s *scene, tool *extensiontest.Call, running *nytetest.Stream)
		status   string
	}{
		{
			name:     "a run that completes",
			snapshot: true,
			end: func(s *scene, tool *extensiontest.Call, running *nytetest.Stream) {
				ran(tool, running)
				s.held.Finish()
			},
			status: "completed",
		},
		{
			name:     "a run that fails",
			snapshot: true,
			end: func(s *scene, tool *extensiontest.Call, running *nytetest.Stream) {
				ran(tool, running)
				s.held.Fail("the model gave up")
			},
			status: "failed",
		},
		{
			name:     "a run stopped while the server runs its tool is snapshotted once the tool has exited",
			snapshot: true,
			end: func(s *scene, tool *extensiontest.Call, _ *nytetest.Stream) {
				s.ends(tool, s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.live()}))
			},
			status: "stopped",
		},
		{
			name: "a server that takes no snapshots has none",
			end: func(s *scene, tool *extensiontest.Call, running *nytetest.Stream) {
				ran(tool, running)
				s.held.Finish()
			},
			status: "completed",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			folder := t.TempDir()
			tree := func() string { return "" }

			if c.snapshot {
				repo := gittest.New(t)
				folder = repo.Dir
				tree = func() string {
					staged := repo.With("GIT_INDEX_FILE=" + filepath.Join(t.TempDir(), "index"))
					staged.Git("add", "-A")

					return strings.TrimSpace(string(staged.Git("write-tree")))
				}
			}

			touch := func(name string) {
				if err := os.WriteFile(filepath.Join(folder, name), nil, 0o600); err != nil {
					t.Fatal(err)
				}
			}

			s := start(t)
			s.chat = newID("chat")
			s.Owner().Call("chats.create", params{"id": s.chat, "folder": folder}).AssertOK()

			touch("start")
			s.say("go", "steer")
			s.claims()

			before := tree()

			if claimed, saved := s.held.Decode[run]("run").Before, s.read(s.chat).Runs[0].Before; claimed != before || saved != before {
				t.Errorf("when the engine had the run, it read before %q and the chat %q; want %q", claimed, saved, before)
			}

			s.held.Append(called("engine", "read"), called("server", "wait")).AssertOK()
			touch("engine.txt")

			for range 2 {
				s.held.Respond("engine", "ran")
			}

			tool, running := s.runs("server")
			touch("server.txt")

			c.end(s, tool, running)

			after := tree()
			finished := s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool {
				return j.Decode[[]run]("runs")[0].After == after
			}).Decode[[]run]("runs")[0]

			if got, want := []string{finished.Before, finished.After}, []string{before, after}; finished.Status != c.status || !slices.Equal(got, want) {
				t.Errorf("the run is %s with before and after %q; want %s with %q", finished.Status, got, c.status, want)
			}
		})
	}
}

func TestAReplyShowsWhileItIsWrittenAndGivesWayToItsEntry(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next().Missing("live")

	s.Engine().Call("runs.progress", params{"run": s.held.ID, "item": "0", "kind": "text", "text": "not mine"}).AssertCode(api.CodeDenied)
	s.held.Progress("0", "text", "Hel")

	watching.Next().Equals("live", params{"run": s.held.ID, "items": []params{{"id": "0", "kind": "text", "text": "Hel"}}})

	s.held.Progress("0", "text", "lo")

	watching.Next().Missing("live.items.0.offset").Equals("live.items.0.text", "Hello")
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Missing("live.items.0.offset").Equals("live.items.0.text", "Hello")

	s.held.Reply("Hello")

	watching.Next().Missing("live").Count("turns", 1).Equals("turns.0.answer.text", "Hello")
}

func TestAToolsOutputShowsUntilItsResultLands(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		tool   string
		show   func(*scene, *extensiontest.Call)
		result func(*scene, *extensiontest.Call, *nytetest.Stream)
	}{
		{
			name:   "a tool the engine runs",
			tool:   "read",
			show:   func(s *scene, _ *extensiontest.Call) { s.held.Progress("c1", "tool", "partial") },
			result: func(s *scene, _ *extensiontest.Call, _ *nytetest.Stream) { s.held.Respond("c1", "partial output") },
		},
		{
			name: "a tool the server runs",
			tool: "wait",
			show: func(s *scene, tool *extensiontest.Call) {
				if err := tool.Emit("partial"); err != nil {
					s.t.Fatal(err)
				}
			},
			result: func(_ *scene, tool *extensiontest.Call, running *nytetest.Stream) {
				tool.Answer(params{"output": "partial output"})
				running.End().AssertOK()
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()
			s.held.Append(called("c1", c.tool)).AssertOK()

			var (
				tool    *extensiontest.Call
				running *nytetest.Stream
			)

			if c.tool == "wait" {
				tool, running = s.runs("c1")
			}

			turn := s.read(s.chat).Turns[0].ID
			watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
			briefly := s.Owner().Watch("turns.watch", params{"chat": s.chat, "brief": true})
			working := s.Owner().Watch("work.watch", params{"chat": s.chat, "turn": turn})
			showing := func(item string) func(*nytetest.JSON) bool {
				return func(j *nytetest.JSON) bool {
					shown := j.Decode[workChange]("").Live

					return shown != nil && slices.ContainsFunc(shown.Items, func(i liveItem) bool { return i.ID == item })
				}
			}

			c.show(s, tool)

			watching.Until(showing("c1")).Equals("live.items.0.kind", "tool").Equals("live.items.0.text", "partial")
			briefly.Until(showing("c1")).Equals("live.items.0.kind", "tool").Equals("live.items.0.text", "")
			working.Until(showing("c1")).Equals("live.items.0.kind", "tool").Equals("live.items.0.text", "partial")

			c.result(s, tool, running)

			if after := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON(); showing("c1")(after) {
				t.Errorf("once its result landed the tool still shows as %s", after.Raw("live"))
			}

			landed := working.Until(func(j *nytetest.JSON) bool {
				return slices.ContainsFunc(j.Decode[workChange]("").Steps, func(done step) bool { return done.Key == "call:c1" && done.Outcome == "ok" })
			})

			if work := landed.Decode[workChange](""); work.Steps[slices.IndexFunc(work.Steps, func(done step) bool { return done.Key == "call:c1" })].Text != "partial output" || showing("c1")(landed) {
				t.Errorf("the turn's work brings the result as %s, want its output and the tool gone from live", landed.Raw(""))
			}

			s.held.Progress("r", "text", "Done")

			if after := watching.Until(showing("r")); showing("c1")(after) {
				t.Errorf("once its result landed a watcher still sees the tool as %s", after.Raw("live"))
			}
		})
	}
}

func TestEndingARunKeepsTheTextThatWasShown(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		first func(*scene)
		then  func(*scene)
		end   func(*scene)
		saved []string
	}{
		{
			name:  "runs.stop keeps the text and not the thinking",
			end:   func(s *scene) { s.stop() },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "runs.finish with an error keeps it",
			end:   func(s *scene) { s.held.Fail("the model refused") },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "a dropped claim keeps it",
			end:   func(s *scene) { s.held.Drop() },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "a run that completed saved what it chose",
			end:   func(s *scene) { s.held.Finish() },
			saved: []string{"user: go"},
		},
		{
			name:  "text the engine already saved isn't saved again",
			then:  func(s *scene) { s.held.Reply("Half a sentence") },
			end:   func(s *scene) { s.stop() },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "text after a call left open isn't saved",
			first: func(s *scene) { s.call("c1") },
			end:   func(s *scene) { s.stop() },
			saved: []string{"user: go", "assistant: call c1 read", "tool c1 read unknown: " + unknown},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()

			if c.first != nil {
				c.first(s)
			}

			s.held.Progress("0", "text", "Half a ")
			s.held.Progress("0", "text", "sentence")
			s.held.Progress("1", "thinking", "unsigned thoughts")

			if c.then != nil {
				c.then(s)
			}

			c.end(s)

			if got := s.transcript(s.chat); !slices.Equal(got, c.saved) {
				t.Errorf("the chat ends with %q, want %q", got, c.saved)
			}

			s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Missing("live")
		})
	}
}

func TestAStopEndsTheRunWhenItsCallerHangsUpWhileItsChildrenStop(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	parent := s.held

	var children []string

	parent.Append(enginetest.ToolCall("c1", "delegate", params{"task": "one"}), enginetest.ToolCall("c2", "delegate", params{"task": "two"})).AssertOK()
	for _, call := range []string{"c1", "c2"} {
		parent.Watch("tools.call", params{"call": call})
		s.claims()
		children = append(children, s.held.Chat)
	}

	s.held.Append(called("x", "wait")).AssertOK()

	tool, _ := s.runs("x")
	watching := s.Owner().Watch("turns.watch", params{"chat": children[1]})
	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	hangingUp := s.Owner().Dial()
	hangingUp.Watch("runs.stop", params{"chat": s.chat, "run": parent.ID})

	watching.Until(func(j *nytetest.JSON) bool { return j.Count("runs", 1).String("runs.0.status") == "stopping" })
	hangingUp.Close()
	tool.AwaitCancel()
	tool.Answer(params{"output": "partial", "outcome": "stopped"})

	following.Until(func(j *nytetest.JSON) bool { return j.Decode[[]run]("runs")[0].EndedAt != "" }).Equals("runs.0.status", "stopped")
	s.Owner().Call("chats.read", params{"chat": children[0]}).JSON().Equals("runs.0.status", "stopped")
}

func TestACompactionIsAnEntryTheNextRunIsHandedInOrder(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.held.Reply("an answer")

	summary := params{"id": newID("entry"), "text": "what came before"}
	saved := s.held.Call("runs.compact", summary).Decode[entry]("entry")

	if saved.line() != "compaction: what came before" {
		t.Fatalf("runs.compact answered %q, want the summary as a compaction entry", saved.line())
	}

	s.held.Call("runs.compact", summary).JSON().Equals("entry.id", saved.ID)
	s.held.Append(called("c1", "edit")).AssertOK()
	s.held.Call("runs.compact", params{"id": newID("entry"), "text": "too soon"}).AssertCode(api.CodeConflict)
	s.held.Respond("c1", "edited")
	s.held.Finish()
	s.say("second", "steer")
	s.claims()

	if got, want := history(s.held), []string{"compaction: what came before", "assistant: call c1 edit", "tool c1 edit ok: edited", "user: second"}; !slices.Equal(got, want) {
		t.Errorf("the next run was handed\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestAWatcherHoldsWhatAFreshReadShows(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("A", "steer")

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	latest := watching.Next()
	matches := func() {
		t.Helper()

		fresh := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Raw("")

		for string(latest.Raw("")) != string(fresh) {
			latest = watching.Next()
		}
	}

	matches()

	s.claims()
	s.call("c1")
	matches()

	s.held.Call("runs.result", params{"call": "c1", "text": "boom", "outcome": "error"}).AssertOK()
	s.held.Reply("done A")
	s.held.Finish()
	matches()

	s.say("B", "steer")
	s.claims()
	s.call("c2")
	s.say("S", "steer")
	s.held.Respond("c2", "contents")
	s.takes()
	matches()

	s.held.Reply("after S")
	s.held.Finish()
	matches()

	s.edit("B", "B again")
	matches()

	s.claims()
	s.held.Reply("done B again")
	s.held.Finish()
	matches()

	s.move("done A").AssertOK()
	matches()

	s.say("C", "steer")
	s.claims()
	s.held.Call("runs.compact", params{"id": newID("entry"), "text": "what came before"}).AssertOK()
	s.call("c3")
	s.stop()
	matches()
}

func TestATurnFoldsItsWork(t *testing.T) {
	t.Parallel()

	s := play(t)
	message := s.say("look", "steer")
	s.claims()

	s.held.Append(
		params{"type": "thinking", "text": "hmm", "signature": "opaque"},
		enginetest.Text("let me read it"),
		called("c1", "read"),
		called("c2", "shell"),
	).AssertOK()

	output := strings.Repeat("the file\n", 1000)
	s.held.Respond("c1", output)
	s.held.Call("runs.result", params{"call": "c2", "text": "no", "outcome": "error"}).AssertOK()

	answered := s.held.Reply("It says the file.")
	s.held.Finish()

	read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON()
	read.Count("turns", 1).Scope("turns.0", func(got *nytetest.JSON) {
		got.Equals("id", message).
			Equals("text", "look").
			Equals("work", params{"steps": 2, "calls": 2, "failed": 1}).
			Equals("answer.id", answered).
			Equals("answer.text", "It says the file.").
			Has("answer.created_at")
	})

	if strings.Contains(string(read.Raw("")), "opaque") {
		t.Error("chats.read carries the thinking's signature")
	}

	listed := s.Owner().Call("work.list", params{"chat": s.chat, "turn": message}).JSON()
	if got, want := read.Raw("turns.0.steps"), listed.Raw("steps"); !bytes.Equal(got, want) {
		t.Errorf("chats.read's turn carries the steps %s, want work.list's %s", got, want)
	}

	work := listed.Decode[workChange]("")

	kinds := make([]string, len(work.Steps))
	for i, done := range work.Steps {
		kinds[i] = done.Kind + " " + done.Key[max(0, strings.Index(done.Key, "call:")):]
	}

	if want := []string{"thinking " + work.Steps[0].Key, "text " + work.Steps[1].Key, "tool call:c1", "tool call:c2", "text " + work.Steps[4].Key}; !slices.Equal(kinds, want) {
		t.Errorf("work.list sent steps %q, want %q", kinds, want)
	}

	if read := work.Steps[2]; read.Outcome != "ok" || read.Clipped != len(output) || len(read.Text) > 2<<10 || read.Result == "" {
		t.Errorf("the read's step is %+v, want its output clipped to 2 KB with its whole length and its result", read)
	}

	if whole := s.Owner().Call("entries.read", params{"chat": s.chat, "entry": work.Steps[2].Result}).Decode[entry]("entry"); whole.Message.text() != output {
		t.Errorf("entries.read read the result as %d bytes, want it whole", len(whole.Message.text()))
	}

	s.Owner().Call("entries.read", params{"chat": s.chat, "entry": work.Steps[0].Entry}).JSON().Missing("entry.message.parts.0.signature")
}

func TestOlderTurnsComeAPageAtATime(t *testing.T) {
	t.Parallel()

	s := play(t)

	var sent []string

	for i := range 30 {
		sent = append(sent, s.say(fmt.Sprint("question ", i), "steer"))
		s.claims()
		s.held.Reply(strings.Repeat("x", 9<<10))
		s.held.Finish()
	}

	read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON()

	if size := len(read.Raw("")); size > 72<<10 {
		t.Errorf("chats.read is %d bytes, want a page of turns within 64 KB and little else", size)
	}

	var got []string

	for _, held := range read.Decode[[]turn]("turns") {
		got = append(got, held.ID)
	}

	for earlier := read.Decode[change]("").Earlier; earlier != ""; {
		older := s.Owner().Call("turns.list", params{"chat": s.chat, "before": earlier}).Decode[change]("")

		ids := make([]string, 0, len(older.Turns)+len(got))
		for _, held := range older.Turns {
			ids = append(ids, held.ID)
		}

		got = append(ids, got...)
		earlier = older.Earlier
	}

	if !slices.Equal(got, sent) {
		t.Errorf("the pages held %d turns, want every one of the %d once, in order", len(got), len(sent))
	}

	s.edit("question 3", "question 3 again")
	s.Owner().Call("turns.list", params{"chat": s.chat, "before": sent[20]}).AssertCode(api.CodeConflict)
}

func TestTheTreeOffersOnlyWhatAMoveTakes(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("A", "steer")
	s.claims()
	s.held.Append(enginetest.Text("let me look"), called("c1", "read")).AssertOK()
	s.held.Respond("c1", "found")
	s.held.Reply("done")
	s.held.Finish()
	s.edit("A", "A again")

	nodes := s.Owner().Call("entries.list", params{"chat": s.chat}).Decode[[]struct {
		ID     string `json:"id"`
		Role   string `json:"role"`
		Label  string `json:"label"`
		OnPath bool   `json:"on_path"`
	}]("nodes")

	var labels []string

	for _, node := range nodes {
		labels = append(labels, fmt.Sprint(node.Role, " ", node.Label, " ", node.OnPath))
	}

	if want := []string{"user A false", "assistant done false", "user A again true"}; !slices.Equal(labels, want) {
		t.Errorf("entries.list listed %q, want %q", labels, want)
	}

	s.claims()
	s.held.Finish()

	for _, node := range nodes {
		s.Owner().Call("chats.move", params{"chat": s.chat, "entry": node.ID}).AssertOK()
	}
}

func TestAReplyBegunAgainCapsToTail(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.held.Progress("reply", "text", "first draft")

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next().Missing("live.items.0.offset").Equals("live.items.0.text", "first draft")

	s.held.Reply("first draft")
	watching.Next()

	longer := strings.Repeat("B", 20<<10)
	s.held.Progress("reply", "text", longer)

	watching.Until(func(j *nytetest.JSON) bool { return j.Decode[change]("").Live != nil }).
		Equals("live.items.0.offset", len(longer)-16<<10).
		Equals("live.items.0.text", longer[len(longer)-16<<10:])

	s.held.Progress("reply", "text", "C")

	watching.Next().
		Equals("live.items.0.offset", len(longer)+1-16<<10).
		Equals("live.items.0.text", longer[len(longer)-16<<10+1:]+"C")
}

func TestTheSameEditSentTwiceAtOnceLandsOnce(t *testing.T) {
	t.Parallel()

	s := start(t)
	other := s.Owner().Dial()

	for range 10 {
		s.chat = s.create()
		first := s.say("first", "")
		edited := params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "edited"}

		for _, sent := range []*nytetest.Stream{s.Owner().Watch("chats.edit", edited), other.Watch("chats.edit", edited)} {
			sent.End().AssertOK()
		}

		read := s.read(s.chat)

		if last := read.Runs[len(read.Runs)-1]; last.Status != "queued" || read.Head != edited["id"] {
			t.Fatalf("after the same edit twice, the chat's head is %s and its last run %s, want the edit at the head and its run queued", read.Head, last.Status)
		}
	}
}

func TestAMessageTakenOutOfTheInboxStaysOut(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("busy", "")
	s.claims()

	later := s.say("later", "queue")
	s.remove("later")
	s.stop()

	before := s.read(s.chat)

	s.Owner().Call("chats.send", params{"chat": s.chat, "id": later, "text": "later", "delivery": "queue"}).AssertOK()

	if after := s.read(s.chat); len(after.Runs) != len(before.Runs) || len(after.Inbox) != 0 || after.Head != before.Head {
		t.Errorf("sending a message taken out of the inbox again left runs %+v, inbox %+v and head %s, want them as they were: runs %+v, no inbox, head %s", after.Runs, after.Inbox, after.Head, before.Runs, before.Head)
	}

	s.Owner().Call("chats.send", params{"chat": s.chat, "id": later, "text": "something else"}).AssertCode(api.CodeConflict)
}

func TestEveryWaitingMessageIsNamed(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("busy", "")
	s.claims()

	var sent []string

	for i := range 11 {
		sent = append(sent, s.say("waiting "+strconv.Itoa(i), "queue"))
	}

	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Next().Count("inbox", 10).Equals("waiting", 11).Equals("waiting_ids", sent)
}

func TestACreateSentAgainAnswersAsTheFirstDid(t *testing.T) {
	t.Parallel()

	s := start(t)
	created := params{"id": newID("chat"), "model": params{"provider": "p", "id": "m"}}

	s.Owner().Call("chats.create", created).AssertOK()
	s.Engine().Call("engine.publish", params{"providers": []params{{"id": "p", "name": "P", "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{}}}}).AssertOK()
	s.Owner().Call("chats.create", params{"id": newID("chat"), "model": params{"provider": "p", "id": "m"}}).AssertCode(api.CodeBadRequest)
	s.Owner().Call("chats.create", created).AssertOK()
}

func TestARetryNoticeReplacesTheLastAndKeepsTheDraftUntilTheNextAttempt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	shown := func(want ...string) func(*nytetest.JSON) bool {
		return func(j *nytetest.JSON) bool {
			live := j.Decode[change]("").Live
			if live == nil {
				return false
			}

			var got []string
			for _, item := range live.Items {
				got = append(got, item.Kind+": "+item.Text)
			}

			return slices.Equal(got, want)
		}
	}

	s.held.Progress("r1", "text", "partial")
	s.held.Progress("retry_1", "retry", "overloaded")
	s.held.Progress("retry_2", "retry", "rate limited")
	watching.Until(shown("text: partial", "retry: rate limited"))

	s.held.Progress("r1", "text", "again")
	watching.Until(shown("text: again"))
}
