package chats_test

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	longTurns  = 400
	turnCalls  = 4
	outputSize = 4 << 10
)

// seedLong writes a chat of longTurns turns, each a message, turnCalls calls
// with their results, and an answer, while no server has the store open.
func seedLong(t *testing.T, s *scene, folder string) string {
	t.Helper()

	s.Close()
	ctx := t.Context()
	db, err := store.Open(ctx, filepath.Join(s.Home(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	chat, output := id.NewChat(), strings.Repeat("a line of a file\n", outputSize/17)
	err = db.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertChat(ctx, tx, store.Chat{ID: chat, Title: "The long one", Folder: folder, CreatedAt: time.Now().UTC()}); err != nil {
			return err
		}
		var head *id.Entry
		for turn := range longTurns {
			run := id.NewRun()
			add := func(m chats.Message) error {
				entry := id.NewEntry()
				_, err := store.Append(ctx, tx, chat, entry, head, run, m)
				head = &entry
				return err
			}
			if err := add(chats.Message{Role: chats.RoleUser, Parts: []chats.Part{{Type: chats.PartText, Text: fmt.Sprintf("turn %d", turn)}}}); err != nil {
				return err
			}
			if err := store.AdmitRun(ctx, tx, run, chat, *head); err != nil {
				return err
			}
			for n := range turnCalls {
				call := fmt.Sprintf("seeded-%d-%d", turn, n)
				if err := add(chats.Message{Role: chats.RoleAssistant, Parts: []chats.Part{{Type: chats.PartToolCall, ID: call, Name: "read", Input: []byte(`{"path":"a.txt"}`)}}}); err != nil {
					return err
				}
				if err := add(chats.Message{Role: chats.RoleTool, Call: call, Name: "read", Outcome: chats.OutcomeOK, Parts: []chats.Part{{Type: chats.PartText, Text: output}}}); err != nil {
					return err
				}
			}
			if err := add(chats.Message{Role: chats.RoleAssistant, Parts: []chats.Part{{Type: chats.PartText, Text: fmt.Sprintf("answer %d", turn)}}}); err != nil {
				return err
			}
			if err := store.SetRunStatus(ctx, tx, store.Run{ID: run, Chat: chat}, store.RunCompleted, "", ""); err != nil {
				return err
			}
		}
		return store.MoveHead(ctx, tx, chat, *head)
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s.Restart()
	s.engine = enginetest.New(s.App)

	return chat.String()
}

type action struct {
	name string
	cost store.Costs
}

// plays runs what an owner and an engine ask of a chat, one action at a time,
// and returns what each cost, named after the chat.
func (s *scene) plays(chat string) []action {
	s.t.Helper()

	var did []action
	costs := func(name string, do func()) {
		s.t.Helper()
		s.Server().Costs()
		do()
		s.observed()
		did = append(did, action{chat + " " + name, s.Server().Costs()})
	}
	opens := func(name string) {
		s.t.Helper()
		var opened *nytetest.Stream
		costs(name, func() {
			opened = s.Owner().Watch("turns.watch", params{"chat": s.chat})
			opened.Next()
		})
		// The server ends a watch some time after it is canceled, and what the
		// watch still reads would count for the next action.
		opened.Cancel()
		for deadline := time.Now().Add(nytetest.Patience); s.Owner().Call("server.memory", nil).Decode[map[string]int]("calls")["turns.watch"] > 0; time.Sleep(time.Millisecond) {
			if time.Now().After(deadline) {
				s.t.Fatal("the server never ended a canceled turns.watch")
			}
		}
	}
	ends := func() {
		s.held.Reply("done")
		s.held.Finish()
		s.observed()
	}

	costs("send", func() { s.say("go on", "") })
	costs("claim", s.claims)
	costs("append", func() { s.call("c1") })
	costs("result", func() { s.held.Respond("c1", strings.Repeat("x", outputSize)) })
	s.say("and this", "steer")
	costs("take", func() { s.takes() })
	s.held.Reply("done")
	costs("finish", func() { s.held.Finish() })
	head := s.read(s.chat).Head
	opens("open")
	costs("list", func() { s.Owner().Call("chats.list", params{}).AssertOK() })
	costs("fork", func() { s.Owner().Call("chats.fork", params{"chat": s.chat, "id": newID("chat")}).AssertOK() })

	asked := s.say("change me", "")
	s.claims()
	ends()
	costs("edit", func() {
		s.Owner().Call("chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": asked, "text": "changed"}).AssertOK()
	})
	s.claims()
	ends()
	opens("open edited")
	costs("move", func() { s.Owner().Call("chats.move", params{"chat": s.chat, "entry": head}).AssertOK() })

	var side string
	costs("side", func() { side = s.side(s.chat) })
	s.send(side, "what is it doing?", "")
	costs("side claim", s.claims)
	s.held.Finish()
	s.observed()

	return did
}

// observed waits until the folders of the runs that ended have been looked at,
// which is part of what the end of a run costs.
func (s *scene) observed() {
	for {
		left, changed := s.Server().Observing()
		if left == 0 {
			return
		}
		<-changed
	}
}

func (s *scene) in(folder string) string {
	s.t.Helper()

	made := newID("chat")
	s.Owner().Call("chats.create", params{"id": made, "folder": folder}).AssertOK()

	return made
}

// limits leaves out how long the writer was held, which the test only logs: a
// busy machine makes it 100 times longer, and none of the counts here change.
// Raise a limit only for a change that is worth what it adds to every such
// action, and lower it when an action comes to ask less.
var limits = map[string]store.Costs{
	"idle claim": {Statements: 3, Snapshots: 1},

	"new create":      {Statements: 6, Commits: 1},
	"new send":        {Statements: 13, Commits: 1},
	"new claim":       {Statements: 26, Commits: 2, Snapshots: 3, Read: 1 << 10},
	"new append":      {Statements: 5, Commits: 1},
	"new result":      {Statements: 5, Commits: 1},
	"new take":        {Statements: 11, Commits: 1, Read: 8 << 10},
	"new finish":      {Statements: 15, Commits: 1, Snapshots: 1},
	"new open":        {Statements: 10, Snapshots: 1, Read: 8 << 10},
	"new list":        {Statements: 3, Snapshots: 1},
	"new fork":        {Statements: 23, Commits: 1, Snapshots: 1, Read: 8 << 10, ReadHeld: 1 << 10},
	"new edit":        {Statements: 21, Commits: 1, Snapshots: 1, Read: 1 << 10, ReadHeld: 1 << 10},
	"new open edited": {Statements: 12, Snapshots: 1, Read: 8 << 10},
	"new move":        {Statements: 6, Commits: 1, Read: 8 << 10, ReadHeld: 1 << 10},
	"new side":        {Statements: 7, Commits: 1},
	"new side claim":  {Statements: 27, Commits: 2, Snapshots: 3, Read: 1 << 10},

	"long send":        {Statements: 12, Commits: 1},
	"long claim":       {Statements: 23, Commits: 2, Snapshots: 2, Read: 8 << 20},
	"long append":      {Statements: 5, Commits: 1},
	"long result":      {Statements: 5, Commits: 1},
	"long take":        {Statements: 11, Commits: 1, Read: 8 << 10},
	"long finish":      {Statements: 15, Commits: 1, Snapshots: 1},
	"long open":        {Statements: 9, Snapshots: 1, Read: 400 << 10},
	"long list":        {Statements: 3, Snapshots: 1},
	"long fork":        {Statements: 4423, Commits: 1, Snapshots: 1, Read: 8 << 20, ReadHeld: 1 << 10},
	"long edit":        {Statements: 21, Commits: 1, Snapshots: 1, Read: 1 << 10, ReadHeld: 1 << 10},
	"long open edited": {Statements: 11, Snapshots: 1, Read: 400 << 10},
	"long move":        {Statements: 6, Commits: 1, Read: 8 << 20, ReadHeld: 1 << 10},
	"long side":        {Statements: 7, Commits: 1},
	"long side claim":  {Statements: 31, Commits: 2, Snapshots: 3, Read: 240 << 10},
}

func TestNoActionAsksMoreOfTheStoreThanItDid(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	s := start(t)
	long := seedLong(t, s, repo.Dir)

	s.Server().Costs()
	fresh := s.in(repo.Dir)
	did := []action{{"new create", s.Server().Costs()}}
	s.engine.Call("runs.claim", params{}).AssertOK()
	did = append(did, action{"idle claim", s.Server().Costs()})
	s.chat = fresh
	did = append(did, s.plays("new")...)
	s.chat = long
	did = append(did, s.plays("long")...)

	for _, a := range did {
		t.Logf("%-16s %4d statements %d commits %d snapshots %9d bytes read %9d of them holding the writer, for %v", a.name, a.cost.Statements, a.cost.Commits, a.cost.Snapshots, a.cost.Read, a.cost.ReadHeld, a.cost.Held)
		most, limited := limits[a.name]
		if !limited {
			t.Errorf("%s has no limit", a.name)
		}
		for _, count := range []struct {
			what      string
			got, most int64
		}{
			{"statements", a.cost.Statements, most.Statements},
			{"commits", a.cost.Commits, most.Commits},
			{"snapshots", a.cost.Snapshots, most.Snapshots},
			{"bytes of messages read", a.cost.Read, most.Read},
			{"bytes of messages read while every other write waits", a.cost.ReadHeld, most.ReadHeld},
		} {
			if count.got > count.most {
				t.Errorf("%s took %d %s; it may take %d", a.name, count.got, count.what, count.most)
			}
		}
	}
	if len(did) != len(limits) {
		t.Errorf("%d actions ran and %d have a limit", len(did), len(limits))
	}
}
