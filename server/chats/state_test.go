package chats_test

import (
	"fmt"
	"slices"
	"strconv"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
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

func TestAnArchivedChatComesBackWhenItFailsOrAsks(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		needs func(s *scene)
	}{
		{"its run fails", func(s *scene) { s.held.Fail("the model is gone") }},
		{"it asks a question", func(s *scene) { s.asks(s.chat) }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			s.say("go", "steer")
			s.claims()
			s.Owner().Call("chats.archive", params{"chat": s.chat, "archived": true}).AssertOK()
			watching := s.Owner().Watch("chats.watch", params{})
			watching.Next()

			c.needs(s)
			watching.Until(listing(s.chat))
		})
	}

	t.Run("a subagent it started asks a question", func(t *testing.T) {
		t.Parallel()

		s := play(t)
		child := s.delegating()
		s.Owner().Call("chats.archive", params{"chat": s.chat, "archived": true}).AssertOK()
		watching := s.Owner().Watch("chats.watch", params{})
		watching.Next()

		s.asks(child)
		watching.Until(listing(s.chat))
	})
}

// asks has an engine wait on the owner's answer in chat.
func (s *scene) asks(chat string) {
	s.t.Helper()

	s.Engine().Watch("activity.notify", params{"id": "ask/" + chat, "app": "agent", "state": "blocked", "kind": "question", "chat": chat, "questions": []params{{"question": "Name?"}}})
}

func TestASettledChatStaysSettledUntilItRunsAgain(t *testing.T) {
	t.Parallel()

	s := play(t)
	settled := func() bool {
		t.Helper()

		return s.listed(params{})[0].Settled
	}
	settle := func() *nytetest.Result { return s.Owner().Call("chats.settle", params{"chat": s.chat}) }

	settle().AssertOK()
	if settled() {
		t.Error("a chat that has never run reads settled")
	}

	s.say("go", "steer")
	settle().AssertCode(api.CodeConflict)
	s.claims()
	settle().AssertCode(api.CodeConflict)
	s.held.Fail("the model is gone")
	if settled() {
		t.Error("a chat reads settled before the owner settles it")
	}

	settle().AssertOK()
	if got := s.listed(params{})[0]; !got.Settled || got.Unread {
		t.Errorf("after settling the chat reads settled %t, unread %t; want it settled and read", got.Settled, got.Unread)
	}

	s.Owner().Call("chats.update", params{"chat": s.chat, "title": "renamed"}).AssertOK()
	if !settled() {
		t.Error("renaming the chat brought it back; want it settled until it runs")
	}

	s.say("again", "steer")
	if settled() {
		t.Error("the chat reads settled with a run waiting")
	}

	s.Owner().Call("chats.settle", params{"chat": newID("chat")}).AssertCode(api.CodeNotFound)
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

		if read := s.read(s.chat); len(read.Inbox) != 0 || len(read.Runs) != 1 {
			t.Errorf("after its subagent was deleted the parent has the inbox %+v and %d runs, want an empty inbox and its one run", read.Inbox, len(read.Runs))
		}
	})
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

			if got := texts(seen.Inbox); !slices.Equal(got, c.waiting) {
				t.Errorf("the inbox holds %q, want %q", got, c.waiting)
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
		{"b moves first", func() { s.moves("b", "a") }, []string{"b", "a"}, []string{b, a}},
		{"a is reworded", func() { s.rewrites("a", params{"text": "a again"}) }, []string{"b", "a again"}, []string{b, a}},
	}

	for _, step := range steps {
		step.write()

		got := watching.Next().Decode[change]("")
		if !slices.Equal(texts(got.Inbox), step.want) || !slices.Equal(got.WaitingIDs, step.ids) {
			t.Errorf("after %s the watch shows the inbox %q named %q, want %q named %q", step.name, texts(got.Inbox), got.WaitingIDs, step.want, step.ids)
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

func TestRepliesAndStepsSayWhetherTheyArePastTheReadMark(t *testing.T) {
	t.Parallel()

	s := play(t)
	sent := s.say("hi", "steer")
	s.claims()
	s.held.Reply("first look")
	s.Owner().Call("chats.mark_read", params{"chat": s.chat}).AssertOK()
	s.held.Reply("the answer")
	s.held.Finish()

	type sequenced struct {
		Text     string `json:"text"`
		Sequence string `json:"sequence"`
	}
	read := s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[struct {
		ReadThrough string `json:"read_through"`
		Turns       []struct {
			Answer sequenced `json:"answer"`
		} `json:"turns"`
	}]("")
	steps := s.Owner().Call("work.list", params{"chat": s.chat, "turn": sent}).Decode[[]sequenced]("steps")

	past := func(seq string) bool {
		t.Helper()

		at, err := strconv.ParseInt(seq, 10, 64)
		if err != nil {
			t.Fatalf("sequence %q isn't a number: %v", seq, err)
		}
		through, err := strconv.ParseInt(read.ReadThrough, 10, 64)
		if err != nil {
			t.Fatalf("read_through %q isn't a number: %v", read.ReadThrough, err)
		}

		return at > through
	}

	if len(read.Turns) != 1 || read.Turns[0].Answer.Text != "the answer" || !past(read.Turns[0].Answer.Sequence) {
		t.Errorf("turns.watch sent %+v with read_through %s, want the answer past it", read.Turns, read.ReadThrough)
	}

	var got []string
	for _, step := range steps {
		got = append(got, fmt.Sprintf("%s %t", step.Text, past(step.Sequence)))
	}
	if want := []string{"first look false", "the answer true"}; !slices.Equal(got, want) {
		t.Errorf("work.list sent steps past the read mark %q, want %q", got, want)
	}
}

func TestAClaimTakesTheChatsModelOrTheDefault(t *testing.T) {
	t.Parallel()

	s := start(t)
	chat := s.create()

	fallback := params{"provider": "default-provider", "id": "default-model"}
	s.Owner().Call("models.set_default", params{"model": fallback}).AssertOK()

	claimAndFinish := func() *enginetest.Run {
		t.Helper()

		s.send(chat, "go", "")
		s.claims()
		s.held.Finish()

		return s.held
	}

	claimAndFinish().Equals("model", fallback)

	own := params{"provider": "chat-provider", "id": "chat-model"}
	s.Owner().Call("chats.update", params{"chat": chat, "model": own}).AssertOK()

	claimAndFinish().Equals("model", own)
}
