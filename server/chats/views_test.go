package chats_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

type branched struct {
	ID     string `json:"id"`
	Branch *struct {
		Prev  string `json:"prev"`
		Next  string `json:"next"`
		Index int    `json:"index"`
		Count int    `json:"count"`
	} `json:"branch"`
}

func TestABranchNamesTheTipChatsMoveTakesItUpAt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("A", "steer")
	s.claims()
	s.held.Append(called("c1", "read")).AssertOK()
	s.held.Respond("c1", "found")
	s.held.Reply("done A")
	s.held.Finish()
	s.say("B", "steer")
	s.claims()
	tip := s.held.Reply("done B")
	s.held.Finish()

	s.edit("A", "A again")
	s.claims()
	again := s.held.Reply("done A again")
	s.held.Finish()

	branch := s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[[]branched]("turns")[0].Branch

	if branch == nil || branch.Index != 2 || branch.Count != 2 || branch.Prev != tip || branch.Next != "" {
		t.Fatalf("the edited turn has branch %+v, want 2 of 2 with prev %s, the newest entry of the branch it was edited from", branch, tip)
	}

	s.Owner().Call("chats.move", params{"chat": s.chat, "entry": branch.Prev}).AssertOK()

	if read := s.read(s.chat); read.Head != tip || len(read.Turns) != 2 {
		t.Errorf("after moving to prev the head is %s with %d turns, want %s, the old branch whole with its 2 turns", read.Head, len(read.Turns), tip)
	}

	back := s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[[]branched]("turns")[0].Branch

	if back == nil || back.Index != 1 || back.Next != again || back.Prev != "" {
		t.Errorf("the first turn has branch %+v, want 1 of 2 with next %s, the edited branch's newest entry", back, again)
	}
}

func TestPagesBeforeAWatchStayJoinedAsTheChatGoesOn(t *testing.T) {
	t.Parallel()

	s := play(t)

	var sent []string

	turn := func(i int) {
		sent = append(sent, s.say(fmt.Sprint("question ", i), "steer"))
		s.claims()
		s.held.Reply(strings.Repeat("x", 9<<10))
		s.held.Finish()
	}

	for i := range 12 {
		turn(i)
	}

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	opened := watching.Next().Decode[change]("")

	if opened.Earlier == "" {
		t.Fatalf("the watch holds all %d turns, want fewer so older ones are paged", len(opened.Turns))
	}

	var older []string

	for before := opened.Earlier; before != ""; {
		page := s.Owner().Call("turns.list", params{"chat": s.chat, "before": before}).Decode[change]("")

		ids := make([]string, 0, len(page.Turns))
		for _, held := range page.Turns {
			ids = append(ids, held.ID)
		}

		older = append(ids, older...)
		before = page.Earlier
	}

	for i := 12; i < 15; i++ {
		turn(i)
	}

	latest := watching.Until(func(event *nytetest.JSON) bool {
		seen := event.Decode[change]("")
		last := seen.Turns[len(seen.Turns)-1]
		return last.ID == sent[len(sent)-1] && last.Answer != nil && !slices.ContainsFunc(seen.Runs, func(r run) bool { return r.EndedAt == "" })
	}).Decode[change]("")
	watching.Cancel()

	if latest.Earlier != opened.Earlier {
		t.Errorf("after three more turns the watch starts at %s, want %s, where it began, so the pages read before it still join it", latest.Earlier, opened.Earlier)
	}

	got := slices.Clone(older)
	for _, held := range latest.Turns {
		got = append(got, held.ID)
	}

	if !slices.Equal(got, sent) {
		t.Errorf("the pages and the watch hold %d turns, want every one of the %d sent once, in order", len(got), len(sent))
	}

	fresh := s.read(s.chat)

	if fresh.Earlier == opened.Earlier {
		t.Errorf("a fresh read starts at %s, where the long watch began, want the latest window", fresh.Earlier)
	}
}

func TestTheChatListGrowsWithTheLimitAskedFor(t *testing.T) {
	t.Parallel()

	s := start(t)

	for range 120 {
		s.create()
	}

	window := func(limit int) (int, bool) {
		watching := s.Owner().Watch("chats.watch", params{"limit": limit})
		defer watching.Cancel()
		seen := watching.Next().Decode[struct {
			Chats []row `json:"chats"`
			More  bool  `json:"more"`
		}]("")
		return len(seen.Chats), seen.More
	}

	if shown, more := window(100); shown != 100 || !more {
		t.Errorf("a watch for 100 shows %d chats with more %t, want 100 with more", shown, more)
	}

	if shown, more := window(150); shown != 120 || more {
		t.Errorf("a watch for 150 shows %d chats with more %t, want all 120 and no more", shown, more)
	}

	s.Owner().Watch("chats.watch", params{"limit": 1001}).End().AssertCode(api.CodeBadRequest)
}

func TestAToolCallCarriesItsSmallInput(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("change it", "steer")
	s.claims()
	s.held.Append(enginetest.ToolCall("small", "edit", params{"path": "a.txt", "old": "a", "new": "b"}), enginetest.ToolCall("big", "write", params{"path": "b.txt", "content": strings.Repeat("x", 4<<10)})).AssertOK()
	s.held.Respond("small", "edited")
	s.held.Respond("big", "written")
	s.held.Finish()

	steps := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]struct {
		Key   string         `json:"key"`
		Input map[string]any `json:"input"`
	}]("steps")

	inputs := map[string]map[string]any{}
	for _, step := range steps {
		inputs[step.Key] = step.Input
	}

	if small := inputs["call:small"]; small["new"] != "b" || small["path"] != "a.txt" {
		t.Errorf("the edit's step carries input %v, want its path, old and new", small)
	}

	if big, ok := inputs["call:big"]; !ok || big != nil {
		t.Errorf("the write's step carries input of %d keys, want none past 2 KB", len(big))
	}
}
