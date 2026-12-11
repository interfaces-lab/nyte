package chats_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/store"
)

func ids(rows []row) []string {
	listed := make([]string, len(rows))

	for i, r := range rows {
		listed[i] = r.ID
	}

	return listed
}

func listed(s *server, chat string) row {
	s.t.Helper()

	for _, r := range ask[listChange](s, owner, "chats.list", params{}).Chats {
		if r.ID == chat {
			return r
		}
	}

	s.t.Fatalf("chats.list doesn't list %s", chat)

	return row{}
}

func TestAnArchivedChatLeavesTheListUntilItComesBack(t *testing.T) {
	t.Parallel()

	s := start(t)
	kept, shelved := s.create(), s.create()
	watching := open[listChange, struct{}](s, owner, "chats.watch", params{})
	watching.next(t)

	ask[written](s, owner, "chats.archive", params{"chat": shelved, "archived": true})

	if got := watching.until(t, func(c listChange) bool { return !slices.Contains(ids(c.Chats), shelved) }); !slices.Equal(ids(got.Chats), []string{kept}) {
		t.Errorf("the list watch after archiving sent %q, want only %s", ids(got.Chats), kept)
	}

	if got := ids(ask[listChange](s, owner, "chats.list", params{}).Chats); !slices.Equal(got, []string{kept}) {
		t.Errorf("chats.list lists %q, want only %s", got, kept)
	}

	if got := ids(ask[listChange](s, owner, "chats.list", params{"archived": true}).Chats); !slices.Equal(got, []string{shelved}) {
		t.Errorf("chats.list with archived lists %q, want only %s", got, shelved)
	}

	again := open[listChange, struct{}](s, owner, "chats.watch", params{})
	if got := again.next(t); !slices.Equal(ids(got.Chats), []string{kept}) {
		t.Errorf("a list watch opened after archiving starts with %q, want only %s", ids(got.Chats), kept)
	}

	again.cancel()

	s.send(shelved, "still there?", "steer")

	if read := s.read(shelved); !read.Chat.Archived || len(read.Runs) != 1 {
		t.Errorf("a message to an archived chat left it archived %t with %d runs, want it archived with the run the message started", read.Chat.Archived, len(read.Runs))
	}

	ask[written](s, owner, "chats.archive", params{"chat": shelved, "archived": false})

	if got := watching.until(t, func(c listChange) bool { return slices.Contains(ids(c.Chats), shelved) }); !slices.Equal(ids(got.Chats), []string{shelved, kept}) {
		t.Errorf("bringing the chat back sent %q, want %q", ids(got.Chats), []string{shelved, kept})
	}

	if got := ids(ask[listChange](s, owner, "chats.list", params{}).Chats); !slices.Equal(got, []string{shelved, kept}) {
		t.Errorf("after bringing it back chats.list lists %q, want %q", got, []string{shelved, kept})
	}

	if got := ask[listChange](s, owner, "chats.list", params{"archived": true}).Chats; len(got) != 0 {
		t.Errorf("after bringing it back chats.list with archived lists %q, want none", ids(got))
	}
}

func delegating(t *testing.T, s *scene) string {
	t.Helper()

	s.say("go", "steer")
	s.claims()
	s.call("c1")

	tool, refused := s.starts(s.held, "c1")
	if refused != nil {
		t.Fatal(refused)
	}

	child, err := s.chats.Delegate(t.Context(), tool, chats.Delegation{Task: "look around", Background: true})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := tool.Finish("started", chats.OutcomeOK); err != nil {
		t.Fatal(err)
	}

	s.finishes()

	return child.Chat.String()
}

func stopAll(s *server, chat string) {
	s.t.Helper()

	for _, r := range s.read(chat).Runs {
		if r.EndedAt == "" {
			ask[written](s, owner, "runs.stop", params{"chat": chat, "run": r.ID})
		}
	}
}

func TestDeletingAChat(t *testing.T) {
	t.Parallel()

	t.Run("it goes with its entries, runs, inbox and subagents, and every watcher hears", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := delegating(t, s)
		answered := s.entry("go")

		forked := newID("chat")
		ask[written](s.server, owner, "chats.fork", params{"chat": s.chat, "id": forked})

		stopAll(s.server, child)

		if waiting := s.read(s.chat).Inbox; len(waiting) != 1 || waiting[0].From != child {
			t.Fatalf("the stopped subagent's report isn't waiting in its parent's inbox: %+v", waiting)
		}

		listing := open[listChange, struct{}](s.server, owner, "chats.watch", params{})
		listing.next(t)

		following := s.watch(s.chat)
		following.next(t)

		ask[written](s.server, owner, "chats.delete", params{"chat": s.chat})

		got := listing.until(t, func(c listChange) bool { return !slices.Contains(ids(c.Chats), s.chat) })
		if !slices.Equal(ids(got.Chats), []string{forked}) {
			t.Errorf("the list watch after deleting sent %q, want only %s", ids(got.Chats), forked)
		}

		if _, refused := following.end(t); refused == nil || refused.Code != api.CodeNotFound {
			t.Errorf("the deleted chat's turns.watch ended with %v, want not found", refused)
		}

		for _, gone := range []string{s.chat, child} {
			if refused := refusal(s.server, owner, "chats.read", params{"chat": gone}); refused.Code != api.CodeNotFound {
				t.Errorf("reading deleted chat %s answered %s, want not found", gone, refused.Code)
			}
		}

		if refused := refusal(s.server, owner, "entries.read", params{"chat": s.chat, "entry": answered}); refused.Code != api.CodeNotFound {
			t.Errorf("reading a deleted chat's entry answered %s, want not found", refused.Code)
		}

		if got := ids(ask[listChange](s.server, owner, "chats.list", params{}).Chats); !slices.Equal(got, []string{forked}) {
			t.Errorf("after the delete chats.list lists %q, want only the fork %s", got, forked)
		}

		if got, want := transcript(t, s.read(forked)), []string{"user: go", "assistant: call c1 read", "tool c1 read ok: started"}; !slices.Equal(got, want) {
			t.Errorf("the fork of the deleted chat reads %q, want %q", got, want)
		}
	})

	t.Run("a chat with a run going, its own or a subagent's, is refused", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := delegating(t, s)

		for _, chat := range []string{s.chat, child} {
			if refused := refusal(s.server, owner, "chats.delete", params{"chat": chat}); refused.Code != api.CodeConflict {
				t.Errorf("deleting %s while its subagent's run is queued answered %s, want a conflict", chat, refused.Code)
			}
		}

		s.say("again", "steer")
		stopAll(s.server, child)

		if refused := refusal(s.server, owner, "chats.delete", params{"chat": s.chat}); refused.Code != api.CodeConflict {
			t.Errorf("deleting a chat whose own run is queued answered %s, want a conflict", refused.Code)
		}

		stopAll(s.server, s.chat)
		ask[written](s.server, owner, "chats.delete", params{"chat": s.chat})
	})

	t.Run("deleting again answers as the first did, and the ID isn't used again", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("hello", "steer")
		s.say("later", "queue")
		s.remove("later")
		stopAll(s.server, s.chat)

		ask[written](s.server, owner, "chats.delete", params{"chat": s.chat})
		ask[written](s.server, owner, "chats.delete", params{"chat": s.chat})

		if refused := refusal(s.server, owner, "chats.create", params{"id": s.chat}); refused.Code != api.CodeConflict {
			t.Errorf("creating a chat under a deleted chat's ID answered %s, want a conflict", refused.Code)
		}

		if refused := refusal(s.server, owner, "chats.delete", params{"chat": newID("chat")}); refused.Code != api.CodeNotFound {
			t.Errorf("deleting a chat that never was answered %s, want not found", refused.Code)
		}
	})

	t.Run("a subagent deleted alone takes its waiting report with it", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := delegating(t, s)
		stopAll(s.server, child)

		ask[written](s.server, owner, "chats.delete", params{"chat": child})

		if read := s.read(s.chat); len(read.Inbox) != 0 || len(read.Runs) != 1 {
			t.Errorf("after its subagent was deleted the parent has the inbox %+v and %d runs, want an empty inbox and its one run", read.Inbox, len(read.Runs))
		}
	})
}

func (s *scene) waiting() []string {
	inbox := s.read(s.chat).Inbox
	said := make([]string, len(inbox))

	for i, waiting := range inbox {
		said[i] = waiting.Text

		if waiting.Held {
			said[i] += " (held)"
		}
	}

	return said
}

func (s *scene) waitingID(text string) string {
	inbox := s.read(s.chat).Inbox
	at := slices.IndexFunc(inbox, func(waiting item) bool { return waiting.Text == text })

	if at < 0 {
		s.t.Fatalf("%q isn't waiting", text)
	}

	return inbox[at].ID
}

func (s *scene) hold(text string, held bool) {
	ask[written](s.server, owner, "inbox.hold", params{"chat": s.chat, "item": s.waitingID(text), "held": held})
}

func (s *scene) moves(text, before string) {
	moving := params{"chat": s.chat, "item": s.waitingID(text)}

	if before != "" {
		moving["before"] = s.waitingID(before)
	}

	ask[written](s.server, owner, "inbox.move", moving)
}

func (s *scene) rewrites(text string, to params) {
	to["chat"], to["item"] = s.chat, s.waitingID(text)
	ask[written](s.server, owner, "inbox.edit", to)
}

func TestWaitingMessagesChangeBeforeTheyLand(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		play    func(*scene)
		turns   []string
		waiting []string
		held    bool
	}{
		{
			name: "an edit replaces the text and keeps the message's place",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.rewrites("a", params{"text": "a, reworded"})
			},
			turns:   []string{"running: first"},
			waiting: []string{"a, reworded", "b"},
		},
		{
			name: "an edit can make a queued message a steer the run takes",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.rewrites("a", params{"text": "now", "delivery": "steer"})
				s.takes()
				s.finishes()
			},
			turns: []string{"completed: first, now"},
		},
		{
			name: "a message moved first is delivered first",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.moves("b", "a")
				s.finishes()
			},
			turns:   []string{"completed: first", "queued: b"},
			waiting: []string{"a"},
		},
		{
			name: "a message moved without before goes last",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.say("c", "queue")
				s.moves("a", "")
			},
			turns:   []string{"running: first"},
			waiting: []string{"b", "c", "a"},
		},
		{
			name: "a held steer stays out of the run and out of the next",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "steer")
				s.hold("a", true)
				s.takes()
				s.finishes()
			},
			turns:   []string{"completed: first"},
			waiting: []string{"a (held)"},
		},
		{
			name: "the messages behind a held one are delivered past it",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.hold("a", true)
				s.finishes()
			},
			turns:   []string{"completed: first", "queued: b"},
			waiting: []string{"a (held)"},
		},
		{
			name: "releasing a held message on an idle chat starts its run",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.hold("a", true)
				s.finishes()
				s.hold("a", false)
			},
			turns: []string{"completed: first", "queued: a"},
		},
		{
			name: "releasing a message keeps it waiting while a stop holds the inbox",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.hold("a", true)
				s.stop()
				s.hold("a", false)
			},
			turns:   []string{"stopped: first"},
			waiting: []string{"a", "b"},
			held:    true,
		},
		{
			name: "inbox.deliver passes over a held message",
			play: func(s *scene) {
				s.say("first", "steer")
				s.claims()
				s.say("a", "queue")
				s.say("b", "queue")
				s.hold("a", true)
				s.stop()
				s.deliver()
			},
			turns:   []string{"stopped: first", "queued: b"},
			waiting: []string{"a (held)"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			c.play(s)

			seen := s.read(s.chat)

			if got := turns(seen); !slices.Equal(got, c.turns) {
				t.Errorf("runs are %q, want %q", got, c.turns)
			}

			if got := s.waiting(); !slices.Equal(got, c.waiting) {
				t.Errorf("the inbox holds %q, want %q", got, c.waiting)
			}

			if seen.Chat.Held != c.held {
				t.Errorf("the chat's inbox is held %t, want %t", seen.Chat.Held, c.held)
			}
		})
	}
}

func TestTheInboxViewShowsEachChangeToIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	a, b := s.say("a", "queue"), s.say("b", "queue")

	watching := s.watch(s.chat)
	watching.next(t)

	describe := func(seen change) []string {
		said := make([]string, len(seen.Inbox))

		for i, waiting := range seen.Inbox {
			said[i] = waiting.Text

			if waiting.Held {
				said[i] += " (held)"
			}
		}

		return said
	}

	steps := []struct {
		name  string
		write func()
		want  []string
		ids   []string
	}{
		{"b is held", func() { s.hold("b", true) }, []string{"a", "b (held)"}, []string{a, b}},
		{"b moves first", func() { s.moves("b", "a") }, []string{"b (held)", "a"}, []string{b, a}},
		{"a is reworded", func() { s.rewrites("a", params{"text": "a again"}) }, []string{"b (held)", "a again"}, []string{b, a}},
		{"b is released", func() { s.hold("b", false) }, []string{"b", "a again"}, []string{b, a}},
	}

	for _, step := range steps {
		step.write()

		got := watching.next(t)
		if !slices.Equal(describe(got), step.want) || !slices.Equal(got.WaitingIDs, step.ids) {
			t.Errorf("after %s the watch shows the inbox %q named %q, want %q named %q", step.name, describe(got), got.WaitingIDs, step.want, step.ids)
		}
	}
}

func TestOnlyAWaitingMessageChanges(t *testing.T) {
	t.Parallel()

	s := play(t)
	landed := s.say("first", "steer")
	s.claims()
	later := s.say("later", "queue")

	for _, method := range []struct {
		name  string
		input params
	}{
		{"inbox.edit", params{"text": "changed"}},
		{"inbox.move", params{}},
		{"inbox.hold", params{"held": true}},
	} {
		landing := params{"chat": s.chat, "item": landed}
		missing := params{"chat": s.chat, "item": newID("entry")}

		for name, value := range method.input {
			landing[name], missing[name] = value, value
		}

		if refused := refusal(s.server, owner, method.name, landing); refused.Code != api.CodeConflict {
			t.Errorf("%s on a message that landed answered %s, want a conflict", method.name, refused.Code)
		}

		if refused := refusal(s.server, owner, method.name, missing); refused.Code != api.CodeNotFound {
			t.Errorf("%s on a message never sent answered %s, want not found", method.name, refused.Code)
		}
	}

	if refused := refusal(s.server, owner, "inbox.move", params{"chat": s.chat, "item": later, "before": landed}); refused.Code != api.CodeConflict {
		t.Errorf("moving a message before one that landed answered %s, want a conflict", refused.Code)
	}

	if refused := refusal(s.server, owner, "inbox.edit", params{"chat": s.chat, "item": later}); refused.Code != api.CodeBadRequest {
		t.Errorf("emptying a waiting message answered %s, want a bad request", refused.Code)
	}
}

func TestTheReadMarker(t *testing.T) {
	t.Parallel()

	s := play(t)
	other := s.create()

	steps := []struct {
		name   string
		write  func()
		unread bool
	}{
		{"the chat is new", func() {}, false},
		{"the owner's message lands and its run waits", func() { s.say("hi", "steer") }, false},
		{"the run is claimed", s.claims, false},
		{"the assistant replies", func() { s.reply(s.held, "hello") }, true},
		{"the chat is marked read", func() { ask[written](s.server, owner, "chats.mark_read", params{"chat": s.chat}) }, false},
		{"the run ends", s.finishes, true},
	}

	var seen row

	for _, step := range steps {
		step.write()

		if seen = listed(s.server, s.chat); seen.Unread != step.unread {
			t.Errorf("after %s the chat reads unread %t, want %t", step.name, seen.Unread, step.unread)
		}
	}

	watching := open[listChange, struct{}](s.server, owner, "chats.watch", params{})
	watching.next(t)

	ask[written](s.server, owner, "chats.mark_read", params{"chat": s.chat, "sequence": seen.Sequence})

	marked := watching.next(t)
	if !slices.Equal(ids(marked.Chats), []string{s.chat, other}) || marked.Chats[0].Unread || marked.Chats[0].Sequence != seen.Sequence {
		t.Errorf("marking read sent %+v, want [%s %s] with %s read and sequence %s unchanged", marked.Chats, s.chat, other, s.chat, seen.Sequence)
	}

	if got := ids(ask[listChange](s.server, owner, "chats.list", params{}).Chats); !slices.Equal(got, []string{s.chat, other}) {
		t.Errorf("marking read reordered the list to %q", got)
	}

	s.say("more", "steer")
	s.claims()
	s.reply(s.held, "more to say")
	s.finishes()

	ask[written](s.server, owner, "chats.mark_read", params{"chat": s.chat, "sequence": seen.Sequence})

	if !listed(s.server, s.chat).Unread {
		t.Errorf("marking read up to a row from before the second run left the chat read, want what came after the row unread")
	}
}

type spentDay struct {
	Day   string `json:"day"`
	Model *struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
	} `json:"model"`
	Runs  int `json:"runs"`
	Usage struct {
		Input      int64   `json:"input"`
		Output     int64   `json:"output"`
		CacheRead  int64   `json:"cache_read"`
		CacheWrite int64   `json:"cache_write"`
		Cost       float64 `json:"cost"`
	} `json:"usage"`
}

func (d spentDay) line() string {
	model := "no model"
	if d.Model != nil {
		model = d.Model.Provider + "/" + d.Model.ID
	}

	return fmt.Sprintf("%s %s: %d runs, %d in, %d out, %d cache read, %d cache write, $%g", d.Day, model, d.Runs, d.Usage.Input, d.Usage.Output, d.Usage.CacheRead, d.Usage.CacheWrite, d.Usage.Cost)
}

func TestUsageAddsUpADayAndAModelAtATime(t *testing.T) {
	t.Parallel()

	s := start(t)
	east := time.FixedZone("UTC+14", 14*60*60)
	began := time.Now()
	today, there := began.UTC().Format(time.DateOnly), began.In(east).Format(time.DateOnly)

	spend := func(chat string, usages ...params) {
		t.Helper()

		s.send(chat, "go", "steer")
		held := s.claim()

		for _, usage := range usages {
			ask[written](s, engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": said("ok"), "usage": usage})
		}

		s.finish(held, "")
	}

	first, second, bare := newID("chat"), newID("chat"), newID("chat")
	ask[written](s, owner, "chats.create", params{"id": first, "folder": "/work/one", "model": params{"provider": "p", "id": "a"}})
	ask[written](s, owner, "chats.create", params{"id": second, "folder": "/work/two", "model": params{"provider": "p", "id": "b"}})
	ask[written](s, owner, "chats.create", params{"id": bare})

	spend(first, params{"input": 100, "output": 10, "cost": 0.5}, params{"input": 50, "cost": 0.25})
	spend(second, params{"input": 7, "output": 3, "cache_read": 2, "cache_write": 1, "cost": 1})
	spend(bare, params{"output": 1})

	ask[written](s, owner, "chats.update", params{"chat": first, "model": params{"provider": "p", "id": "c"}})
	spend(first, params{"input": 1, "cost": 0.125})
	ask[written](s, owner, "chats.fork", params{"chat": first, "id": newID("chat")})

	if ended := time.Now(); ended.UTC().Format(time.DateOnly) != today || ended.In(east).Format(time.DateOnly) != there {
		t.Skip("the day changed while the runs were made")
	}

	lines := func(input params) []string {
		t.Helper()

		days := ask[struct {
			Days []spentDay `json:"days"`
		}](s, owner, "usage.list", input).Days

		described := make([]string, len(days))

		for i, day := range days {
			described[i] = day.line()
		}

		return described
	}

	whole := []string{
		today + " no model: 1 runs, 0 in, 1 out, 0 cache read, 0 cache write, $0",
		today + " p/a: 1 runs, 150 in, 10 out, 0 cache read, 0 cache write, $0.75",
		today + " p/b: 1 runs, 7 in, 3 out, 2 cache read, 1 cache write, $1",
		today + " p/c: 1 runs, 1 in, 0 out, 0 cache read, 0 cache write, $0.125",
	}

	yesterday := time.Now().UTC().AddDate(0, 0, -1).Format(time.DateOnly)

	cases := []struct {
		name  string
		input params
		want  []string
	}{
		{"today", params{"from": today, "to": today}, whole},
		{"one chat", params{"from": yesterday, "to": today, "chat": first}, []string{whole[1], whole[3]}},
		{"one folder", params{"from": today, "to": today, "folder": "/work/two"}, whole[2:3]},
		{"yesterday", params{"from": yesterday, "to": yesterday}, []string{}},
	}

	for _, c := range cases {
		if got := lines(c.input); !slices.Equal(got, c.want) {
			t.Errorf("usage.list for %s answered\n%q\nwant\n%q", c.name, got, c.want)
		}
	}

	if got := lines(params{"from": there, "to": there, "offset": 14 * 60}); len(got) != len(whole) || !strings.HasPrefix(got[0], there+" ") {
		t.Errorf("counted at UTC+14 the runs fall on %q, want every one on %s", got, there)
	}

	for _, refused := range []params{
		{"from": today, "to": yesterday},
		{"from": time.Now().UTC().AddDate(0, 0, -366).Format(time.DateOnly), "to": today},
		{"from": "May 1", "to": today},
		{"from": today, "to": today, "offset": 15 * 60},
	} {
		if got := refusal(s, owner, "usage.list", refused); got.Code != api.CodeBadRequest {
			t.Errorf("usage.list with %v answered %s, want a bad request", refused, got.Code)
		}
	}
}

type socketRig struct {
	owner   *client.Client
	engine  *client.Client
	records *store.Store
}

func openSocketRig(t *testing.T) *socketRig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nc-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	records, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	conversations := chats.New(records, nil, "test", nil, nil)
	if err = conversations.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}

	registry := api.NewRegistry(conversations.Methods()...)
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, registry, slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	t.Cleanup(func() {
		stop()
		if closeErr := errors.Join(<-served, records.Close()); closeErr != nil {
			t.Errorf("the socket server stopped with %v", closeErr)
		}
	})

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)
		for {
			c, dialErr := client.Dial(t.Context(), socket)
			if dialErr == nil {
				t.Cleanup(func() { _ = c.Close() })
				return c
			}
			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, dialErr)
			}
			time.Sleep(time.Millisecond)
		}
	}

	return &socketRig{owner: dial(ownerSocket), engine: dial(engineSocket), records: records}
}

func (r *socketRig) call(t *testing.T, method string, input params, result any) {
	t.Helper()

	if err := r.owner.Call(t.Context(), method, input, result); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

func (r *socketRig) refused(t *testing.T, method string, input params, code api.Code) {
	t.Helper()

	err := r.owner.Call(t.Context(), method, input, nil)
	if apiErr, ok := errors.AsType[*api.Error](err); !ok || apiErr.Code != code {
		t.Fatalf("%s %v answered %v, want %s", method, input, err, code)
	}
}

func (r *socketRig) completeTurn(t *testing.T, chat, text, reply string) {
	t.Helper()

	r.call(t, "chats.send", params{"chat": chat, "id": newID("entry"), "text": text, "delivery": "steer"}, nil)

	err := r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		var claimed struct {
			Run struct {
				ID string `json:"id"`
			} `json:"run"`
		}
		if err := json.Unmarshal(event, &claimed); err != nil {
			return err
		}
		if err := r.engine.Call(t.Context(), "runs.append", params{"run": claimed.Run.ID, "id": newID("entry"), "parts": said(reply)}, nil); err != nil {
			return err
		}
		return r.engine.Call(t.Context(), "runs.finish", params{"run": claimed.Run.ID}, nil)
	}, nil)
	if err != nil {
		t.Fatalf("completing turn on %s: %v", chat, err)
	}
}

func TestProjectsRemovedFromChatsAPI(t *testing.T) {
	t.Parallel()

	r := openSocketRig(t)

	r.refused(t, "chats.create", params{"id": newID("chat"), "project": "proj_1"}, api.CodeBadRequest)

	chatA := newID("chat")
	r.call(t, "chats.create", params{"id": chatA}, nil)
	r.refused(t, "chats.update", params{"chat": chatA, "project": "proj_1"}, api.CodeBadRequest)

	var rawList struct {
		Chats []map[string]jsontext.Value `json:"chats"`
	}
	r.call(t, "chats.list", params{}, &rawList)
	if len(rawList.Chats) != 1 {
		t.Fatalf("chats.list returned %d rows, want 1", len(rawList.Chats))
	}
	if _, has := rawList.Chats[0]["project"]; has {
		t.Errorf("chats.list row carries removed key \"project\": %v", rawList.Chats[0])
	}

	var rawRead struct {
		Chat map[string]jsontext.Value `json:"chat"`
	}
	r.call(t, "chats.read", params{"chat": chatA}, &rawRead)
	if _, has := rawRead.Chat["project"]; has {
		t.Errorf("chats.read header carries removed key \"project\": %v", rawRead.Chat)
	}

	watchCtx, stopWatch := context.WithCancel(t.Context())
	defer stopWatch()

	var firstWatch jsontext.Value
	watchErr := r.owner.Stream(watchCtx, "chats.watch", params{}, func(ev jsontext.Value) error {
		firstWatch = ev.Clone()
		stopWatch()
		return nil
	}, nil)
	if watchErr != nil && !errors.Is(watchErr, context.Canceled) {
		t.Fatalf("chats.watch failed: %v", watchErr)
	}
	var watched struct {
		Chats []map[string]jsontext.Value `json:"chats"`
	}
	if err := json.Unmarshal(firstWatch, &watched); err != nil {
		t.Fatalf("decode chats.watch %s: %v", firstWatch, err)
	}
	if len(watched.Chats) != 1 {
		t.Fatalf("chats.watch returned %d rows, want 1", len(watched.Chats))
	}
	if _, has := watched.Chats[0]["project"]; has {
		t.Errorf("chats.watch row carries removed key \"project\": %v", watched.Chats[0])
	}

	defaultModel := store.Model{Provider: "default-provider", ID: "default-model"}
	if err := r.records.Write(t.Context(), func(tx *store.Tx) error {
		return store.PutDefault(t.Context(), tx, store.Default{Model: &defaultModel})
	}); err != nil {
		t.Fatalf("PutDefault: %v", err)
	}

	type claimPayload struct {
		Run struct {
			ID string `json:"id"`
		} `json:"run"`
		Chat         map[string]jsontext.Value `json:"chat"`
		Model        *store.Model              `json:"model"`
		Instructions struct {
			Sections []struct {
				ID string `json:"id"`
			} `json:"sections"`
		} `json:"instructions"`
	}

	claimAndFinish := func(chatID string) claimPayload {
		t.Helper()

		r.call(t, "chats.send", params{"chat": chatID, "id": newID("entry"), "text": "go"}, nil)

		var got claimPayload
		err := r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(ev jsontext.Value) error {
			if unmarshalErr := json.Unmarshal(ev, &got); unmarshalErr != nil {
				return unmarshalErr
			}
			return r.engine.Call(t.Context(), "runs.finish", params{"run": got.Run.ID}, nil)
		}, nil)
		if err != nil {
			t.Fatalf("runs.claim for %s: %v", chatID, err)
		}
		if _, has := got.Chat["project"]; has {
			t.Errorf("runs.claim chat carries removed key \"project\": %v", got.Chat)
		}
		for _, sec := range got.Instructions.Sections {
			if sec.ID == "project" {
				t.Errorf("runs.claim emitted removed \"project\" instruction section: %+v", got.Instructions.Sections)
			}
		}
		return got
	}

	fallbackClaim := claimAndFinish(chatA)
	if fallbackClaim.Model == nil || *fallbackClaim.Model != defaultModel {
		t.Errorf("runs.claim without chat model chose %+v, want server default %+v", fallbackClaim.Model, defaultModel)
	}

	chatModel := store.Model{Provider: "chat-provider", ID: "chat-model"}
	r.call(t, "chats.update", params{"chat": chatA, "model": params{"provider": chatModel.Provider, "id": chatModel.ID}}, nil)

	overrideClaim := claimAndFinish(chatA)
	if overrideClaim.Model == nil || *overrideClaim.Model != chatModel {
		t.Errorf("runs.claim with chat model chose %+v, want chat model %+v", overrideClaim.Model, chatModel)
	}
}
