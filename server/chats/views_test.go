package chats_test

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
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

func TestStepsSayWhenTheirWorkStreamedAndWhenACallsResultLanded(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("look", "steer")
	s.claims()

	before := time.Now()
	s.held.Progress("thought", "thinking", "Hm")
	s.held.Progress("thought", "thinking", "m.")
	s.held.Progress("said", "text", "Let me look.")
	streamed := time.Now()

	s.held.Append(params{"type": "thinking", "text": "Hmm."}, enginetest.Text("Let me look."), enginetest.ToolCall("look", "read", params{"path": "a.txt"})).AssertOK()
	s.held.Respond("look", "a")
	s.held.Append(params{"type": "thinking", "text": "Not streamed."}, enginetest.Text("Done.")).AssertOK()
	s.held.Finish()

	type timed struct {
		Key       string    `json:"key"`
		Kind      string    `json:"kind"`
		Text      string    `json:"text"`
		Result    string    `json:"result"`
		CreatedAt time.Time `json:"created_at"`
		StartedAt time.Time `json:"started_at"`
		EndedAt   time.Time `json:"ended_at"`
	}

	steps := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]timed]("steps")
	byText := map[string]timed{}
	for _, step := range steps {
		byText[step.Kind+":"+step.Text] = step
	}

	for _, key := range []string{"thinking:Hmm.", "text:Let me look."} {
		step := byText[key]
		if step.StartedAt.Before(before) || step.EndedAt.Before(step.StartedAt) || streamed.Before(step.EndedAt) || step.CreatedAt.Before(step.EndedAt) {
			t.Errorf("the %s step streamed from %v to %v and was saved at %v; want it within the progress sent from %v to %v, before it was saved", key, step.StartedAt, step.EndedAt, step.CreatedAt, before, streamed)
		}
	}

	if quiet := byText["thinking:Not streamed."]; !quiet.StartedAt.IsZero() || !quiet.EndedAt.IsZero() {
		t.Errorf("a thinking step that never streamed says it streamed from %v to %v; want neither", quiet.StartedAt, quiet.EndedAt)
	}

	at := slices.IndexFunc(steps, func(step timed) bool { return step.Key == "call:look" })
	if at < 0 {
		t.Fatal("the turn has no step for the read")
	}

	call := steps[at]
	result := s.Owner().Call("entries.read", params{"chat": s.chat, "entry": call.Result}).Decode[time.Time]("entry.created_at")

	if !call.EndedAt.Equal(result) || call.EndedAt.Before(call.CreatedAt) {
		t.Errorf("the read was called at %v and says it ended at %v; want the time its result was saved, %v", call.CreatedAt, call.EndedAt, result)
	}
}

func TestAnEditsStepNamesTheBlobsGitBlobReadsBack(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": repo.Dir}).AssertOK()

	turn := s.say("change it", "steer")
	s.claims()
	s.held.Append(enginetest.ToolCall("edit", "edit", params{"path": "a.txt"})).AssertOK()
	s.held.Call("runs.result", params{"call": "edit", "text": "edited", "edits": []params{
		{"path": filepath.Join(repo.Dir, "a.txt"), "old_text": "one\n", "new_text": "two\n"},
		{"path": filepath.Join(repo.Dir, "b.txt"), "new_text": "new\n"},
	}}).AssertOK()
	s.held.Finish()

	type edit struct {
		Path   string `json:"path"`
		Status string `json:"status"`
		Old    string `json:"old"`
		New    string `json:"new"`
	}

	type edited struct {
		Key   string `json:"key"`
		Edits []edit `json:"edits"`
	}

	steps := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]edited]("steps")

	at := slices.IndexFunc(steps, func(step edited) bool { return step.Key == "call:edit" })
	if at < 0 || len(steps[at].Edits) != 2 {
		t.Fatalf("the turn's steps are %+v; want the edit's step with both files", steps)
	}

	blob := func(id string) string {
		return s.Owner().Call("git.blob", params{"folder": repo.Dir, "id": id}).Decode[string]("blob.text")
	}

	changed, added := steps[at].Edits[0], steps[at].Edits[1]
	if got := []string{blob(changed.Old), blob(changed.New)}; !slices.Equal(got, []string{"one\n", "two\n"}) {
		t.Errorf("git.blob reads the changed file's old and new as %q; want what the edit replaced and wrote", got)
	}

	if added.Status != "added" || added.Old != "" || blob(added.New) != "new\n" {
		t.Errorf("the added file shows as %+v; want added, with no old and a new that reads back as written", added)
	}

	repo.Write("copy.txt", "one\n")
	if want := strings.TrimSpace(string(repo.Git("hash-object", "copy.txt"))); changed.Old != want {
		t.Errorf("the edit names its old content %s; want git's id for it, %s", changed.Old, want)
	}
}

type marked struct {
	ID   string `json:"id"`
	Run  string `json:"run"`
	Text string `json:"text"`
	Work struct {
		Compacted bool `json:"compacted"`
	} `json:"work"`
	Answer *struct {
		ID string `json:"id"`
	} `json:"answer"`
}

func TestACompactionTheOwnerAskedForIsATurnOfItsOwn(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("first", "steer")
	s.claims()
	s.call("c1")
	s.held.Respond("c1", "contents")
	answer := s.held.Reply("an answer")
	s.held.Finish()
	answered := s.held.ID

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next().Missing("live")

	summary := newID("entry")
	compacting := s.Owner().Watch("chats.compact", params{"chat": s.chat, "id": summary})

	watching.Next().
		Equals("live.items", []params{{"id": summary, "kind": "compaction", "text": ""}}).
		Count("turns", 1).
		Equals("turns.0.answer.id", answer)

	s.claims()
	summarized := s.held.ID
	s.held.Call("runs.compact", params{"id": summary, "text": "what came before"}).AssertOK()

	landed := watching.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]marked]("turns")) == 2 })
	landed.Missing("live")
	s.held.Finish()
	compacting.End().AssertOK()

	holds := func(turns []marked) {
		t.Helper()

		if before := turns[0]; before.ID != first || before.Run != answered || before.Answer == nil || before.Answer.ID != answer || before.Work.Compacted {
			t.Errorf("the turn before the compaction is %+v, want it as it was: %s of run %s with answer %s", before, first, answered, answer)
		}

		if marker := turns[1]; marker.ID != summary || marker.Run != summarized || marker.Text != "" || marker.Answer != nil || !marker.Work.Compacted {
			t.Errorf("the compaction's turn is %+v, want %s of run %s with no text or answer, compacted", marker, summary, summarized)
		}
	}
	holds(landed.Decode[[]marked]("turns"))

	kinds := func(turn string) []string {
		t.Helper()

		var kinds []string
		for _, done := range s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]step]("steps") {
			kinds = append(kinds, done.Kind+" "+done.Text)
		}

		return kinds
	}

	if got, want := kinds(first), []string{"tool contents", "text an answer"}; !slices.Equal(got, want) {
		t.Errorf("the work of the turn before the compaction is %q, want %q, without the compaction", got, want)
	}

	s.say("second", "steer")
	s.claims()
	s.held.Reply("another answer")
	s.held.Finish()

	read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Count("turns", 3)
	holds(read.Decode[[]marked]("turns")[:2])

	if got, want := kinds(summary), []string{"compaction what came before"}; !slices.Equal(got, want) {
		t.Errorf("the work of the compaction's turn is %q, want %q, its summary alone", got, want)
	}

	s.Owner().Call("turns.list", params{"chat": s.chat, "before": summary}).JSON().Count("turns", 1).Equals("turns.0.id", first)
}

func TestACompactionInTheMiddleOfARunStaysInItsTurn(t *testing.T) {
	t.Parallel()

	s := play(t)
	message := s.say("look", "steer")
	s.claims()
	s.call("c1")
	s.held.Respond("c1", "contents")

	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next().Missing("live")

	s.held.Progress("summarizing", "compaction", "")
	watching.Next().Equals("live.items", []params{{"id": "summarizing", "kind": "compaction", "text": ""}})

	summary := newID("entry")
	s.held.Call("runs.compact", params{"id": summary, "text": "what came before"}).AssertOK()
	watching.Next().Missing("live")

	answer := s.held.Reply("an answer")
	s.held.Finish()

	turns := s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[[]marked]("turns")
	if len(turns) != 1 || turns[0].ID != message || !turns[0].Work.Compacted || turns[0].Answer == nil || turns[0].Answer.ID != answer {
		t.Fatalf("the chat has turns %+v, want the one message's turn, compacted, with the answer written after the compaction", turns)
	}

	var kinds []string
	for _, done := range s.Owner().Call("work.list", params{"chat": s.chat, "turn": message}).Decode[[]step]("steps") {
		kinds = append(kinds, done.Kind)
	}

	if want := []string{"tool", "compaction", "text"}; !slices.Equal(kinds, want) {
		t.Errorf("the turn's steps are %q, want %q, the compaction where the run saved it", kinds, want)
	}
}

func TestAQuotaFailureSaysWhenItResets(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("hello", "steer")
	s.claims()

	s.held.Call("runs.finish", params{"error": "rate limited", "failure": "rate_limit", "resets_at": "2031-01-02T03:04:05Z"}).AssertCode(api.CodeBadRequest)
	s.held.Call("runs.finish", params{"error": "the usage limit has been reached", "failure": "quota", "resets_at": "2031-01-02T03:04:05Z"}).AssertOK()

	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().
		Equals("runs.0.failure", "quota").
		Equals("runs.0.resets_at", "2031-01-02T03:04:05Z")

	s.say("again", "steer")
	s.claims()
	s.held.Call("runs.finish", params{"error": "the usage limit has been reached", "failure": "quota"}).AssertOK()

	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Equals("runs.1.failure", "quota").Missing("runs.1.resets_at")
}
