package chats_test

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/store"
)

// unknown is what the server records for a tool call its run left open.
const unknown = "No result was saved for this call before its run ended. The tool may or may not have run."

type scene struct {
	*server

	chat string
	held *claim
}

func play(t *testing.T) *scene {
	t.Helper()

	s := &scene{server: start(t)}
	s.chat = s.create()

	return s
}

func (s *scene) say(text, delivery string) string { return s.send(s.chat, text, delivery).ID }

func (s *scene) claims() { s.held = s.claim() }

func (s *scene) finishes() { s.finish(s.held, "") }

func (s *scene) stop() {
	ask[written](s.server, owner, "runs.stop", params{"chat": s.chat, "run": s.live()})
}

// live is the chat's run that hasn't ended, or else its latest, which
// runs.stop needs named.
func (s *scene) live() string {
	runs := ask[change](s.server, owner, "chats.read", params{"chat": s.chat}).Runs
	for _, r := range runs {
		if r.EndedAt == "" && !r.Partial {
			return r.ID
		}
	}

	if len(runs) == 0 {
		return newID("run")
	}

	return runs[len(runs)-1].ID
}

func (s *scene) deliver() { ask[written](s.server, owner, "inbox.deliver", params{"chat": s.chat}) }

// drops lets go of the claim, as an engine that went away does, and waits
// for the claim to have ended.
func (s *scene) drops() {
	s.held.cancel()
	_, _ = s.held.end(s.t)
}

func (s *scene) remove(text string) {
	inbox := s.read(s.chat).Inbox
	at := slices.IndexFunc(inbox, func(waiting item) bool { return waiting.Text == text })

	ask[written](s.server, owner, "inbox.remove", params{"chat": s.chat, "item": inbox[at].ID})
}

// takes calls runs.take from the run's input and returns the text of the
// user messages it answers with.
func (s *scene) takes() []string {
	taken := ask[struct {
		Entries []entry `json:"entries"`
	}](s.server, engine, "runs.take", params{"run": s.held.Run.ID, "after": s.held.Run.Input})

	var steered []string

	for _, e := range taken.Entries {
		if e.Message.Role == "user" {
			steered = append(steered, e.Message.text())
		}
	}

	return steered
}

func (s *scene) entry(text string) string {
	return find(s.t, s.read(s.chat).Entries, text).ID
}

func (s *scene) edit(old, text string) string {
	edited := newID("entry")
	ask[written](s.server, owner, "chats.edit", params{"chat": s.chat, "id": edited, "entry": s.entry(old), "text": text})

	return edited
}

func (s *scene) move(to string) *api.Error {
	_, refused := raw(s.server, owner, "chats.move", params{"chat": s.chat, "entry": s.entry(to)})

	return refused
}

// tell makes an engine call for the held run.
func (s *scene) tell(method string, input params) *api.Error {
	input["run"] = s.held.Run.ID

	if method == "runs.append" {
		input["id"] = newID("entry")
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

// stopsWhileRunning makes the call and has the server run it, then asks for
// a stop and returns once the run reads stopping. The stop answers on stopped
// once the tool has been finished.
func (s *scene) stopsWhileRunning(call string) (*chats.ToolCall, <-chan *api.Error) {
	s.t.Helper()

	s.call(call)

	tool, refused := s.starts(s.held, call)
	if refused != nil {
		s.t.Fatalf("StartCall was refused: %s", refused.Message)
	}

	watching := s.watch(s.chat)
	defer watching.cancel()

	running := s.live()
	stopped := make(chan *api.Error, 1)

	go func() {
		_, refused := raw(s.server, owner, "runs.stop", params{"chat": s.chat, "run": running})
		stopped <- refused
	}()

	watching.until(s.t, func(seen change) bool { return len(seen.Runs) > 0 && seen.Runs[len(seen.Runs)-1].Status == "stopping" })

	return tool, stopped
}

// ends finishes a tool the way the broker does once its run was asked to end.
func (s *scene) ends(tool *chats.ToolCall, stopped <-chan *api.Error) {
	s.t.Helper()

	<-tool.Context.Done()

	if _, err := tool.Finish("partial", chats.OutcomeStopped); err != nil {
		s.t.Fatal(err)
	}

	if refused := <-stopped; refused != nil {
		s.t.Fatalf("runs.stop was refused: %s", refused.Message)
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

				return s.tell("runs.result", params{"call": "c1", "text": "no such file", "outcome": "error"})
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
			name: "a second result for a call changes nothing",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.result("c1", "contents")

				return s.tell("runs.result", params{"call": "c1", "text": "again"})
			},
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
			entries: []string{"assistant: call c1 read + call c2 read", "tool c1 read ok: first", "tool c2 read unknown: " + unknown},
			run:     "stopped",
		},
		{
			name: "runs.finish with an error gives every open call an unknown outcome",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.finish(s.held, "the model refused")

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read unknown: " + unknown},
			run:     "failed",
		},
		{
			name: "a dropped claim gives every open call an unknown outcome",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.drops()

				return nil
			},
			entries: []string{"assistant: call c1 read", "tool c1 read unknown: " + unknown},
			run:     "failed",
		},
		{
			name: "the engine can't record a result for a call the server is running",
			play: func(s *scene) *api.Error {
				s.call("c1")

				tool, _ := s.starts(s.held, "c1")
				defer tool.Release()

				return s.tell("runs.result", params{"call": "c1", "text": "mine"})
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "the server can't start a call it is already running",
			play: func(s *scene) *api.Error {
				s.call("c1")

				tool, _ := s.starts(s.held, "c1")
				defer tool.Release()

				_, again := s.starts(s.held, "c1")

				return again
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read"},
			run:     "running",
		},
		{
			name: "the server can't start a call that has its result",
			play: func(s *scene) *api.Error {
				s.call("c1")
				s.result("c1", "contents")

				_, refused := s.starts(s.held, "c1")

				return refused
			},
			refused: api.CodeConflict,
			entries: []string{"assistant: call c1 read", "tool c1 read ok: contents"},
			run:     "running",
		},
		{
			name: "a call the server ran takes its result from there",
			play: func(s *scene) *api.Error {
				s.call("c1")

				tool, _ := s.starts(s.held, "c1")
				if _, err := tool.Finish("ran", chats.OutcomeOK); err != nil {
					s.t.Fatal(err)
				}

				return s.tell("runs.result", params{"call": "c1", "text": "mine"})
			},
			entries: []string{"assistant: call c1 read", "tool c1 read ok: ran"},
			run:     "running",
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

			s := play(t)
			s.say("go", "steer")
			s.claims()

			refused := c.play(s)
			seen := s.read(s.chat)

			if (refused == nil) != (c.refused == "") || (refused != nil && refused.Code != c.refused) {
				t.Errorf("the last call answered %v, want %q", refused, c.refused)
			}

			if got := transcript(t, seen)[1:]; !slices.Equal(got, c.entries) {
				t.Errorf("the run wrote %q, want %q", got, c.entries)
			}

			if last := seen.Entries[len(seen.Entries)-1]; seen.Runs[0].Status != c.run || seen.Chat.Head != last.ID {
				t.Errorf("the run is %s with the head at %s; want %s with the head at the last entry, %s", seen.Runs[0].Status, seen.Chat.Head, c.run, last.ID)
			}
		})
	}
}

func TestResendingAnIDChangesNothing(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		caller  api.Caller
		method  string
		prepare func(*scene) params
		between func(*scene)
	}{
		{
			name:    "chats.create",
			caller:  owner,
			method:  "chats.create",
			prepare: func(s *scene) params { s.chat = newID("chat"); return params{"id": s.chat, "title": "one"} },
		},
		{
			name:    "chats.send to an idle chat",
			caller:  owner,
			method:  "chats.send",
			prepare: func(s *scene) params { return params{"chat": s.chat, "id": newID("entry"), "text": "hello"} },
		},
		{
			name:   "chats.send while the message waits in the inbox",
			caller: owner,
			method: "chats.send",
			prepare: func(s *scene) params {
				s.say("first", "steer")
				s.claims()

				return params{"chat": s.chat, "id": newID("entry"), "text": "later", "delivery": "queue"}
			},
		},
		{
			name:   "chats.send after the message landed",
			caller: owner,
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
			caller: owner,
			method: "chats.edit",
			prepare: func(s *scene) params {
				first := s.say("first", "steer")
				s.claims()
				s.finishes()

				return params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "reworded"}
			},
		},
		{
			name:   "runs.append",
			caller: engine,
			method: "runs.append",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()

				return params{"run": s.held.Run.ID, "id": newID("entry"), "parts": []params{called("c1", "read")}}
			},
		},
		{
			name:   "runs.append after the run ended",
			caller: engine,
			method: "runs.append",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()

				return params{"run": s.held.Run.ID, "id": newID("entry"), "parts": said("done")}
			},
			between: func(s *scene) { s.finishes() },
		},
		{
			name:   "runs.result",
			caller: engine,
			method: "runs.result",
			prepare: func(s *scene) params {
				s.say("go", "steer")
				s.claims()
				s.call("c1")

				return params{"run": s.held.Run.ID, "call": "c1", "text": "contents"}
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			input := c.prepare(s)

			once, refused := raw(s.server, c.caller, c.method, input)
			if refused != nil {
				t.Fatalf("%s was refused: %s", c.method, refused.Message)
			}

			if c.between != nil {
				c.between(s)
			}

			before := s.read(s.chat)

			again, refused := raw(s.server, c.caller, c.method, input)
			if refused != nil {
				t.Fatalf("%s resent was refused: %s", c.method, refused.Message)
			}

			// A message's ID with other text is another message, and answering
			// as if it had been taken would lose it.
			if _, isMessage := input["text"]; isMessage && input["id"] != nil {
				other := maps.Clone(input)
				other["text"] = "different"

				if _, reused := raw(s.server, c.caller, c.method, other); reused == nil || reused.Code != api.CodeConflict {
					t.Errorf("%s with a used ID and other text answered %v, want conflict", c.method, reused)
				}
			}

			if after := s.read(s.chat); !reflect.DeepEqual(after, before) {
				t.Errorf("resending %s changed the chat from\n%+v\nto\n%+v", c.method, before, after)
			}

			// An owner's write answers with a cursor, which moves on with
			// later writes; with none between, it is the same.
			if (c.between == nil || c.caller == engine) && string(again) != string(once) {
				t.Errorf("%s answered %s, then %s", c.method, once, again)
			}
		})
	}
}

func TestAnIDUsedForAnotherCallIsAConflict(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		call func(s *scene, used string) *api.Error
	}{
		{
			name: "chats.send naming another chat's message",
			call: func(s *scene, used string) *api.Error {
				_, refused := raw(s.server, owner, "chats.send", params{"chat": s.create(), "id": used, "text": "elsewhere"})

				return refused
			},
		},
		{
			name: "runs.append naming the owner's message",
			call: func(s *scene, used string) *api.Error {
				_, refused := raw(s.server, engine, "runs.append", params{"run": s.held.Run.ID, "id": used, "parts": said("mine")})

				return refused
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			used := s.say("first", "steer")
			s.claims()

			if refused := c.call(s, used); refused == nil || refused.Code != api.CodeConflict {
				t.Errorf("an ID already used for another call answered %v, want conflict", refused)
			}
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

	var history []string

	for _, e := range s.held.History {
		history = append(history, e.line())
	}

	if want := []string{"user: first", "user: also"}; !slices.Equal(history, want) || s.held.Run.Input != first {
		t.Errorf("the claim brought %q for input %s, want %q for %s", history, s.held.Run.Input, want, first)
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
				s.finishes()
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
				s.finishes()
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
				s.finishes()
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
				s.finish(s.held, "the model refused")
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
				s.drops()
			},
			turns: []string{"failed: first", "queued: later"},
			head:  "later",
		},
		{
			name: "runs.stop holds the waiting messages",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("also", "steer")
				s.stop()
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later", "also"},
			held:    true,
			head:    "first",
		},
		{
			name: "runs.stop with nothing waiting holds nothing",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.stop()
			},
			turns: []string{"stopped: first"},
			head:  "first",
		},
		{
			name: "stopping a queued run holds the messages behind it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.say("later", "queue")
				s.stop()
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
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
			name: "a queued message sent while held releases the oldest one first",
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
			name: "a move while held keeps the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.reply(s.held, "reply")
				s.say("later", "queue")
				s.stop()

				if refused := s.move("first"); refused != nil {
					s.t.Fatalf("chats.move was refused: %s", refused.Message)
				}
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
			head:    "first",
		},
		{
			name: "removing the last held message ends the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.stop()
				s.remove("later")
			},
			turns: []string{"stopped: first"},
			head:  "first",
		},
		{
			name: "removing one of several held messages keeps the hold",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("later", "queue")
				s.say("after that", "queue")
				s.stop()
				s.remove("later")
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"after that"},
			held:    true,
			head:    "first",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			c.play(s)

			seen := s.read(s.chat)
			listed := ask[listChange](s.server, owner, "chats.list", params{}).Chats[0]

			if got := turns(seen); !slices.Equal(got, c.turns) {
				t.Errorf("runs are %q, want %q", got, c.turns)
			}

			if got := texts(seen.Inbox); !slices.Equal(got, c.waiting) {
				t.Errorf("the inbox holds %q, want %q", got, c.waiting)
			}

			if seen.Chat.Held != c.held || listed.Waiting != len(c.waiting) {
				t.Errorf("held is %t with %d waiting on chats.list, want %t with %d", seen.Chat.Held, listed.Waiting, c.held, len(c.waiting))
			}

			if c.head != "" && seen.Chat.Head != find(t, seen.Entries, c.head).ID {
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

	seen := s.read(s.chat)

	if find(t, seen.Entries, "first").ID != first || find(t, seen.Entries, "also").ID != waiting {
		t.Errorf("the messages landed as %+v, want them under the IDs they were sent with", seen.Entries)
	}
}

func TestEditing(t *testing.T) {
	t.Parallel()

	t.Run("a later message's edit is its sibling, under the same parent", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.reply(s.held, "answer")
		s.finishes()
		second := s.say("second", "steer")
		s.claims()
		s.reply(s.held, "answer again")
		s.finishes()

		edited := s.edit("second", "second, reworded")
		seen := s.read(s.chat)
		landed := find(t, seen.Entries, "second, reworded")

		if landed.ID != edited || landed.Parent != answer.ID || find(t, seen.Entries, "second").ID != second {
			t.Errorf("the edit landed as %+v, want %s under %s beside the old message", landed, edited, answer.ID)
		}

		if got, want := transcript(t, seen), []string{"user: first", "assistant: answer", "user: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("the transcript is %q, want %q", got, want)
		}

		if got, want := turns(seen), []string{"completed: first", "completed: second", "queued: second, reworded"}; !slices.Equal(got, want) {
			t.Errorf("runs are %q, want %q", got, want)
		}
	})

	t.Run("the first message's edit is another root", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		s.reply(s.held, "reply")
		s.finishes()
		s.edit("first", "reworded")

		seen := s.read(s.chat)

		if reworded := find(t, seen.Entries, "reworded"); reworded.Parent != "" || reworded.Number != 3 || seen.Chat.Head != reworded.ID {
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

		if answer, refused := s.held.end(t); refused != nil || answer.Run == nil || answer.Run.ID != s.held.Run.ID {
			t.Errorf("the claim answered %+v, %v; want its run, asked to end", answer.Run, refused)
		}

		seen := s.read(s.chat)

		if got, want := turns(seen), []string{"stopped: first", "queued: reworded"}; !slices.Equal(got, want) || seen.Chat.Held || !slices.Equal(texts(seen.Inbox), []string{"later"}) {
			t.Errorf("after the edit the runs are %q, held %t with %q waiting; want %q, not held, with later waiting", got, seen.Chat.Held, texts(seen.Inbox), want)
		}

		s.claims()
		s.finishes()

		if got, want := turns(s.read(s.chat)), []string{"stopped: first", "completed: reworded", "queued: later"}; !slices.Equal(got, want) {
			t.Errorf("after the edit's run the runs are %q, want %q", got, want)
		}
	})

	t.Run("a resent edit doesn't stop the run it started", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		first := s.say("first", "steer")
		s.claims()
		s.finishes()

		edit := params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "reworded"}
		ask[written](s.server, owner, "chats.edit", edit)
		s.claims()
		ask[written](s.server, owner, "chats.edit", edit)

		if got, want := turns(s.read(s.chat)), []string{"completed: first", "running: reworded"}; !slices.Equal(got, want) {
			t.Errorf("after the edit was resent the runs are %q, want %q", got, want)
		}
	})

	t.Run("only your messages can be edited", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("first", "steer")
		s.claims()
		answer := s.reply(s.held, "answer")
		s.finishes()

		cases := []struct {
			entry string
			code  api.Code
		}{
			{answer.ID, api.CodeBadRequest},
			{newID("entry"), api.CodeNotFound},
		}

		for _, c := range cases {
			if refused := refusal(s.server, owner, "chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": c.entry, "text": "mine now"}); refused.Code != c.code {
				t.Errorf("editing %s answered %s, want %s", c.entry, refused.Code, c.code)
			}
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
		answer := s.reply(s.held, "answer")

		if refused := refusal(s.server, owner, "chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": answer.ID, "text": "mine now"}); refused.Code != api.CodeBadRequest {
			t.Errorf("editing the assistant's message answered %s, want bad_request", refused.Code)
		}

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
	s.result("c1", "first")
	s.result("c2", "second")
	s.reply(s.held, "done")
	s.finishes()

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
		if refused := s.move(c.to); (refused == nil) != (c.refused == "") || (refused != nil && refused.Code != c.refused) {
			t.Errorf("moving to %q answered %v, want %q", c.to, refused, c.refused)
		}
	}
}

func TestMovingNeedsAnIdleChatAndContinuesFromTheEntry(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.reply(s.held, "answer")

	if refused := s.move("first"); refused == nil || refused.Code != api.CodeConflict {
		t.Errorf("moving while the run is running answered %v, want conflict", refused)
	}

	s.finishes()

	if refused := s.move("first"); refused != nil {
		t.Fatalf("moving on an idle chat was refused: %s", refused.Message)
	}

	if got, want := transcript(t, s.read(s.chat)), []string{"user: first"}; !slices.Equal(got, want) {
		t.Errorf("after the move the transcript is %q, want %q", got, want)
	}

	s.say("again", "steer")

	if refused := s.move("answer"); refused == nil || refused.Code != api.CodeConflict {
		t.Errorf("moving while a run is queued answered %v, want conflict", refused)
	}

	if got, want := transcript(t, s.read(s.chat)), []string{"user: first", "user: again"}; !slices.Equal(got, want) {
		t.Errorf("the next message continued as %q, want %q", got, want)
	}
}

func TestClaimHoldsTheRun(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		end      func(*scene)
		status   string
		reason   string
		canceled bool
	}{
		{name: "runs.finish completes it", end: func(s *scene) { s.finishes() }, status: "completed"},
		{name: "runs.finish with an error fails it", end: func(s *scene) { s.finish(s.held, "the model refused") }, status: "failed", reason: "the model refused"},
		{name: "runs.stop reaches the engine through the claim", end: func(s *scene) { s.stop() }, status: "stopped"},
		{name: "canceling the claim fails the run as interrupted", end: func(s *scene) { s.held.cancel() }, status: "failed", reason: "interrupted: the engine let go of the run before finishing it", canceled: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			waiting := open[claimed, ended](s.server, engine, "runs.claim", params{"wait": true})
			sent := s.say("hello", "steer")
			s.held = &claim{stream: waiting, claimed: waiting.next(t)}

			if s.held.Run.Input != sent || s.held.Run.Status != "running" || s.held.Chat.ID != s.chat || len(s.held.History) != 1 {
				t.Fatalf("the waiting claim got %+v, want the run for %s running in its chat with one entry", s.held.claimed, sent)
			}

			c.end(s)

			answer, refused := s.held.end(t)

			if !c.canceled && (refused != nil || answer.Run == nil || answer.Run.ID != s.held.Run.ID) {
				t.Errorf("the claim answered %+v, %v; want its run", answer.Run, refused)
			}

			if c.canceled && (refused == nil || refused.Code != api.CodeCanceled) {
				t.Errorf("the claim answered %v, want canceled", refused)
			}

			saved := s.read(s.chat).Runs[0]

			if saved.Status != c.status || saved.Error != c.reason || saved.EndedAt == "" {
				t.Errorf("the run is %s (%q) ended at %q, want %s (%q) with an end time", saved.Status, saved.Error, saved.EndedAt, c.status, c.reason)
			}

			if late := s.tell("runs.append", params{"parts": said("late")}); late == nil || late.Code != api.CodeEnded {
				t.Errorf("a late runs.append answered %v, want ended", late)
			}
		})
	}
}

func TestOnlyTheClaimingConnectionWritesTheRun(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.call("c1")

	held := s.held.Run.ID

	cases := []struct {
		method string
		input  params
	}{
		{"runs.append", params{"run": held, "id": newID("entry"), "parts": said("mine now")}},
		{"runs.result", params{"run": held, "call": "c1", "text": "contents"}},
		{"runs.take", params{"run": held, "after": s.held.Run.Input}},
		{"runs.progress", params{"run": held, "item": "0", "kind": "text", "text": "mine now"}},
		{"runs.finish", params{"run": held}},
	}

	for _, c := range cases {
		if refused := refusal(s.server, another, c.method, c.input); refused.Code != api.CodeDenied {
			t.Errorf("%s from another connection answered %s: %s; want denied", c.method, refused.Code, refused.Message)
		}
	}

	s.result("c1", "contents")
	s.finishes()

	if got, want := turns(s.read(s.chat)), []string{"completed: go"}; !slices.Equal(got, want) {
		t.Errorf("after the refusals the runs are %q, want %q", got, want)
	}
}

func TestClaimWithoutWaitAnswersAtOnce(t *testing.T) {
	t.Parallel()

	s := start(t)

	if answer := ask[ended](s, engine, "runs.claim", params{}); answer.Run != nil {
		t.Errorf("runs.claim with nothing queued answered %+v, want no run", answer.Run)
	}
}

func TestStopOnlyStopsTheRunItNames(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	s.say("later", "queue")
	s.finishes()

	first := s.read(s.chat).Runs[0].ID

	for range 2 {
		ask[written](s.server, owner, "runs.stop", params{"chat": s.chat, "run": first})
	}

	if got, want := turns(s.read(s.chat)), []string{"completed: first", "queued: later"}; !slices.Equal(got, want) {
		t.Errorf("after late stops the runs are %q, want %q", got, want)
	}

	elsewhere := &scene{server: s.server, chat: s.create()}
	elsewhere.say("elsewhere", "steer")

	if refused := refusal(s.server, owner, "runs.stop", params{"chat": s.chat, "run": elsewhere.read(elsewhere.chat).Runs[0].ID}); refused.Code != api.CodeNotFound {
		t.Errorf("stopping another chat's run answered %s, want not_found", refused.Code)
	}

	ask[written](s.server, owner, "runs.stop", params{"chat": s.chat, "run": s.read(s.chat).Runs[1].ID})

	if got, want := turns(s.read(s.chat)), []string{"completed: first", "stopped: later"}; !slices.Equal(got, want) {
		t.Errorf("after stopping the live run the runs are %q, want %q", got, want)
	}

	if got := turns(elsewhere.read(elsewhere.chat)); !slices.Equal(got, []string{"queued: elsewhere"}) {
		t.Errorf("the other chat's runs are %q, want it still queued", got)
	}
}

func TestAQueuedRunStopsInOneStep(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")

	watching := s.watch(s.chat)
	watching.next(t)
	s.stop()

	for status := ""; status != "stopped"; {
		seen := watching.next(t)

		if len(seen.Runs) == 0 {
			continue
		}

		if status = seen.Runs[0].Status; status != "stopped" {
			t.Errorf("a queued run being stopped read %s", status)
		}
	}

	if answer := ask[ended](s.server, engine, "runs.claim", params{}); answer.Run != nil {
		t.Errorf("runs.claim after the stop took %+v", answer.Run)
	}
}

func TestARunningRunReadsStoppingUntilItsToolsHaveEnded(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	tool, stopped := s.stopsWhileRunning("c1")
	seen := s.read(s.chat)

	if seen.Runs[0].Status != "stopping" || !seen.Chat.Held {
		t.Errorf("while its tool runs the run is %s with held %t, want stopping and held from the moment the stop was asked", seen.Runs[0].Status, seen.Chat.Held)
	}

	select {
	case refused := <-stopped:
		t.Fatalf("runs.stop answered (%v) while the run was still stopping", refused)
	default:
	}

	if answer, refused := s.held.end(t); refused != nil || answer.Run == nil {
		t.Errorf("the claim answered %+v, %v; want its run once the stop was asked", answer.Run, refused)
	}

	cases := []struct {
		method string
		input  params
	}{
		{"runs.append", params{"parts": said("late")}},
		{"runs.result", params{"call": "c1", "text": "mine"}},
		{"runs.progress", params{"item": "0", "kind": "text", "text": "late"}},
		{"runs.take", params{"after": s.held.Run.Input}},
	}

	for _, c := range cases {
		if refused := s.tell(c.method, c.input); refused == nil || refused.Code != api.CodeEnded {
			t.Errorf("%s while stopping answered %v, want ended", c.method, refused)
		}
	}

	if finished := ask[struct {
		Run run `json:"run"`
	}](s.server, engine, "runs.finish", params{"run": s.held.Run.ID}).Run; finished.Status != "stopping" {
		t.Errorf("runs.finish while stopping answered the run as %s, want it as it is", finished.Status)
	}

	s.ends(tool, stopped)

	seen = s.read(s.chat)

	if seen.Runs[0].Status != "stopped" || seen.Chat.Held {
		t.Errorf("once its tool ended the run is %s with held %t, want stopped and nothing held", seen.Runs[0].Status, seen.Chat.Held)
	}

	if got, want := transcript(t, seen), []string{"user: go", "assistant: call c1 read", "tool c1 read stopped: partial"}; !slices.Equal(got, want) {
		t.Errorf("the transcript is %q, want %q", got, want)
	}
}

func TestAStopWinsOverAFailureAskedFirst(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.call("c1")

	tool, refused := s.starts(s.held, "c1")
	if refused != nil {
		t.Fatal(refused)
	}

	failed := make(chan *api.Error, 1)

	go func() {
		_, refused := raw(s.server, engine, "runs.finish", params{"run": s.held.Run.ID, "error": "the model refused"})
		failed <- refused
	}()

	// The claim answers once the run has been asked to end.
	_, _ = s.held.end(t)

	watching := s.watch(s.chat)
	running := s.live()
	stopped := make(chan *api.Error, 1)

	go func() {
		_, refused := raw(s.server, owner, "runs.stop", params{"chat": s.chat, "run": running})
		stopped <- refused
	}()

	watching.until(t, func(seen change) bool { return len(seen.Runs) > 0 && seen.Runs[0].Status == "stopping" })
	s.ends(tool, stopped)

	if refused := <-failed; refused != nil {
		t.Errorf("runs.finish was refused: %s", refused.Message)
	}

	if saved := s.read(s.chat).Runs[0]; saved.Status != "stopped" || saved.Error != "" {
		t.Errorf("the run is %s (%q), want stopped", saved.Status, saved.Error)
	}
}

func TestAChatThatDoesNotExistIsRefused(t *testing.T) {
	t.Parallel()

	s := start(t)
	missing := newID("chat")

	cases := []struct {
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
	}

	for _, c := range cases {
		if refused := refusal(s, owner, c.method, c.input); refused.Code != api.CodeNotFound {
			t.Errorf("%s for a chat that doesn't exist answered %s, want not_found", c.method, refused.Code)
		}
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

			ask[written](s, owner, "chats.create", input)
			s.send(made, c.send, "steer")
			s.send(made, "a second message", "queue")

			got := s.read(made).Chat

			if got.ID != made || got.Title != c.title || got.Folder != stringOr(c.create["folder"]) {
				t.Errorf("the chat reads %+v, want title %q and the folder it was made with", got, c.title)
			}
		})
	}

	t.Run("chats.update renames it", func(t *testing.T) {
		t.Parallel()

		s := start(t)
		made := s.create()
		s.send(made, "hello", "steer")
		ask[written](s, owner, "chats.update", params{"chat": made, "title": "Renamed"})

		if got := s.read(made).Chat.Title; got != "Renamed" {
			t.Errorf("after chats.update the title is %q", got)
		}
	})

	t.Run("a folder that isn't absolute is refused", func(t *testing.T) {
		t.Parallel()

		s := start(t)

		if refused := refusal(s, owner, "chats.create", params{"id": newID("chat"), "folder": "work/site"}); refused.Code != api.CodeBadRequest {
			t.Errorf("a relative folder answered %s, want bad_request", refused.Code)
		}
	})
}

func stringOr(value any) string {
	text, _ := value.(string)

	return text
}

func TestAnEngineOfAnotherVersionIsRefused(t *testing.T) {
	t.Parallel()

	s := start(t)

	if _, refusal := raw(s, another, "engine.hello", params{"version": "older"}); refusal == nil || refusal.Code != api.CodeDenied {
		t.Errorf("engine.hello from another version answered %v, want it denied", refusal)
	}

	ask[struct{}](s, another, "engine.hello", params{"version": "test"})
}

func TestAWatchFollowsTheChatTurnByTurn(t *testing.T) {
	t.Parallel()

	s := play(t)
	watching := s.watch(s.chat)
	empty := watching.next(t)

	first := s.send(s.chat, "first", "steer")
	landed := watching.next(t)

	s.claims()

	claimedRun := watching.next(t)
	queued := s.send(s.chat, "held back", "queue")
	waiting := watching.next(t)
	appended := s.reply(s.held, "reply")
	replied := watching.next(t)

	s.remove("held back")

	removed := watching.next(t)

	s.finishes()

	finished := watching.next(t)

	if !empty.Snapshot || len(empty.Turns) != 0 || len(empty.Runs) != 0 || empty.Inbox == nil || empty.Chat.ID != s.chat || empty.Head != "" {
		t.Errorf("a new chat's first event is %+v, want an empty snapshot of the chat with its inbox", empty)
	}

	if landed.Snapshot || len(landed.Turns) != 1 || landed.Turns[0].ID != first.ID || landed.Turns[0].Text != "first" || landed.Head != first.ID || landed.Chat.Title != "first" {
		t.Errorf("the event after chats.send is %+v, want a turn for the message at the head and the chat titled from it", landed)
	}

	if len(landed.Runs) != 1 || landed.Runs[0].Status != "queued" || landed.Turns[0].Run != landed.Runs[0].ID {
		t.Errorf("the event after chats.send is %+v, want the queued run it started on the turn", landed)
	}

	if len(claimedRun.Runs) != 1 || claimedRun.Runs[0].Status != "running" || len(claimedRun.Turns) != 0 {
		t.Errorf("the event after the claim is %+v, want only the running run", claimedRun)
	}

	if len(waiting.Turns) != 0 || len(waiting.Runs) != 0 || !slices.Equal(texts(waiting.Inbox), []string{"held back"}) || waiting.Waiting != 1 || !slices.Equal(waiting.WaitingIDs, []string{queued.ID}) {
		t.Errorf("the event after a message was queued is %+v, want only the inbox with it, named by its ID", waiting)
	}

	// The turn comes again with its answer, and without the message the
	// watcher already has.
	if len(replied.Turns) != 1 || replied.Turns[0].ID != first.ID || replied.Turns[0].Text != "" || replied.Turns[0].Answer == nil || replied.Turns[0].Answer.ID != appended.ID || replied.Turns[0].Answer.Text != "reply" || replied.Turns[0].Work.Steps != 1 || replied.Head != appended.ID {
		t.Errorf("the event after runs.append is %+v, want the turn with the reply as its answer and no text", replied)
	}

	// The chat and the inbox come whole in every event.
	if !slices.Equal(texts(replied.Inbox), []string{"held back"}) || replied.Chat.Title != "first" {
		t.Errorf("the event after runs.append has the inbox %q and the chat %+v, want both whole", texts(replied.Inbox), replied.Chat)
	}

	if len(removed.Inbox) != 0 || len(removed.Turns) != 0 || removed.Head != appended.ID {
		t.Errorf("the event after inbox.remove is %+v, want an empty inbox and the chat as it was", removed)
	}

	if len(finished.Runs) != 1 || finished.Runs[0].Status != "completed" || len(finished.Turns) != 0 {
		t.Errorf("the event after runs.finish is %+v, want only the completed run", finished)
	}

	// A watch always starts from a snapshot, which chats.read answers too.
	again := open[change, struct{}](s.server, owner, "turns.watch", params{"chat": s.chat})
	got := again.next(t)
	again.cancel()

	if !got.Snapshot || len(got.Turns) != 1 || got.Turns[0].Text != "first" || got.Turns[0].Answer == nil || got.Turns[0].Answer.Text != "reply" || len(got.Runs) != 1 || got.Runs[0].Status != "completed" {
		t.Errorf("a watch opened again first sent %+v, want a snapshot of the one turn whole, its answer and its completed run", got)
	}

	if read := ask[change](s.server, owner, "chats.read", params{"chat": s.chat}); !reflect.DeepEqual(read, got) {
		t.Errorf("chats.read answered %+v, want the first event of the watch: %+v", read, got)
	}

	if _, refused := again.end(t); refused == nil || refused.Code != api.CodeCanceled {
		t.Errorf("the canceled watch answered %v, want canceled", refused)
	}
}

func TestTheChatListFollowsEveryChat(t *testing.T) {
	t.Parallel()

	s := start(t)
	watching := open[listChange, struct{}](s, owner, "chats.watch", params{})

	if empty := watching.next(t); !empty.Snapshot || len(empty.Chats) != 0 {
		t.Errorf("the list's first event on a new server is %+v, want an empty snapshot", empty)
	}

	first, second := newID("chat"), newID("chat")

	type step struct {
		name  string
		write func()
		want  []string
	}

	describe := func(listed []row) []string {
		described := make([]string, len(listed))

		for i, chat := range listed {
			status := cmp.Or(chat.Status, "idle")
			described[i] = chat.ID + " " + chat.Title + ": " + status + ", " + strconv.Itoa(chat.Waiting) + " waiting"
		}

		return described
	}

	var claimed *claim

	steps := []step{
		{
			name:  "a chat is created",
			write: func() { ask[written](s, owner, "chats.create", params{"id": first}) },
			want:  []string{first + " : idle, 0 waiting"},
		},
		{
			name:  "it is renamed",
			write: func() { ask[written](s, owner, "chats.update", params{"chat": first, "title": "Plans"}) },
			want:  []string{first + " Plans: idle, 0 waiting"},
		},
		{
			name:  "another is created",
			write: func() { ask[written](s, owner, "chats.create", params{"id": second}) },
			want:  []string{second + " : idle, 0 waiting"},
		},
		{
			name:  "it gets a message",
			write: func() { s.send(first, "go", "steer") },
			want:  []string{first + " Plans: queued, 0 waiting"},
		},
		{
			name:  "its run is claimed",
			write: func() { claimed = s.claim() },
			want:  []string{first + " Plans: running, 0 waiting"},
		},
		{
			name:  "a message waits in its inbox",
			write: func() { s.send(first, "later", "queue") },
			want:  []string{first + " Plans: running, 1 waiting"},
		},
		{
			name:  "its run ends and the next starts",
			write: func() { s.finish(claimed, "") },
			want:  []string{first + " Plans: queued, 0 waiting"},
		},
	}

	for _, step := range steps {
		step.write()
		got := watching.next(t)

		if got.Snapshot || !slices.Equal(describe(got.Chats), step.want) {
			t.Errorf("after %s the list's event is %q (snapshot %t), want %q", step.name, describe(got.Chats), got.Snapshot, step.want)
		}
	}

	everything := []string{first + " Plans: queued, 0 waiting", second + " : idle, 0 waiting"}

	// Every watch starts from a snapshot, newest change first, and
	// chats.list answers the same page.
	again := open[listChange, struct{}](s, owner, "chats.watch", params{})
	got := again.next(t)
	again.cancel()

	if !got.Snapshot || !slices.Equal(describe(got.Chats), everything) || got.More {
		t.Errorf("a list watch opened again first sent %q (snapshot %t, more %t), want %q as a snapshot", describe(got.Chats), got.Snapshot, got.More, everything)
	}

	if listed := ask[listChange](s, owner, "chats.list", params{}); !slices.Equal(describe(listed.Chats), everything) || listed.More {
		t.Errorf("chats.list answered %q, want %q", describe(listed.Chats), everything)
	}
}

func TestTheChatListComesAPageAtATime(t *testing.T) {
	t.Parallel()

	s := start(t)

	made := map[string]bool{}

	for range 120 {
		chat := newID("chat")
		made[chat] = true
		ask[written](s, owner, "chats.create", params{"id": chat})
	}

	seen := map[string]bool{}

	var before params

	for pages := 0; ; pages++ {
		input := params{}
		if before != nil {
			input["before"] = before
		}

		page := ask[listChange](s, owner, "chats.list", input)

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

	listed := open[listChange, struct{}](s, owner, "chats.watch", params{}).next(t)
	if len(listed.Chats) != 50 || !listed.More {
		t.Errorf("the list's snapshot holds %d chats (more %t), want the newest 50 and more", len(listed.Chats), listed.More)
	}
}

func TestRestartEndsTheRunsTheServerLeft(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		leave   func(*scene)
		turns   []string
		reason  string
		waiting []string
		held    bool
	}{
		{
			name: "a running run fails as interrupted and the next message starts",
			leave: func(s *scene) {
				// A stopping server ends its claims first, saying why, and
				// closes its store last.
				s.held.abort(api.ErrStopping)

				if _, refused := s.held.end(s.t); refused == nil || refused.Code != api.CodeCanceled {
					s.t.Fatalf("the claim of a stopping server answered %v, want canceled", refused)
				}

				s.close()
			},
			turns:  []string{"failed: first", "queued: later"},
			reason: "interrupted: the server stopped while the run was running",
		},
		{
			name: "a stopping run is stopped and its inbox stays held",
			leave: func(s *scene) {
				tool, stopped := s.stopsWhileRunning("c1")
				s.close()
				tool.Release()

				// The stop can't save its end once the store has closed.
				if refused := <-stopped; refused == nil {
					s.t.Error("runs.stop answered as if it had saved the stop after the store closed")
				}
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"later"},
			held:    true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			database := filepath.Join(t.TempDir(), "nyte.db")
			before := &scene{server: serve(t, database, nil)}
			before.chat = before.create()
			before.say("first", "steer")
			before.claims()
			before.say("later", "queue")

			c.leave(before)

			seen := serve(t, database, nil).read(before.chat)

			if got := turns(seen); !slices.Equal(got, c.turns) || seen.Runs[0].Error != c.reason {
				t.Errorf("after a restart the runs are %q with %q, want %q with %q", got, seen.Runs[0].Error, c.turns, c.reason)
			}

			if got := texts(seen.Inbox); !slices.Equal(got, c.waiting) || seen.Chat.Held != c.held {
				t.Errorf("after a restart the inbox holds %q, held %t; want %q, held %t", got, seen.Chat.Held, c.waiting, c.held)
			}

			for _, e := range seen.Entries {
				if e.Message.Role == "tool" && e.Message.Outcome != "unknown" {
					t.Errorf("the call left open has the result %q, want unknown", e.line())
				}
			}
		})
	}
}

// listing names a folder's state by the files it holds and how many
// snapshots came before it. It keeps no file content.
type listing struct {
	taken atomic.Int64
}

func (l *listing) Snapshot(_ context.Context, folder string) string {
	files, err := os.ReadDir(folder)
	if err != nil {
		return ""
	}

	names := make([]string, len(files))

	for i, file := range files {
		names[i] = file.Name()
	}

	return fmt.Sprintf("%d: %s", l.taken.Add(1), strings.Join(names, " "))
}

func (*listing) Keep(context.Context, string, string, []byte) string { return "" }

func (*listing) Tree(context.Context, string, map[string]string) string { return "" }

func TestAChatRemembersItsFolderAtEachPointToReturnTo(t *testing.T) {
	t.Parallel()

	// ran finishes a tool the server ran, as the broker does.
	ran := func(s *scene, tool *chats.ToolCall) {
		if _, err := tool.Finish("ran", chats.OutcomeOK); err != nil {
			s.t.Fatal(err)
		}
	}

	// Each snapshot is its own, taken in order: before, after the engine's
	// tool, after the server's tool, after.
	taken := []string{"1: start", "2: engine.txt start", "3: engine.txt server.txt start", "4: engine.txt server.txt start"}
	none := []string{"", "", "", ""}

	cases := []struct {
		name     string
		snapshot bool
		end      func(s *scene, tool *chats.ToolCall, restart func() *server) *server
		status   string
		want     []string
	}{
		{
			name:     "a run that completes",
			snapshot: true,
			end: func(s *scene, tool *chats.ToolCall, _ func() *server) *server {
				ran(s, tool)
				s.finish(s.held, "")

				return s.server
			},
			status: "completed",
			want:   taken,
		},
		{
			name:     "a run that fails",
			snapshot: true,
			end: func(s *scene, tool *chats.ToolCall, _ func() *server) *server {
				ran(s, tool)
				s.finish(s.held, "the model gave up")

				return s.server
			},
			status: "failed",
			want:   taken,
		},
		{
			name:     "a run stopped while the server runs its tool is snapshotted once the tool has exited",
			snapshot: true,
			end: func(s *scene, tool *chats.ToolCall, _ func() *server) *server {
				running := s.live()
				stopped := make(chan *api.Error, 1)

				go func() {
					_, refused := raw(s.server, owner, "runs.stop", params{"chat": s.chat, "run": running})
					stopped <- refused
				}()

				s.ends(tool, stopped)

				return s.server
			},
			status: "stopped",
			want:   taken,
		},
		{
			name:     "a run a restart fails is snapshotted by the next server",
			snapshot: true,
			end: func(s *scene, tool *chats.ToolCall, restart func() *server) *server {
				ran(s, tool)
				s.held.abort(api.ErrStopping)
				_, _ = s.held.end(s.t)
				s.close()

				return restart()
			},
			status: "failed",
			want:   taken,
		},
		{
			name: "a server that takes no snapshots has none",
			end: func(s *scene, tool *chats.ToolCall, _ func() *server) *server {
				ran(s, tool)
				s.finish(s.held, "")

				return s.server
			},
			status: "completed",
			want:   none,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			folder := t.TempDir()
			touch := func(name string) {
				if err := os.WriteFile(filepath.Join(folder, name), nil, 0o600); err != nil {
					t.Fatal(err)
				}
			}

			var folders chats.Folders

			if c.snapshot {
				folders = &listing{}
			}

			database := filepath.Join(t.TempDir(), "nyte.db")
			restart := func() *server { return serve(t, database, folders) }

			s := &scene{server: restart(), chat: newID("chat")}
			ask[written](s.server, owner, "chats.create", params{"id": s.chat, "folder": folder})

			touch("start")
			s.say("go", "steer")
			s.claims()

			if claimed, saved := s.held.Run.Before, s.read(s.chat).Runs[0].Before; claimed != c.want[0] || saved != c.want[0] {
				t.Errorf("when the engine had the run, it read before %q and the chat %q; want %q", claimed, saved, c.want[0])
			}

			s.call("engine", "server")
			touch("engine.txt")
			s.result("engine", "ran")

			// A resend answers with the first result and takes no snapshot of
			// its own, so the next one is still the third.
			s.result("engine", "ran")

			tool, refused := s.starts(s.held, "server")
			if refused != nil {
				t.Fatalf("StartCall was refused: %s", refused.Message)
			}

			touch("server.txt")

			seen := c.end(s, tool, restart).read(s.chat)

			results := map[string]string{}

			for _, e := range seen.Entries {
				if e.Message.Role == "tool" {
					results[e.Message.Call] = e.Snapshot
				}
			}

			finished := seen.Runs[0]

			if got := []string{finished.Before, results["engine"], results["server"], finished.After}; finished.Status != c.status || !slices.Equal(got, c.want) {
				t.Errorf("the run is %s with before, tool results and after %q; want %s with %q", finished.Status, got, c.status, c.want)
			}
		})
	}
}

func TestAReplyShowsWhileItIsWrittenAndGivesWayToItsEntry(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	watching := s.watch(s.chat)

	if first := watching.next(t); first.Live != nil {
		t.Fatalf("a run that has written nothing shows %+v as live", first.Live)
	}

	if refused := refusal(s.server, another, "runs.progress", params{"run": s.held.Run.ID, "item": "0", "kind": "text", "text": "not mine"}); refused.Code != api.CodeDenied {
		t.Errorf("runs.progress from a connection that doesn't hold the run answered %s, want denied", refused.Code)
	}

	s.progress(s.held, "0", "text", "Hel")

	started := watching.next(t)

	if started.Live == nil || started.Live.Run != s.held.Run.ID || len(started.Live.Items) != 1 || started.Live.Items[0].Offset != 0 || started.Live.Items[0].Text != "Hel" || len(started.Entries) != 0 {
		t.Fatalf("the event after the first text is %+v, want it whole as live and no entry", started)
	}

	s.progress(s.held, "0", "text", "lo")

	if grown := watching.next(t); grown.Live == nil || grown.Live.Items[0].Offset != 3 || grown.Live.Items[0].Text != "lo" {
		t.Errorf("the event after more text is %+v, want only the text after offset 3", grown)
	}

	// A watcher that joins late is sent the whole draft.
	if late := s.read(s.chat); late.Live == nil || late.Live.Items[0].Offset != 0 || late.Live.Items[0].Text != "Hello" {
		t.Errorf("a new watcher's first event has %+v as live, want the whole draft", late.Live)
	}

	s.reply(s.held, "Hello")

	if landed := watching.next(t); landed.Live != nil || len(landed.Turns) != 1 || landed.Turns[0].Answer == nil || landed.Turns[0].Answer.Text != "Hello" {
		t.Errorf("the event that brings the entry is %+v, want the turn answered with it and nothing live", landed)
	}
}

func TestAToolsOutputShowsUntilItsResultLands(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		show   func(*scene, *chats.ToolCall)
		result func(*scene, *chats.ToolCall)
		server bool
	}{
		{
			name:   "a tool the engine runs",
			show:   func(s *scene, _ *chats.ToolCall) { s.progress(s.held, "c1", "tool", "partial") },
			result: func(s *scene, _ *chats.ToolCall) { s.result("c1", "partial output") },
		},
		{
			name: "a tool the server runs",
			show: func(_ *scene, tool *chats.ToolCall) { tool.Progress("partial") },
			result: func(s *scene, tool *chats.ToolCall) {
				if _, err := tool.Finish("partial output", chats.OutcomeOK); err != nil {
					s.t.Fatal(err)
				}
			},
			server: true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()
			s.call("c1")

			var tool *chats.ToolCall

			if c.server {
				tool, _ = s.starts(s.held, "c1")
				defer tool.Release()
			}

			turn := ask[change](s.server, owner, "chats.read", params{"chat": s.chat}).Turns[0].ID
			watching := s.watch(s.chat)
			working := open[workChange, struct{}](s.server, owner, "work.watch", params{"chat": s.chat, "turn": turn})
			showing := func(seen *live, item string) bool {
				return seen != nil && slices.ContainsFunc(seen.Items, func(shown liveItem) bool { return shown.ID == item })
			}

			c.show(s, tool)

			// The chat's watch says a tool is running; the turn's work shows
			// what it has written.
			shown := watching.until(t, func(seen change) bool { return showing(seen.Live, "c1") })

			if got := shown.Live.Items[0]; got.Kind != "tool" || got.Text != "" {
				t.Errorf("the chat's watch shows the tool as %+v, want a tool item without its output", got)
			}

			worked := working.until(t, func(seen workChange) bool { return showing(seen.Live, "c1") })

			if got := worked.Live.Items[0]; got.Kind != "tool" || got.Text != "partial" {
				t.Errorf("the turn's work shows the tool as %+v, want its output as a tool item", got)
			}

			c.result(s, tool)

			if after := s.read(s.chat); showing(after.Live, "c1") {
				t.Errorf("once its result landed the tool still shows as %+v", after.Live)
			}

			landed := working.until(t, func(seen workChange) bool {
				return slices.ContainsFunc(seen.Steps, func(done step) bool { return done.Key == "call:c1" && done.Outcome == "ok" })
			})

			if at := slices.IndexFunc(landed.Steps, func(done step) bool { return done.Key == "call:c1" }); landed.Steps[at].Text != "partial output" || showing(landed.Live, "c1") {
				t.Errorf("the turn's work brings the result as %+v with %+v live, want its output and the tool gone from live", landed.Steps[at], landed.Live)
			}

			s.progress(s.held, "r", "text", "Done")

			if after := watching.until(t, func(seen change) bool { return showing(seen.Live, "r") }); showing(after.Live, "c1") {
				t.Errorf("once its result landed a watcher still sees the tool as %+v", after.Live)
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
			end:   func(s *scene) { s.finish(s.held, "the model refused") },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "a dropped claim keeps it",
			end:   func(s *scene) { s.drops() },
			saved: []string{"user: go", "assistant: Half a sentence"},
		},
		{
			name:  "a run that completed saved what it chose",
			end:   func(s *scene) { s.finishes() },
			saved: []string{"user: go"},
		},
		{
			name:  "text the engine already saved isn't saved again",
			then:  func(s *scene) { s.reply(s.held, "Half a sentence") },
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

			s.progress(s.held, "0", "text", "Half a ")
			s.progress(s.held, "0", "text", "sentence")
			s.progress(s.held, "1", "thinking", "unsigned thoughts")

			if c.then != nil {
				c.then(s)
			}

			c.end(s)

			after := s.read(s.chat)

			if got := transcript(t, after); !slices.Equal(got, c.saved) || after.Live != nil {
				t.Errorf("the chat ends with %q and shows %+v as live, want %q and nothing live", got, after.Live, c.saved)
			}
		})
	}
}

// asks puts a question for the held run and returns its ID and the open
// runs.ask, once the question shows in the chat's watch.
func (s *scene) asks(input params) (string, *stream[struct{}, answer]) {
	s.t.Helper()

	asked := newID("question")
	input["run"], input["id"] = s.held.Run.ID, asked

	watching := s.watch(s.chat)
	defer watching.cancel()

	pending := open[struct{}, answer](s.server, engine, "runs.ask", input)

	watching.until(s.t, func(seen change) bool { return len(seen.Questions) > 0 })

	return asked, pending
}

func (s *scene) answers(asked string, given params) *api.Error {
	input := params{"chat": s.chat, "question": asked}
	maps.Copy(input, given)

	_, refused := raw(s.server, owner, "questions.answer", input)

	return refused
}

func (s *scene) asking() int {
	return ask[listChange](s.server, owner, "chats.list", params{}).Chats[0].Asking
}

func TestAQuestionWaitsForTheOwnersAnswer(t *testing.T) {
	t.Parallel()

	yesOrNo := []params{{"id": "yes", "label": "Yes"}, {"id": "no", "label": "No"}}

	cases := []struct {
		name    string
		options []params
		call    string
		answer  params
		want    answer
	}{
		{name: "an option", options: yesOrNo, answer: params{"option": "no"}, want: answer{Option: "no"}},
		{name: "text, when it offers no options", answer: params{"text": "blue"}, want: answer{Text: "blue"}},
		{name: "about a tool call", options: yesOrNo, call: "c1", answer: params{"option": "yes"}, want: answer{Option: "yes"}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()

			input := params{"text": "Ship it?"}

			if c.options != nil {
				input["options"] = c.options
			}

			if c.call != "" {
				s.call(c.call)
				input["call"] = c.call
			}

			asked, pending := s.asks(input)
			shown := s.read(s.chat).Questions

			if len(shown) != 1 || shown[0].ID != asked || shown[0].Run != s.held.Run.ID || shown[0].Text != "Ship it?" || shown[0].Call != c.call || len(shown[0].Options) != len(c.options) {
				t.Errorf("the chat shows %+v, want the question %s of run %s about %q", shown, asked, s.held.Run.ID, c.call)
			}

			if counted := s.asking(); counted != 1 {
				t.Errorf("chats.list counts %d questions, want 1", counted)
			}

			if refused := s.answers(asked, c.answer); refused != nil {
				t.Fatalf("questions.answer was refused: %s", refused.Message)
			}

			if got, refused := pending.end(t); refused != nil || got != c.want {
				t.Errorf("runs.ask answered %+v, %v; want %+v", got, refused, c.want)
			}

			if again := s.answers(asked, c.answer); again == nil || again.Code != api.CodeConflict {
				t.Errorf("a second answer answered %v, want conflict", again)
			}

			if shown, counted := s.read(s.chat).Questions, s.asking(); len(shown) != 0 || counted != 0 {
				t.Errorf("after the answer the chat shows %+v and the list counts %d, want no question", shown, counted)
			}
		})
	}
}

func TestAnAnswerThatDoesNotFitLeavesTheQuestionOpen(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		options []params
		wrong   params
		right   params
	}{
		{name: "an option it doesn't offer", options: []params{{"id": "yes", "label": "Yes"}}, wrong: params{"option": "maybe"}, right: params{"option": "yes"}},
		{name: "text for a question with options", options: []params{{"id": "yes", "label": "Yes"}}, wrong: params{"text": "yes"}, right: params{"option": "yes"}},
		{name: "no answer at all", options: []params{{"id": "yes", "label": "Yes"}}, wrong: params{}, right: params{"option": "yes"}},
		{name: "an option for a question that takes text", wrong: params{"option": "yes"}, right: params{"text": "yes"}},
		{name: "empty text", wrong: params{}, right: params{"text": "yes"}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()

			input := params{"text": "Ship it?"}

			if c.options != nil {
				input["options"] = c.options
			}

			asked, pending := s.asks(input)

			if refused := s.answers(asked, c.wrong); refused == nil || refused.Code != api.CodeBadRequest {
				t.Errorf("answering with %v answered %v, want bad_request", c.wrong, refused)
			}

			if shown := s.read(s.chat).Questions; len(shown) != 1 {
				t.Errorf("after the refused answer the chat shows %+v, want the question still open", shown)
			}

			if refused := s.answers(asked, c.right); refused != nil {
				t.Errorf("the right answer was refused after a wrong one: %s", refused.Message)
			}

			if _, refused := pending.end(t); refused != nil {
				t.Errorf("runs.ask answered %v", refused)
			}
		})
	}
}

func TestEndingARunEndsWhatItAsked(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		end  func(*scene)
	}{
		{name: "runs.stop", end: func(s *scene) { s.stop() }},
		{name: "runs.finish with an error", end: func(s *scene) { s.finish(s.held, "the model refused") }},
		{name: "a dropped claim", end: func(s *scene) { s.drops() }},
		{name: "an edit", end: func(s *scene) { s.edit("go", "reworded") }},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()

			asked, pending := s.asks(params{"text": "Ship it?"})
			c.end(s)

			if _, refused := pending.end(t); refused == nil || refused.Code != api.CodeEnded {
				t.Errorf("runs.ask answered %v, want ended", refused)
			}

			if shown := s.read(s.chat).Questions; len(shown) != 0 {
				t.Errorf("after the run ended the chat shows %+v", shown)
			}

			if refused := s.answers(asked, params{"text": "late"}); refused == nil || refused.Code != api.CodeConflict {
				t.Errorf("answering after the run ended answered %v, want conflict", refused)
			}
		})
	}
}

func TestACanceledAskWithdrawsItsQuestion(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	asked, pending := s.asks(params{"text": "Ship it?"})
	pending.cancel()

	withdrawn, refused := pending.end(t)

	if shown, counted := s.read(s.chat).Questions, s.asking(); len(shown) != 0 || counted != 0 {
		t.Errorf("after the ask was canceled the chat shows %+v and the list counts %d", shown, counted)
	}

	if late := s.answers(asked, params{"text": "late"}); late == nil || late.Code != api.CodeConflict {
		t.Errorf("answering a withdrawn question answered %v, want conflict", late)
	}

	if got := turns(s.read(s.chat)); !slices.Equal(got, []string{"running: go"}) {
		t.Errorf("withdrawing the question changed the runs to %q", got)
	}

	// The control protocol says a canceled request answers with canceled.
	if refused == nil || refused.Code != api.CodeCanceled {
		t.Errorf("a canceled runs.ask answered %+v, %v, want the error canceled", withdrawn, refused)
	}
}

func TestOnlyTheClaimingConnectionAsks(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	cases := []struct {
		caller api.Caller
		code   api.Code
		before func()
	}{
		{caller: another, code: api.CodeDenied},
		{caller: engine, code: api.CodeEnded, before: s.finishes},
	}

	for _, c := range cases {
		if c.before != nil {
			c.before()
		}

		if refused := refusal(s.server, c.caller, "runs.ask", params{"run": s.held.Run.ID, "id": newID("question"), "text": "Mine?"}); refused.Code != c.code {
			t.Errorf("runs.ask answered %s, want %s", refused.Code, c.code)
		}

		if shown := s.read(s.chat).Questions; len(shown) != 0 {
			t.Errorf("a refused ask left %+v", shown)
		}
	}
}

func TestAStopEndsTheRunWhenItsCallerHangsUpWhileItsChildrenStop(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.call("c1", "c2")

	var children []string

	for _, call := range []string{"c1", "c2"} {
		tool, refused := s.starts(s.held, call)
		if refused != nil {
			t.Fatal(refused)
		}

		delegated, err := s.chats.Delegate(t.Context(), tool, chats.Delegation{Task: "task " + call, Background: true})
		if err != nil {
			t.Fatal(err)
		}

		if _, err := tool.Finish("started", chats.OutcomeOK); err != nil {
			t.Fatal(err)
		}

		children = append(children, delegated.Chat.String())
	}

	// The first child is running a tool, so stopping it lasts until the tool
	// has ended.
	first := &scene{server: s.server, chat: children[0]}
	first.claims()

	if first.held.Chat.ID != children[0] {
		t.Fatalf("the claim took %s, want the first child %s", first.held.Chat.ID, children[0])
	}

	first.call("x")

	tool, refused := first.starts(first.held, "x")
	if refused != nil {
		t.Fatal(refused)
	}

	watching := first.watch(first.chat)
	hangingUp, hangUp := context.WithCancel(context.Background())
	running := s.live()
	stopped := make(chan *api.Error, 1)

	go func() {
		_, refused := s.api.Call(hangingUp, owner, "runs.stop", []byte(`{"chat":"`+s.chat+`","run":"`+running+`"}`), func(jsontext.Value) error { return nil })
		stopped <- refused
	}()

	watching.until(t, func(seen change) bool { return len(seen.Runs) > 0 && seen.Runs[0].Status == "stopping" })
	hangUp()
	<-tool.Context.Done()

	if _, err := tool.Finish("partial", chats.OutcomeStopped); err != nil {
		t.Fatal(err)
	}

	if refused := <-stopped; refused != nil && refused.Code != api.CodeCanceled {
		t.Errorf("the stop whose caller hung up answered %v", refused)
	}

	parent, second := s.read(s.chat).Runs[0], s.read(children[1]).Runs[0]

	if parent.Status != "stopped" || second.Status != "stopped" {
		t.Errorf("after the caller hung up mid-stop the parent is %s and the second child %s, want both stopped", parent.Status, second.Status)
	}
}

func TestACompactionIsAnEntryTheNextRunIsHandedInOrder(t *testing.T) {
	t.Parallel()

	s := start(t)
	chat := s.create()

	s.send(chat, "first", "steer")

	held := s.claim()
	s.reply(held, "an answer")

	compact := func(input params) (entry, *api.Error) {
		input["run"] = held.Run.ID

		if _, refused := raw(s, engine, "runs.compact", input); refused != nil {
			return entry{}, refused
		}

		return ask[struct {
			Entry entry `json:"entry"`
		}](s, engine, "runs.compact", input).Entry, nil
	}

	summary := newID("entry")

	saved, refused := compact(params{"id": summary, "text": "what came before"})
	if refused != nil || saved.line() != "compaction: what came before" {
		t.Fatalf("runs.compact answered %q, %v, want the summary as a compaction entry", saved.line(), refused)
	}

	if again, _ := compact(params{"id": summary, "text": "what came before"}); again.ID != saved.ID {
		t.Errorf("compacting again under the same ID answered entry %s, want the first, %s", again.ID, saved.ID)
	}

	ask[struct{}](s, engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": []params{called("c1", "edit")}})

	if _, open := compact(params{"id": newID("entry"), "text": "too soon"}); open == nil || open.Code != api.CodeConflict {
		t.Errorf("compacting with a tool call open answered %v, want a conflict", open)
	}

	ask[struct{}](s, engine, "runs.result", params{"run": held.Run.ID, "call": "c1", "text": "edited"})
	s.finish(held, "")
	s.send(chat, "second", "steer")

	var lines []string

	for _, handed := range s.claim().History {
		lines = append(lines, handed.line())
	}

	want := []string{"user: first", "assistant: an answer", "compaction: what came before", "assistant: call c1 edit", "tool c1 edit ok: edited", "user: second"}

	if !slices.Equal(lines, want) {
		t.Errorf("the next run was handed\n%s\nwant\n%s", strings.Join(lines, "\n"), strings.Join(want, "\n"))
	}
}

// holder applies turns.watch's events the way its description says a
// client must.
type holder struct {
	turns []turn
	runs  map[string]run
}

func (h *holder) apply(event change) {
	if event.Snapshot {
		h.turns, h.runs = nil, map[string]run{}
	}

	for _, r := range event.Runs {
		h.runs[r.ID] = r
	}

	for _, sent := range event.Turns {
		at := slices.IndexFunc(h.turns, func(held turn) bool { return held.ID == sent.ID })
		if at < 0 {
			h.turns = append(h.turns, sent)

			continue
		}

		if sent.Text == "" && sent.From == "" && sent.Clipped == 0 {
			sent.Text, sent.From, sent.Clipped = h.turns[at].Text, h.turns[at].From, h.turns[at].Clipped
		}

		h.turns[at] = sent
	}
}

// matches applies the watch's events until the watcher holds what a fresh
// chats.read shows.
func (h *holder) matches(t *testing.T, s *scene, watching *stream[change, struct{}]) {
	t.Helper()

	fresh := ask[change](s.server, owner, "chats.read", params{"chat": s.chat})
	read, _ := json.Marshal(fresh.Turns)

	for !h.holds(fresh, read) {
		h.apply(watching.next(t))
	}
}

// holds says whether the watcher holds the turns, as read, and the runs of
// a fresh chats.read.
func (h *holder) holds(fresh change, read []byte) bool {
	held, _ := json.Marshal(h.turns)
	if string(held) != string(read) {
		return false
	}

	for _, r := range fresh.Runs {
		if h.runs[r.ID] != r {
			return false
		}
	}

	return true
}

func TestAWatcherHoldsWhatAFreshReadShows(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("A", "steer")

	watching := s.watch(s.chat)
	held := &holder{}

	held.matches(t, s, watching)

	s.claims()
	s.call("c1")
	held.matches(t, s, watching)

	if refused := s.tell("runs.result", params{"call": "c1", "text": "boom", "outcome": "error"}); refused != nil {
		t.Fatal(refused.Message)
	}

	s.reply(s.held, "done A")
	s.finishes()
	held.matches(t, s, watching)

	s.say("B", "steer")
	s.claims()
	s.call("c2")
	s.say("S", "steer")
	s.result("c2", "contents")
	s.takes()
	held.matches(t, s, watching)

	s.reply(s.held, "after S")
	s.finishes()
	held.matches(t, s, watching)

	s.edit("B", "B again")
	held.matches(t, s, watching)

	s.claims()
	s.reply(s.held, "done B again")
	s.finishes()
	held.matches(t, s, watching)

	if refused := s.move("done A"); refused != nil {
		t.Fatalf("chats.move was refused: %s", refused.Message)
	}

	held.matches(t, s, watching)

	s.say("C", "steer")
	s.claims()

	if refused := s.tell("runs.compact", params{"id": newID("entry"), "text": "what came before"}); refused != nil {
		t.Fatalf("runs.compact was refused: %s", refused.Message)
	}

	s.call("c3")
	s.stop()
	held.matches(t, s, watching)
}

func TestATurnFoldsItsWork(t *testing.T) {
	t.Parallel()

	s := play(t)
	message := s.say("look", "steer")
	s.claims()

	thought := []params{
		{"type": "thinking", "text": "hmm", "signature": "opaque"},
		{"type": "text", "text": "let me read it"},
		called("c1", "read"),
		called("c2", "shell"),
	}

	if refused := s.tell("runs.append", params{"parts": thought}); refused != nil {
		t.Fatal(refused.Message)
	}

	s.result("c1", strings.Repeat("the file\n", 1000))
	if refused := s.tell("runs.result", params{"call": "c2", "text": "no", "outcome": "error"}); refused != nil {
		t.Fatal(refused.Message)
	}

	answered := s.reply(s.held, "It says the file.")
	s.finishes()

	read := ask[change](s.server, owner, "chats.read", params{"chat": s.chat})

	if len(read.Turns) != 1 {
		t.Fatalf("chats.read sent %d turns, want 1", len(read.Turns))
	}

	got := read.Turns[0]

	if got.ID != message || got.Text != "look" || got.Work.Steps != 2 || got.Work.Calls != 2 || got.Work.Failed != 1 || got.Work.Last != "" || got.Answer == nil || got.Answer.ID != answered.ID || got.Answer.Text != "It says the file." {
		t.Errorf("the turn is %+v (answer %+v), want the message, 2 steps, 2 calls with 1 failed and the reply as its answer", got, got.Answer)
	}

	// None of the work travels with the chat: no thinking, no signature,
	// no output.
	encoded, _ := json.Marshal(read)

	for _, hidden := range []string{"hmm", "opaque", "the file\n", "let me read it"} {
		if strings.Contains(string(encoded), hidden) {
			t.Errorf("chats.read carries %q, which is the turn's work", hidden)
		}
	}

	work := ask[workChange](s.server, owner, "work.list", params{"chat": s.chat, "turn": message})

	kinds := make([]string, len(work.Steps))
	for i, done := range work.Steps {
		kinds[i] = done.Kind + " " + done.Key[max(0, strings.Index(done.Key, "call:")):]
	}

	if want := []string{"thinking " + work.Steps[0].Key, "text " + work.Steps[1].Key, "tool call:c1", "tool call:c2", "text " + work.Steps[4].Key}; !slices.Equal(kinds, want) {
		t.Errorf("work.list sent steps %q, want %q", kinds, want)
	}

	if output := work.Steps[2]; output.Outcome != "ok" || output.Clipped != len(strings.Repeat("the file\n", 1000)) || len(output.Text) > 2<<10 || output.Result == "" {
		t.Errorf("the read's step is %+v, want its output clipped to 2 KB with its whole length and its result", output)
	}

	whole := ask[struct {
		Entry entry `json:"entry"`
	}](s.server, owner, "entries.read", params{"chat": s.chat, "entry": work.Steps[2].Result}).Entry

	if whole.Message.text() != strings.Repeat("the file\n", 1000) {
		t.Errorf("entries.read read the result as %d bytes, want it whole", len(whole.Message.text()))
	}

	thinking := ask[struct {
		Entry struct {
			Message struct {
				Parts []map[string]any `json:"parts"`
			} `json:"message"`
		} `json:"entry"`
	}](s.server, owner, "entries.read", params{"chat": s.chat, "entry": work.Steps[0].Entry}).Entry

	if _, signed := thinking.Message.Parts[0]["signature"]; signed {
		t.Errorf("entries.read sent the thinking with its signature: %+v", thinking.Message.Parts[0])
	}
}

func TestOlderTurnsComeAPageAtATime(t *testing.T) {
	t.Parallel()

	s := play(t)

	var sent []string

	// Each answer is 9 KB, so the 64 KB a page holds takes a few at a time.
	for i := range 30 {
		sent = append(sent, s.say(fmt.Sprint("question ", i), "steer"))
		s.claims()
		s.reply(s.held, strings.Repeat("x", 9<<10))
		s.finishes()
	}

	read := ask[change](s.server, owner, "chats.read", params{"chat": s.chat})

	if encoded, _ := json.Marshal(read); len(encoded) > 72<<10 {
		t.Errorf("chats.read is %d bytes, want a page of turns within 64 KB and little else", len(encoded))
	}

	var got []string

	for _, held := range read.Turns {
		got = append(got, held.ID)
	}

	for earlier := read.Earlier; earlier != ""; {
		older := ask[struct {
			Turns   []turn `json:"turns"`
			Earlier string `json:"earlier"`
		}](s.server, owner, "turns.list", params{"chat": s.chat, "before": earlier})

		ids := make([]string, len(older.Turns))
		for i, held := range older.Turns {
			ids[i] = held.ID
		}

		got = append(ids, got...)
		earlier = older.Earlier
	}

	if !slices.Equal(got, sent) {
		t.Errorf("the pages held %d turns, want every one of the %d once, in order", len(got), len(sent))
	}

	s.edit("question 3", "question 3 again")

	if refused := refusal(s.server, owner, "turns.list", params{"chat": s.chat, "before": sent[20]}); refused.Code != api.CodeConflict {
		t.Errorf("turns.list before a turn the edit left behind answered %s, want a conflict", refused.Code)
	}
}

func TestTheTreeOffersOnlyWhatAMoveTakes(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("A", "steer")
	s.claims()

	if refused := s.tell("runs.append", params{"parts": []params{{"type": "text", "text": "let me look"}, called("c1", "read")}}); refused != nil {
		t.Fatal(refused.Message)
	}

	s.result("c1", "found")
	s.reply(s.held, "done")
	s.finishes()
	s.edit("A", "A again")

	tree := ask[struct {
		Nodes []struct {
			ID     string `json:"id"`
			Parent string `json:"parent"`
			Role   string `json:"role"`
			Label  string `json:"label"`
			OnPath bool   `json:"on_path"`
		} `json:"nodes"`
	}](s.server, owner, "entries.list", params{"chat": s.chat})

	var labels []string

	for _, node := range tree.Nodes {
		labels = append(labels, fmt.Sprint(node.Role, " ", node.Label, " ", node.OnPath))
	}

	if want := []string{"user A false", "assistant done false", "user A again true"}; !slices.Equal(labels, want) {
		t.Errorf("entries.list listed %q, want %q", labels, want)
	}

	s.claims()
	s.finishes()

	for _, node := range tree.Nodes {
		if _, refused := raw(s.server, owner, "chats.move", params{"chat": s.chat, "entry": node.ID}); refused != nil {
			t.Errorf("chats.move to the tree's %s %q was refused: %s", node.Role, node.Label, refused.Message)
		}
	}
}

func TestAReplyBegunAgainComesFresh(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	s.progress(s.held, "reply", "text", "first draft")

	watching := s.watch(s.chat)

	if first := watching.next(t); first.Live == nil || !first.Live.Items[0].Fresh || first.Live.Items[0].Text != "first draft" {
		t.Fatalf("the first event shows %+v as live, want the draft fresh", first.Live)
	}

	// The draft is saved and a longer one begins under the same item: the
	// watcher gets its end, and must not add it to the draft it holds.
	s.reply(s.held, "first draft")
	watching.next(t)

	longer := strings.Repeat("B", 20<<10)
	s.progress(s.held, "reply", "text", longer)

	again := watching.until(t, func(seen change) bool { return seen.Live != nil })

	if got := again.Live.Items[0]; !got.Fresh || got.Offset != len(longer)-16<<10 || got.Text != longer[got.Offset:] {
		t.Errorf("the new draft comes as offset %d, %d bytes, fresh %t; want its last 16 KB, fresh", got.Offset, len(got.Text), got.Fresh)
	}

	s.progress(s.held, "reply", "text", "C")

	if grown := watching.next(t); grown.Live == nil || grown.Live.Items[0].Fresh || grown.Live.Items[0].Text != "C" {
		t.Errorf("the draft's growth comes as %+v, want only what was added, not fresh", grown.Live)
	}
}

// TestTheSameEditSentTwiceAtOnceLandsOnce sends one edit twice at the same
// time, as a client resending on a new connection while the first copy is
// still being written. Both are answered, the edit lands once, and its run
// is left queued: the second copy doesn't stop the run the first started.
func TestTheSameEditSentTwiceAtOnceLandsOnce(t *testing.T) {
	t.Parallel()

	for range 10 {
		s := play(t)
		first := s.say("first", "")
		edited := params{"chat": s.chat, "id": newID("entry"), "entry": first, "text": "edited"}

		refusals := make(chan *api.Error, 2)

		for range 2 {
			go func() {
				_, refused := raw(s.server, owner, "chats.edit", edited)
				refusals <- refused
			}()
		}

		for range 2 {
			if refused := <-refusals; refused != nil {
				t.Fatalf("a copy of an edit was refused: %s: %s", refused.Code, refused.Message)
			}
		}

		read := s.read(s.chat)
		last := read.Runs[len(read.Runs)-1]

		if last.Status != "queued" || read.Chat.Head != edited["id"] {
			t.Fatalf("after the same edit twice, the chat's head is %s and its last run %s, want the edit at the head and its run queued", read.Chat.Head, last.Status)
		}
	}
}

// TestAMessageTakenOutOfTheInboxStaysOut sends a message that waits, takes
// it out, and sends the same message again, as a client resending a call its
// connection dropped. Nothing changes. The same ID with another text is
// refused.
func TestAMessageTakenOutOfTheInboxStaysOut(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("busy", "")
	s.claims()

	later := s.send(s.chat, "later", "queue")
	s.remove("later")
	s.stop()

	before := s.read(s.chat)

	if _, refused := raw(s.server, owner, "chats.send", params{"chat": s.chat, "id": later.ID, "text": "later", "delivery": "queue"}); refused != nil {
		t.Fatalf("sending a message taken out of the inbox again was refused: %s: %s", refused.Code, refused.Message)
	}

	after := s.read(s.chat)

	if len(after.Runs) != len(before.Runs) || len(after.Inbox) != 0 || after.Chat.Head != before.Chat.Head {
		t.Errorf("sending a message taken out of the inbox again left runs %+v, inbox %+v and head %s, want them as they were: runs %+v, no inbox, head %s", after.Runs, after.Inbox, after.Chat.Head, before.Runs, before.Chat.Head)
	}

	if _, refused := raw(s.server, owner, "chats.send", params{"chat": s.chat, "id": later.ID, "text": "something else"}); refused == nil || refused.Code != api.CodeConflict {
		t.Errorf("another message under a taken-out message's ID answered %v, want a conflict", refused)
	}
}

// TestEveryWaitingMessageIsNamed queues more messages than the chat shows
// whole. The view names each by ID, so a client finds the one it sent.
func TestEveryWaitingMessageIsNamed(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("busy", "")
	s.claims()

	var sent []string

	for i := range 11 {
		sent = append(sent, s.send(s.chat, "waiting "+strconv.Itoa(i), "queue").ID)
	}

	watching := s.watch(s.chat)
	got := watching.next(t)
	watching.cancel()

	if len(got.Inbox) != 10 || got.Waiting != 11 || !slices.Equal(got.WaitingIDs, sent) {
		t.Errorf("with 11 messages waiting the view holds %d whole, says %d wait and names %v, want 10 whole, 11 waiting and every ID %v", len(got.Inbox), got.Waiting, got.WaitingIDs, sent)
	}
}

// withdrawable is a catalog that offers every model until its offer is
// withdrawn.
type withdrawable struct {
	withdrawn atomic.Bool
}

func (w *withdrawable) Check(model store.Model) error {
	if w.withdrawn.Load() {
		return &api.Error{Code: api.CodeBadRequest, Message: "the engine no longer offers " + model.ID}
	}

	return nil
}

// TestACreateSentAgainAnswersAsTheFirstDid creates a chat with a model, has
// the engine withdraw it, and sends the same create again, as a client whose
// connection dropped before the answer. The chat is there, so it is answered
// as the first was.
func TestACreateSentAgainAnswersAsTheFirstDid(t *testing.T) {
	t.Parallel()

	records, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = records.Close() })

	catalog := &withdrawable{}
	s := &server{t: t, api: api.NewRegistry(chats.New(records, nil, "test", catalog, nil).Methods()...), close: func() {}}
	created := params{"id": newID("chat"), "model": params{"provider": "p", "id": "m"}}

	ask[written](s, owner, "chats.create", created)
	catalog.withdrawn.Store(true)

	if _, refused := raw(s, owner, "chats.create", created); refused != nil {
		t.Errorf("the same create sent again after its model was withdrawn answered %s: %s, want it answered as the first was", refused.Code, refused.Message)
	}
}

// TestAnEditCarriesItsPatch has a tool call write four files: one line
// changed, a file made, a change too long for a step, and one too large to
// print. A step shows the start of each patch, and entries.read has them
// whole.
func TestAnEditCarriesItsPatch(t *testing.T) {
	t.Parallel()

	s := &scene{server: start(t), chat: newID("chat")}
	ask[written](s.server, owner, "chats.create", params{"id": s.chat, "folder": "/work/site"})

	message := s.say("change the files", "steer")
	s.claims()
	s.call("c1")

	long := strings.Repeat("a line of the old text\n", 400)
	huge := strings.Repeat("x", 3<<20) + "\n"

	if refused := s.tell("runs.result", params{"call": "c1", "text": "Edited the files.", "edits": []params{
		{"path": "/work/site/notes.md", "old_text": "a\nb\nc\n", "new_text": "a\nB\nc\n"},
		{"path": "/work/site/new.md", "new_text": "x\ny\n"},
		{"path": "/work/site/long.md", "old_text": long, "new_text": strings.ReplaceAll(long, "old", "new")},
		{"path": "/elsewhere/huge.txt", "old_text": "", "new_text": huge},
	}}); refused != nil {
		t.Fatal(refused.Message)
	}

	type edit struct {
		Path         string `json:"path"`
		Added        int    `json:"added"`
		Removed      int    `json:"removed"`
		Patch        string `json:"patch"`
		PatchClipped int    `json:"patch_clipped"`
	}

	work := ask[struct {
		Steps []struct {
			Result string `json:"result"`
			Edits  []edit `json:"edits"`
		} `json:"steps"`
	}](s.server, owner, "work.list", params{"chat": s.chat, "turn": message})

	whole := ask[struct {
		Entry struct {
			Message struct {
				Edits []edit `json:"edits"`
			} `json:"message"`
		} `json:"entry"`
	}](s.server, owner, "entries.read", params{"chat": s.chat, "entry": work.Steps[0].Result}).Entry.Message.Edits

	shown := work.Steps[0].Edits
	if len(shown) != 4 || len(whole) != 4 {
		t.Fatalf("the step shows %d edits and entries.read %d, want 4 each", len(shown), len(whole))
	}

	changed := "--- a/notes.md\n+++ b/notes.md\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n"
	if got := shown[0]; got.Patch != changed || got.Added != 1 || got.Removed != 1 || got.PatchClipped != 0 {
		t.Errorf("the changed line's edit is %+v, want +1 -1 and the patch\n%s", got, changed)
	}

	made := "--- /dev/null\n+++ b/new.md\n@@ -0,0 +1,2 @@\n+x\n+y\n"
	if got := whole[1]; got.Patch != made || got.Added != 2 || got.Removed != 0 {
		t.Errorf("the new file's edit is %+v, want +2 and the patch\n%s", got, made)
	}

	if got, full := shown[2], whole[2]; got.Added != 400 || got.Removed != 400 || got.PatchClipped != len(full.Patch) || !strings.HasPrefix(full.Patch, got.Patch) || len(got.Patch) >= len(full.Patch) || !strings.HasPrefix(full.Patch, "--- a/long.md\n+++ b/long.md\n@@ -1,400 +1,400 @@\n") {
		t.Errorf("the long edit shows %d bytes of a %d-byte patch, clipped %d, +%d -%d; want its start, its whole length, and +400 -400", len(got.Patch), len(full.Patch), got.PatchClipped, got.Added, got.Removed)
	}

	if got := whole[3]; got.Patch != "" || got.Added != 1 || got.Removed != 0 || got.Path != "/elsewhere/huge.txt" {
		t.Errorf("the huge edit is %+v without its patch, want only its lines", edit{Path: got.Path, Added: got.Added, Removed: got.Removed, PatchClipped: len(got.Patch)})
	}
}
