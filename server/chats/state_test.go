package chats_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

func ids(rows []row) []string {
	listed := make([]string, len(rows))

	for i, r := range rows {
		listed[i] = r.ID
	}

	return listed
}

func (s *scene) listed(input params) []row {
	s.t.Helper()

	return s.Owner().Call("chats.list", input).Decode[[]row]("chats")
}

func listing(chat string) func(*nytetest.JSON) bool {
	return func(j *nytetest.JSON) bool { return slices.Contains(ids(j.Decode[[]row]("chats")), chat) }
}

func TestAnArchivedChatLeavesTheListUntilItComesBack(t *testing.T) {
	t.Parallel()

	s := start(t)
	kept, shelved := s.create(), s.create()
	watching := s.Owner().Watch("chats.watch", params{})
	watching.Next()

	s.Owner().Call("chats.archive", params{"chat": shelved, "archived": true}).AssertOK()

	if got := watching.Until(func(j *nytetest.JSON) bool { return !listing(shelved)(j) }).Decode[[]row]("chats"); !slices.Equal(ids(got), []string{kept}) {
		t.Errorf("the list watch after archiving sent %q, want only %s", ids(got), kept)
	}

	if got := ids(s.listed(params{})); !slices.Equal(got, []string{kept}) {
		t.Errorf("chats.list lists %q, want only %s", got, kept)
	}

	if got := ids(s.listed(params{"archived": true})); !slices.Equal(got, []string{shelved}) {
		t.Errorf("chats.list with archived lists %q, want only %s", got, shelved)
	}

	if got := ids(s.Owner().Watch("chats.watch", params{}).Next().Decode[[]row]("chats")); !slices.Equal(got, []string{kept}) {
		t.Errorf("a list watch opened after archiving starts with %q, want only %s", got, kept)
	}

	s.send(shelved, "still there?", "steer")

	if read := s.read(shelved); !read.Chat.Archived || len(read.Runs) != 1 {
		t.Errorf("a message to an archived chat left it archived %t with %d runs, want it archived with the run the message started", read.Chat.Archived, len(read.Runs))
	}

	s.Owner().Call("chats.archive", params{"chat": shelved, "archived": false}).AssertOK()

	if got := watching.Until(listing(shelved)).Decode[[]row]("chats"); !slices.Equal(ids(got), []string{shelved, kept}) {
		t.Errorf("bringing the chat back sent %q, want %q", ids(got), []string{shelved, kept})
	}

	if got := ids(s.listed(params{})); !slices.Equal(got, []string{shelved, kept}) {
		t.Errorf("after bringing it back chats.list lists %q, want %q", got, []string{shelved, kept})
	}

	if got := s.listed(params{"archived": true}); len(got) != 0 {
		t.Errorf("after bringing it back chats.list with archived lists %q, want none", ids(got))
	}
}

func (s *scene) delegating() string {
	s.t.Helper()

	s.say("go", "steer")
	s.claims()
	s.held.Append(enginetest.ToolCall("c1", "delegate", params{"task": "look around", "background": true})).AssertOK()

	child := delegated(s.t, s.held.Call("tools.call", params{"call": "c1"}))
	s.held.Finish()

	return child
}

// reported leaves the subagent's report waiting in its parent: the owner
// stops the parent's next run with a message waiting behind it, which holds
// its inbox, and the subagent finishes.
func (s *scene) reported(child string) {
	s.t.Helper()

	s.say("again", "steer")
	s.say("later", "queue")
	s.stopAll(s.chat)
	s.claims()

	if s.held.Chat != child {
		s.t.Fatalf("claimed a run in %s, want the subagent's", s.held.Chat)
	}

	s.held.Reply("found it")
	s.held.Finish()
	s.remove("later")
}

func (s *scene) stopAll(chat string) {
	s.t.Helper()

	for _, r := range s.read(chat).Runs {
		if r.EndedAt == "" {
			s.Owner().Call("runs.stop", params{"chat": chat, "run": r.ID}).AssertOK()
		}
	}
}

func TestDeletingAChat(t *testing.T) {
	t.Parallel()

	t.Run("it goes with its entries, runs, inbox and subagents, and every watcher hears", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := s.delegating()
		answered := s.entry("go").ID
		forked := newID("chat")
		before := s.transcript(s.chat)

		s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked}).AssertOK()
		s.reported(child)

		if waiting := s.read(s.chat).Inbox; len(waiting) != 1 || waiting[0].From != child {
			t.Fatalf("the subagent's report isn't waiting in its parent's inbox: %+v", waiting)
		}

		listing := s.Owner().Watch("chats.watch", params{})
		listing.Next()

		following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
		following.Next()

		s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()

		if got := listing.Until(func(j *nytetest.JSON) bool { return !slices.Contains(ids(j.Decode[[]row]("chats")), s.chat) }).Decode[[]row]("chats"); !slices.Equal(ids(got), []string{forked}) {
			t.Errorf("the list watch after deleting sent %q, want only %s", ids(got), forked)
		}

		following.End().AssertCode(api.CodeNotFound)

		for _, gone := range []string{s.chat, child} {
			s.Owner().Call("chats.read", params{"chat": gone}).AssertCode(api.CodeNotFound)
		}

		s.Owner().Call("entries.read", params{"chat": s.chat, "entry": answered}).AssertCode(api.CodeNotFound)

		if got := ids(s.listed(params{})); !slices.Equal(got, []string{forked}) {
			t.Errorf("after the delete chats.list lists %q, want only the fork %s", got, forked)
		}

		if got := s.transcript(forked); !slices.Equal(got, before) {
			t.Errorf("the fork of the deleted chat reads %q, want %q", got, before)
		}
	})

	t.Run("a chat with a run going, its own or a subagent's, is refused", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := s.delegating()

		for _, chat := range []string{s.chat, child} {
			s.Owner().Call("chats.delete", params{"chat": chat}).AssertCode(api.CodeConflict)
		}

		s.say("again", "steer")
		s.stopAll(child)

		s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertCode(api.CodeConflict)

		s.stopAll(s.chat)
		s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
	})

	t.Run("deleting again answers as the first did, and the ID isn't used again", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		s.say("hello", "steer")
		s.say("later", "queue")
		s.remove("later")
		s.stopAll(s.chat)

		for range 2 {
			s.Owner().Call("chats.delete", params{"chat": s.chat}).AssertOK()
		}

		s.Owner().Call("chats.create", params{"id": s.chat}).AssertCode(api.CodeConflict)
		s.Owner().Call("chats.delete", params{"chat": newID("chat")}).AssertCode(api.CodeNotFound)
	})

	t.Run("a subagent deleted alone takes its waiting report with it", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := s.delegating()
		s.reported(child)

		if read := s.read(s.chat); len(read.Inbox) != 1 {
			t.Fatalf("the subagent's report isn't waiting in its parent's inbox: %+v", read.Inbox)
		}

		s.Owner().Call("chats.delete", params{"chat": child}).AssertOK()

		if read := s.read(s.chat); len(read.Inbox) != 0 || len(read.Runs) != 2 {
			t.Errorf("after its subagent was deleted the parent has the inbox %+v and %d runs, want an empty inbox and its two runs", read.Inbox, len(read.Runs))
		}
	})
}

func describeInbox(inbox []item) []string {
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
	s.t.Helper()

	inbox := s.read(s.chat).Inbox
	at := slices.IndexFunc(inbox, func(waiting item) bool { return waiting.Text == text })

	if at < 0 {
		s.t.Fatalf("%q isn't waiting", text)
	}

	return inbox[at].ID
}

func (s *scene) hold(text string, held bool) {
	s.t.Helper()

	s.Owner().Call("inbox.hold", params{"chat": s.chat, "item": s.waitingID(text), "held": held}).AssertOK()
}

func (s *scene) moves(text, before string) {
	s.t.Helper()

	moving := params{"chat": s.chat, "item": s.waitingID(text)}

	if before != "" {
		moving["before"] = s.waitingID(before)
	}

	s.Owner().Call("inbox.move", moving).AssertOK()
}

func (s *scene) rewrites(text string, to params) {
	s.t.Helper()

	to["chat"], to["item"] = s.chat, s.waitingID(text)
	s.Owner().Call("inbox.edit", to).AssertOK()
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
				s.held.Finish()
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
				s.held.Finish()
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
				s.held.Finish()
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
				s.held.Finish()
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
				s.held.Finish()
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

			if got := describeInbox(seen.Inbox); !slices.Equal(got, c.waiting) {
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

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next()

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

		got := watching.Next().Decode[change]("")
		if !slices.Equal(describeInbox(got.Inbox), step.want) || !slices.Equal(got.WaitingIDs, step.ids) {
			t.Errorf("after %s the watch shows the inbox %q named %q, want %q named %q", step.name, describeInbox(got.Inbox), got.WaitingIDs, step.want, step.ids)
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

		s.Owner().Call(method.name, landing).AssertCode(api.CodeConflict)
		s.Owner().Call(method.name, missing).AssertCode(api.CodeNotFound)
	}

	s.Owner().Call("inbox.move", params{"chat": s.chat, "item": later, "before": landed}).AssertCode(api.CodeConflict)
	s.Owner().Call("inbox.edit", params{"chat": s.chat, "item": later}).AssertCode(api.CodeBadRequest)
}

func TestTheReadMarker(t *testing.T) {
	t.Parallel()

	s := play(t)
	other := s.create()
	listed := func() row {
		t.Helper()

		rows := s.listed(params{})
		at := slices.IndexFunc(rows, func(r row) bool { return r.ID == s.chat })

		if at < 0 {
			t.Fatalf("chats.list doesn't list %s", s.chat)
		}

		return rows[at]
	}

	steps := []struct {
		name   string
		write  func()
		unread bool
	}{
		{"the chat is new", func() {}, false},
		{"the owner's message lands and its run waits", func() { s.say("hi", "steer") }, false},
		{"the run is claimed", s.claims, false},
		{"the assistant replies", func() { s.held.Reply("hello") }, true},
		{"the chat is marked read", func() { s.Owner().Call("chats.mark_read", params{"chat": s.chat}).AssertOK() }, false},
		{"the run ends", func() { s.held.Finish() }, true},
	}

	var seen row

	for _, step := range steps {
		step.write()

		if seen = listed(); seen.Unread != step.unread {
			t.Errorf("after %s the chat reads unread %t, want %t", step.name, seen.Unread, step.unread)
		}
	}

	watching := s.Owner().Watch("chats.watch", params{})
	watching.Next()

	s.Owner().Call("chats.mark_read", params{"chat": s.chat, "sequence": seen.Sequence}).AssertOK()

	if marked := watching.Next().Decode[[]row]("chats"); !slices.Equal(ids(marked), []string{s.chat, other}) || marked[0].Unread || marked[0].Sequence != seen.Sequence {
		t.Errorf("marking read sent %+v, want [%s %s] with %s read and sequence %s unchanged", marked, s.chat, other, s.chat, seen.Sequence)
	}

	if got := ids(s.listed(params{})); !slices.Equal(got, []string{s.chat, other}) {
		t.Errorf("marking read reordered the list to %q", got)
	}

	s.say("more", "steer")
	s.claims()
	s.held.Reply("more to say")
	s.held.Finish()

	s.Owner().Call("chats.mark_read", params{"chat": s.chat, "sequence": seen.Sequence}).AssertOK()

	if !listed().Unread {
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
		s.claims()

		for _, usage := range usages {
			s.held.Call("runs.append", params{"id": newID("entry"), "parts": said("ok"), "usage": usage}).AssertOK()
		}

		s.held.Finish()
	}

	first, second, bare := newID("chat"), newID("chat"), newID("chat")
	s.Owner().Call("chats.create", params{"id": first, "folder": "/work/one", "model": params{"provider": "p", "id": "a"}}).AssertOK()
	s.Owner().Call("chats.create", params{"id": second, "folder": "/work/two", "model": params{"provider": "p", "id": "b"}}).AssertOK()
	s.Owner().Call("chats.create", params{"id": bare}).AssertOK()

	spend(first, params{"input": 100, "output": 10, "cost": 0.5}, params{"input": 50, "cost": 0.25})
	spend(second, params{"input": 7, "output": 3, "cache_read": 2, "cache_write": 1, "cost": 1})
	spend(bare, params{"output": 1})

	s.Owner().Call("chats.update", params{"chat": first, "model": params{"provider": "p", "id": "c"}}).AssertOK()
	spend(first, params{"input": 1, "cost": 0.125})
	s.Owner().Call("chats.fork", params{"chat": first, "id": newID("chat")}).AssertOK()

	if ended := time.Now(); ended.UTC().Format(time.DateOnly) != today || ended.In(east).Format(time.DateOnly) != there {
		t.Skip("the day changed while the runs were made")
	}

	lines := func(input params) []string {
		t.Helper()

		days := s.Owner().Call("usage.list", input).Decode[[]spentDay]("days")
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

	for _, c := range []struct {
		name  string
		input params
		want  []string
	}{
		{"today", params{"from": today, "to": today}, whole},
		{"one chat", params{"from": yesterday, "to": today, "chat": first}, []string{whole[1], whole[3]}},
		{"one folder", params{"from": today, "to": today, "folder": "/work/two"}, whole[2:3]},
		{"yesterday", params{"from": yesterday, "to": yesterday}, []string{}},
	} {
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
		s.Owner().Call("usage.list", refused).AssertCode(api.CodeBadRequest)
	}
}

func TestProjectsRemovedFromChatsAPI(t *testing.T) {
	t.Parallel()

	s := start(t)

	s.Owner().Call("chats.create", params{"id": newID("chat"), "project": "proj_1"}).AssertCode(api.CodeBadRequest)

	chat := s.create()
	s.Owner().Call("chats.update", params{"chat": chat, "project": "proj_1"}).AssertCode(api.CodeBadRequest)

	s.Owner().Call("chats.list", params{}).JSON().Count("chats", 1).Missing("chats.0.project")
	s.Owner().Call("chats.read", params{"chat": chat}).JSON().Missing("chat.project")
	s.Owner().Watch("chats.watch", params{}).Next().Count("chats", 1).Missing("chats.0.project")

	fallback := params{"provider": "default-provider", "id": "default-model"}
	s.Owner().Call("models.set_default", params{"model": fallback}).AssertOK()

	claimAndFinish := func() *enginetest.Run {
		t.Helper()

		s.send(chat, "go", "")
		s.claims()
		s.held.Finish()
		s.held.Missing("chat.project")

		for _, section := range s.held.Decode[struct {
			Instructions struct {
				Sections []struct {
					ID string `json:"id"`
				} `json:"sections"`
			} `json:"instructions"`
		}]("").Instructions.Sections {
			if section.ID == "project" {
				t.Errorf("runs.claim emitted removed \"project\" instruction section: %s", s.held.Raw("instructions"))
			}
		}

		return s.held
	}

	claimAndFinish().Equals("model", fallback)

	own := params{"provider": "chat-provider", "id": "chat-model"}
	s.Owner().Call("chats.update", params{"chat": chat, "model": own}).AssertOK()

	claimAndFinish().Equals("model", own)
}
