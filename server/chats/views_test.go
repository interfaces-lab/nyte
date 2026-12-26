package chats_test

import (
	"bytes"
	"fmt"
	"maps"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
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

func TestABranchNamesTheNewestTipOfTheEditsInsideIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	answers := func(text string) string {
		s.claims()
		tip := s.held.Reply(text)
		s.held.Finish()
		return tip
	}
	s.say("A", "")
	answers("done A")
	s.say("B", "")
	b := answers("done B")
	s.edit("B", "B again")
	bAgain := answers("done B again")
	s.edit("A", "A again")
	aAgain := answers("done A again")

	branches := func() (named [][2]string) {
		for _, turn := range s.Owner().Call("chats.read", params{"chat": s.chat}).Decode[[]branched]("turns") {
			named = append(named, [2]string{turn.Branch.Prev, turn.Branch.Next})
		}
		return named
	}
	if got, want := branches(), [][2]string{{bAgain, ""}}; !slices.Equal(got, want) {
		t.Errorf("after A was edited its turn leads to %q, want %q", got, want)
	}
	s.Owner().Call("chats.move", params{"chat": s.chat, "entry": b}).AssertOK()
	if got, want := branches(), [][2]string{{"", aAgain}, {"", bAgain}}; !slices.Equal(got, want) {
		t.Errorf("back on the first branch its turns lead to %q, want %q", got, want)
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

	for range 60 {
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

	if shown, more := window(55); shown != 55 || !more {
		t.Errorf("a watch for 55 shows %d chats with more %t, want 55 with more", shown, more)
	}

	if shown, more := window(70); shown != 60 || more {
		t.Errorf("a watch for 70 shows %d chats with more %t, want all 60 and no more", shown, more)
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

func TestACallAHarnessSavedUnderItsOwnNameReadsAsNytesTool(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("look around", "steer")
	s.claims()
	s.held.Append(
		enginetest.ToolCall("bash", "Bash", params{"command": "ls", "description": "List it"}),
		enginetest.ToolCall("read", "Read", params{"file_path": "/repo/a.ts", "limit": 20}),
		enginetest.ToolCall("task", "Task", params{"description": "Review", "prompt": "Review it all"}),
		enginetest.ToolCall("plan", "TodoWrite", params{"todos": []params{{"content": "Fix it", "status": "in_progress", "activeForm": "Fixing it"}}}),
		enginetest.ToolCall("nyte", "mcp__nyte__list", params{"path": "src"}),
		enginetest.ToolCall("patch", "apply_patch", params{"changes": []params{{"path": "/repo/a.ts", "diff": ""}}}),
	).AssertOK()
	for _, call := range []string{"bash", "read", "task", "plan", "nyte", "patch"} {
		s.held.Respond(call, "done")
	}
	s.held.Finish()

	type tool struct {
		Kind  string `json:"kind"`
		Title string `json:"title"`
	}
	type step struct {
		Key   string         `json:"key"`
		Name  string         `json:"name"`
		Label string         `json:"label"`
		Tool  *tool          `json:"tool"`
		Input map[string]any `json:"input"`
	}
	got := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]step]("steps")

	want := []step{
		{Key: "call:bash", Name: "shell", Label: "$ ls", Tool: &tool{"shell", "Shell"}, Input: map[string]any{"command": "ls", "description": "List it"}},
		{Key: "call:read", Name: "read", Label: "read /repo/a.ts", Tool: &tool{"read", "Read"}, Input: map[string]any{"path": "/repo/a.ts", "limit": 20.0}},
		{Key: "call:task", Name: "delegate", Label: "delegate: Review", Tool: &tool{"delegate", "Delegate"}, Input: map[string]any{"title": "Review", "task": "Review it all"}},
		{Key: "call:plan", Name: "update_plan", Label: `update_plan {"plan":[{"status":"in_progress","step":"Fix it"}]}`, Input: map[string]any{"plan": []any{map[string]any{"step": "Fix it", "status": "in_progress"}}}},
		{Key: "call:nyte", Name: "list", Label: "list src", Tool: &tool{"list", "List"}, Input: map[string]any{"path": "src"}},
		{Key: "call:patch", Name: "edit", Label: "edit /repo/a.ts", Tool: &tool{"edit", "Edit"}, Input: map[string]any{"path": "/repo/a.ts", "changes": []any{map[string]any{"path": "/repo/a.ts", "diff": ""}}}},
	}
	got = slices.DeleteFunc(got, func(each step) bool { return each.Name == "" })
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the harness's calls read as\n%+v\nwant\n%+v", got, want)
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

func TestAChatsChangesHoldEveryFileItsRunsWrote(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("untouched.txt", "the owner's\n")
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": repo.Dir}).AssertOK()

	type changes struct {
		Runs   []string `json:"runs"`
		Before string   `json:"before"`
		After  string   `json:"after"`
	}
	read := func() changes {
		return s.Owner().Call("chats.changes", params{"chat": s.chat}).Decode[changes]("")
	}
	if empty := read(); len(empty.Runs) != 0 || empty.Before != "" || empty.After != "" {
		t.Errorf("a chat that never ran changed %+v, want nothing", empty)
	}

	var runs []string
	turn := func(edits ...params) {
		s.say("go on", "steer")
		s.claims()
		runs = append(runs, s.held.ID)
		if len(edits) > 0 {
			s.held.Append(enginetest.ToolCall("edit", "edit", params{"path": "a.txt"})).AssertOK()
			s.held.Call("runs.result", params{"call": "edit", "text": "edited", "edits": edits}).AssertOK()
		}
		s.held.Finish()
	}
	a, b := filepath.Join(repo.Dir, "a.txt"), filepath.Join(repo.Dir, "b.txt")
	turn(params{"path": a, "old_text": "one\n", "new_text": "two\n"})
	turn(params{"path": b, "old_text": "b\n", "new_text": "b2\n"}, params{"path": a, "old_text": "two\n", "new_text": "three\n"})
	turn(params{"path": b, "old_text": "b2\n", "new_text": "b3\n"})
	turn()

	got := read()
	if !slices.Equal(got.Runs, runs) {
		t.Errorf("the chat's runs are %q, want %q", got.Runs, runs)
	}

	type changed struct {
		Path    string `json:"path"`
		Status  string `json:"status"`
		Added   int    `json:"added"`
		Removed int    `json:"removed"`
	}
	files := s.Owner().Call("git.changes", params{"folder": repo.Dir, "old": got.Before, "new": got.After}).Decode[[]changed]("files")
	if want := []changed{{"a.txt", "modified", 1, 1}, {"b.txt", "modified", 1, 1}}; !slices.Equal(files, want) {
		t.Errorf("the chat changed %+v, want %+v", files, want)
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

func busyTurn(t *testing.T) (*scene, string) {
	t.Helper()

	repo := gittest.New(t)
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": repo.Dir}).AssertOK()
	turn := s.say("fix the paging", "steer")
	s.claims()

	source := strings.Repeat("\tif err := c.store.Read(ctx, func(from *store.Snapshot) error { return nil }); err != nil {\n", 80)
	tests := strings.Repeat("ok  \tgithub.com/interfaces-lab/nyte/server/chats\t1.234s\n", 30)
	for i := range 30 {
		parts := []params{{"type": "thinking", "text": strings.Repeat("The page is cut where the steps pass 96 KB. ", 14)}}
		if i%5 == 0 {
			parts = append(parts, enginetest.Text("I'll read where the page is cut next."))
		}
		read, shell, edit := fmt.Sprintf("read%d", i), fmt.Sprintf("shell%d", i), fmt.Sprintf("edit%d", i)
		parts = append(parts,
			enginetest.ToolCall(read, "read", params{"path": filepath.Join(repo.Dir, fmt.Sprintf("chats/file%d.go", i))}),
			enginetest.ToolCall(shell, "shell", params{"command": "go test ./chats/... -count=1", "description": "Run the chats tests"}))
		if i%3 == 0 {
			parts = append(parts, enginetest.ToolCall(edit, "edit", params{"path": filepath.Join(repo.Dir, "a.txt"), "old": source[:300], "new": source[:400]}))
		}
		s.held.Append(parts...).AssertOK()
		s.held.Respond(read, source)
		if i == 7 {
			s.held.Call("runs.result", params{"call": shell, "text": "FAIL\n" + tests, "outcome": "error"}).AssertOK()
		} else {
			s.held.Respond(shell, tests)
		}
		if i%3 == 0 {
			s.held.Call("runs.result", params{"call": edit, "text": "edited", "edits": []params{
				{"path": filepath.Join(repo.Dir, "a.txt"), "old_text": source[:300], "new_text": source[:400]},
			}}).AssertOK()
		}
	}
	s.held.Reply("The page holds the turn now.")
	s.held.Finish()

	return s, turn
}

type workPage struct {
	Steps   []map[string]any `json:"steps"`
	Earlier string           `json:"earlier"`
}

func TestBriefWorkHoldsABusyTurnInOnePageWithoutWhatItsCallsDid(t *testing.T) {
	t.Parallel()

	s, turn := busyTurn(t)

	var full []map[string]any
	var pages, fullBytes int
	for before := ""; pages == 0 || before != ""; pages++ {
		read := params{"chat": s.chat, "turn": turn}
		if before != "" {
			read["before"] = before
		}
		answer := s.Owner().Call("work.list", read).JSON()
		fullBytes += len(answer.Raw(""))
		page := answer.Decode[workPage]("")
		full, before = append(page.Steps, full...), page.Earlier
	}

	answer := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn, "brief": true}).JSON()
	brief := answer.Decode[workPage]("")
	t.Logf("work.list of %d steps: %d bytes in %d pages; brief, %d bytes in one", len(full), fullBytes, pages, len(answer.Raw("")))

	if pages < 2 || brief.Earlier != "" {
		t.Fatalf("the turn took %d full pages and its brief page has earlier %q; want more than one full page and every step in the brief one", pages, brief.Earlier)
	}
	if len(brief.Steps) != len(full) {
		t.Fatalf("the brief page has %d steps, want the %d the full pages hold", len(brief.Steps), len(full))
	}

	var dropped []string
	for i, step := range full {
		want := maps.Clone(step)
		if step["kind"] == "tool" {
			for _, field := range []string{"text", "clipped", "edits", "more_edits", "images", "calls", "more_calls"} {
				if _, ok := want[field]; ok {
					dropped = append(dropped, field)
				}
				delete(want, field)
			}
		}
		if !reflect.DeepEqual(brief.Steps[i], want) {
			t.Errorf("brief step %d is %v, want %v", i, brief.Steps[i], want)
		}
	}
	for _, field := range []string{"text", "clipped", "edits"} {
		if !slices.Contains(dropped, field) {
			t.Errorf("no full step of the turn has %s, so the test shows nothing about leaving it out", field)
		}
	}

	again := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn, "brief": true, "before": full[40]["key"]}).Decode[workPage]("")
	if keys := len(again.Steps); keys != 40 || again.Earlier != "" || !reflect.DeepEqual(again.Steps, brief.Steps[:40]) {
		t.Errorf("a brief page before step 40 has %d steps and earlier %q, want the 40 steps before it as the first page had them", keys, again.Earlier)
	}
}

func TestATurnLongerThanTheChatReadsAtOnceCarriesTheStepsWorkListHas(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("go", "steer")
	s.claims()
	for i := range 140 {
		call := fmt.Sprintf("c%d", i)
		s.held.Append(enginetest.ToolCall(call, "read", params{"path": fmt.Sprintf("file%d.go", i)})).AssertOK()
		s.held.Respond(call, strings.Repeat("line\n", 200))
	}
	s.held.Reply("Read them all.")
	s.held.Finish()

	for _, brief := range []bool{false, true} {
		read := s.Owner().Call("chats.read", params{"chat": s.chat, "brief": brief}).JSON()
		listed := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn, "brief": brief}).JSON()

		if got, want := read.Raw("turns.0.steps"), listed.Raw("steps"); !bytes.Equal(got, want) {
			t.Errorf("brief %v: chats.read's turn carries %d bytes of steps, want work.list's %d", brief, len(got), len(want))
		}
		got := read.Decode[struct {
			Earlier string `json:"earlier_steps"`
		}]("turns.0").Earlier
		want := listed.Decode[struct {
			Earlier string `json:"earlier"`
		}]("").Earlier
		if got != want {
			t.Errorf("brief %v: chats.read's turn has earlier_steps %q, want work.list's earlier %q", brief, got, want)
		}
		if !brief && want == "" {
			t.Error("the full steps fit one page, so the test shows nothing about a turn with older steps")
		}
	}
}

func TestBriefWorkWatchCarriesARunningToolsInputButNotWhatItPrints(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("go", "steer")
	s.claims()

	brief := s.Owner().Watch("work.watch", params{"chat": s.chat, "turn": turn, "brief": true})

	type shown struct {
		ID    string         `json:"id"`
		Kind  string         `json:"kind"`
		Text  string         `json:"text"`
		Name  string         `json:"name"`
		Label string         `json:"label"`
		Input map[string]any `json:"input"`
	}
	items := func(j *nytetest.JSON) map[string]shown {
		event := j.Decode[struct {
			Live *struct {
				Items []shown `json:"items"`
			} `json:"live"`
		}]("")
		byID := map[string]shown{}
		if event.Live != nil {
			for _, item := range event.Live.Items {
				byID[item.ID] = item
			}
		}
		return byID
	}

	s.held.Call("runs.progress", params{"item": "c1", "kind": "tool", "name": "shell", "input": params{"command": "make test"}}).AssertOK()
	s.held.Progress("c1", "tool", "ok 3 tests\n")
	s.held.Progress("thought", "thinking", "Hmm.")
	s.held.Progress("said", "text", "Let me look.")

	live := items(brief.Until(func(j *nytetest.JSON) bool { return items(j)["said"].Text == "Let me look." }))
	if tool := live["c1"]; tool.Kind != "tool" || tool.Name != "shell" || tool.Label != "$ make test" || tool.Input["command"] != "make test" || tool.Text != "" {
		t.Errorf("a brief work.watch shows the running tool as %+v, want it named shell, labelled $ make test, with its input and without its output", tool)
	}
	if thought := live["thought"]; thought.Kind != "thinking" || thought.Text != "" {
		t.Errorf("a brief work.watch shows the thinking as %+v, want only its kind", thought)
	}

	s.held.Append(enginetest.Text("Let me look."), enginetest.ToolCall("c1", "shell", params{"command": "make test"})).AssertOK()
	s.held.Respond("c1", "ok 3 tests\n")
	landed := brief.Until(func(j *nytetest.JSON) bool {
		steps := j.Decode[[]step]("steps")
		return len(items(j)) == 0 && len(steps) == 2 && steps[1].Result != ""
	})
	landed.Equals("steps.1.key", "call:c1").
		Equals("steps.1.outcome", "ok").
		Equals("steps.1.input", params{"command": "make test"}).
		Missing("steps.1.text").
		Equals("steps.0.text", "Let me look.")
}

func TestToolDraftOutputCapsMemoryWhileKeepingExactTailAndOffset(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("run", "steer")
	s.claims()

	working := s.Owner().Watch("work.watch", params{"chat": s.chat, "turn": turn})
	working.Next()

	chunk := strings.Repeat("a", 4093) + "é"
	var all strings.Builder
	for range 6 {
		all.WriteString(chunk)
		s.held.Progress("c1", "tool", chunk)
	}
	whole := all.String()
	wantText := whole[len(whole)-(16<<10):]
	for len(wantText) > 0 && (wantText[0]&0xc0) == 0x80 {
		wantText = wantText[1:]
	}
	wantOffset := len(whole) - len(wantText)

	type liveTool struct {
		ID     string `json:"id"`
		Kind   string `json:"kind"`
		Offset int    `json:"offset"`
		Text   string `json:"text"`
	}
	type shown struct {
		Live *struct {
			Items []liveTool `json:"items"`
		} `json:"live"`
	}
	got := working.Until(func(j *nytetest.JSON) bool {
		live := j.Decode[shown]("").Live
		return live != nil && len(live.Items) == 1 && live.Items[0].Offset == wantOffset
	}).Decode[shown]("").Live.Items[0]

	if got.Text != wantText || got.Offset != wantOffset {
		t.Errorf("tool draft got offset %d len %d, want offset %d len %d", got.Offset, len(got.Text), wantOffset, len(wantText))
	}
}

func TestAWatchedTurnThatOutgrowsItsPageShowsWhatAFreshReadDoes(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("go", "steer")
	s.claims()
	turns := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	work := s.Owner().Watch("work.watch", params{"chat": s.chat, "turn": turn})

	landed := func(steps []step, call string) bool {
		return len(steps) > 0 && steps[len(steps)-1].Key == "call:"+call && steps[len(steps)-1].Result != ""
	}
	var earlier string
	for i := range 30 {
		call := fmt.Sprintf("c%d", i)
		s.held.Append(enginetest.Text(fmt.Sprintf("Reading part %d. %s", i, strings.Repeat("a", 2<<10))), enginetest.ToolCall(call, "read", params{"path": fmt.Sprintf("part%d.txt", i)})).AssertOK()
		s.held.Respond(call, strings.Repeat(fmt.Sprintf("line %d of part %d\n", i, i), 300))

		watched := turns.Until(func(j *nytetest.JSON) bool {
			return landed(j.Decode[[]step](fmt.Sprintf("turns.%d.steps", len(j.Decode[[]any]("turns"))-1)), call)
		})
		last := fmt.Sprintf("turns.%d", len(watched.Decode[[]any]("turns"))-1)
		read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON()
		if got, want := watched.Raw(last+".steps"), read.Raw(last+".steps"); !bytes.Equal(got, want) {
			t.Fatalf("after call %d turns.watch holds %d bytes of steps, want the %d chats.read has", i, len(got), len(want))
		}
		if got, want := watched.Raw(last+".earlier_steps"), read.Raw(last+".earlier_steps"); !bytes.Equal(got, want) {
			t.Fatalf("after call %d turns.watch says earlier_steps %s, want chats.read's %s", i, got, want)
		}

		followed := work.Until(func(j *nytetest.JSON) bool { return landed(j.Decode[[]step]("steps"), call) })
		listed := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).JSON()
		if got, want := followed.Raw("steps"), listed.Raw("steps"); !bytes.Equal(got, want) {
			t.Fatalf("after call %d work.watch holds %d bytes of steps, want the %d work.list has", i, len(got), len(want))
		}
		page := listed.Decode[workPage]("")
		if got := followed.Decode[workPage]("").Earlier; got != page.Earlier {
			t.Fatalf("after call %d work.watch says earlier %q, want work.list's %q", i, got, page.Earlier)
		}
		earlier = page.Earlier
	}
	if earlier == "" {
		t.Error("every step still fits one page, so the test shows nothing about a page that outgrows it")
	}
}

func TestEveryWatchShowsWhatAFreshReadDoesWhateverTheChatDoes(t *testing.T) {
	t.Parallel()

	s := play(t)
	other := s.create()

	type follower struct {
		name   string
		stream *nytetest.Stream
		read   func() *nytetest.JSON
		last   []byte
	}
	var following []*follower
	follow := func(name, method string, watched params, read string) {
		following = append(following, &follower{name: name, stream: s.Owner().Watch(method, watched), read: func() *nytetest.JSON { return s.Owner().Call(read, watched).JSON() }})
	}
	follow("the list", "chats.watch", params{}, "chats.list")
	follow("the chat", "turns.watch", params{"chat": s.chat}, "chats.read")
	follow("the chat, brief", "turns.watch", params{"chat": s.chat, "brief": true}, "chats.read")

	var first, second string
	do := func(what string, change func()) {
		t.Helper()
		change()
		for _, f := range following {
			want := f.read().Raw("")
			for !bytes.Equal(f.last, want) {
				t.Logf("after %s, waiting for %s to show\n%s\nit shows\n%s", what, f.name, want, f.last)
				f.last = f.stream.Next().Raw("")
			}
		}
	}
	uses := func(call string) {
		s.held.Call("runs.append", params{"id": newID("entry"), "parts": []params{enginetest.Text("Looking."), called(call, "read")}, "usage": params{"input": 900, "output": 30}}).AssertOK()
	}

	do("a message", func() { first = s.say("first", "") })
	do("a claim", func() { s.claims() })
	do("text on its way", func() { s.held.Progress("said", "text", "Loo") })
	do("a call", func() { uses("c1") })
	do("a watch of its work", func() { follow("its work", "work.watch", params{"chat": s.chat, "turn": first}, "work.list") })
	do("a failed result", func() {
		s.held.Call("runs.result", params{"call": "c1", "text": "no such file", "outcome": "error"}).AssertOK()
	})
	do("another call", func() { uses("c2") })
	do("a result that wrote a file", func() {
		s.held.Call("runs.result", params{"call": "c2", "text": "wrote it", "edits": []params{{"path": "/tmp/a.txt", "new_text": "one\ntwo\n"}}}).AssertOK()
	})
	do("a steer that waits", func() { second = s.say("and this", "steer") })
	do("the steer landing", func() { s.held.Call("runs.take", params{"after": first}).AssertOK() })
	do("a message queued", func() { s.say("later", "queue") })
	do("another chat moving", func() { s.send(other, "elsewhere", "") })
	do("three steps", func() {
		for _, call := range []string{"c3", "c4", "c5"} {
			uses(call)
			s.held.Respond(call, strings.Repeat("output\n", 900))
		}
	})
	do("a compaction", func() { s.held.Call("runs.compact", params{"id": newID("entry"), "text": "So far."}).AssertOK() })
	do("a response that took no tokens", func() {
		s.held.Call("runs.append", params{"id": newID("entry"), "parts": []params{enginetest.Text("More.")}, "usage": params{"input": 0, "output": 0}}).AssertOK()
	})
	do("an answer", func() { s.held.Reply("Done.") })
	do("the run ending, which starts the queued message", func() { s.held.Finish() })
	do("a stop", func() {
		s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.read(s.chat).Runs[len(s.read(s.chat).Runs)-1].ID}).AssertOK()
	})
	do("a new title", func() { s.Owner().Call("chats.update", params{"chat": s.chat, "title": "Renamed"}).AssertOK() })
	do("a run that goes on and adds nothing", func() {
		s.engine.Continue(s.chat, s.read(s.chat).Head).Finish()
	})
	do("reading it", func() { s.Owner().Call("chats.mark_read", params{"chat": s.chat}).AssertOK() })
	following = following[:3]
	do("an edit", func() {
		s.Owner().Call("chats.edit", params{"chat": s.chat, "id": newID("entry"), "entry": second, "text": "instead"}).AssertOK()
	})
	do("archiving the other chat", func() { s.Owner().Call("chats.archive", params{"chat": other, "archived": true}).AssertOK() })
}

func TestTheContextIsForgottenAsFarBackInAWatchAsInARead(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	watch := s.Owner().Watch("turns.watch", params{"chat": s.chat, "brief": true})
	s.held.Call("runs.append", params{"id": newID("entry"), "parts": []params{enginetest.Text("One.")}, "usage": params{"input": 900, "output": 30}}).AssertOK()

	for i := range 66 {
		s.held.Reply(fmt.Sprintf("step %d", i))
		read := s.Owner().Call("chats.read", params{"chat": s.chat, "brief": true}).JSON()
		watched := watch.Until(func(shown *nytetest.JSON) bool { return shown.String("head") == read.String("head") })
		if got, want := watched.Raw("chat"), read.Raw("chat"); !bytes.Equal(got, want) {
			t.Fatalf("%d entries after the response that gave the context, the watch shows %s, want %s", i+1, got, want)
		}
	}
}

func TestEachWatchOfAChatKeepsTheTurnItBeganAt(t *testing.T) {
	t.Parallel()

	s := play(t)
	var turns []string
	add := func(count int) {
		for range count {
			turns = append(turns, s.say("go", ""))
			s.claims()
			s.held.Finish()
		}
	}
	last := func(watch *nytetest.Stream) change {
		return watch.Until(func(shown *nytetest.JSON) bool {
			now := shown.Decode[change]("")
			return now.Turns[len(now.Turns)-1].ID == turns[len(turns)-1]
		}).Decode[change]("")
	}

	add(1)
	first := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	last(first)
	add(24)
	second := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	if got := last(second).Turns[0].ID; got != turns[5] {
		t.Fatalf("the second watch began at %s, want the 20th turn from the end, %s", got, turns[5])
	}
	add(16)

	if got := last(first).Turns; len(got) != 20 {
		t.Errorf("past 40 turns the first watch shows %d, want a new page of 20", len(got))
	}
	if got := last(second).Turns; got[0].ID != turns[5] || len(got) != 36 {
		t.Errorf("the second watch shows %d turns from %s, want 36 from where it began, %s", len(got), got[0].ID, turns[5])
	}
}

func TestAPinnedChatPastThePageComesToItWhenItsAgentGoesOn(t *testing.T) {
	t.Parallel()

	s := start(t)
	oldest := s.create()
	s.send(oldest, "go", "")
	held := s.engine.Claim()
	s.Owner().Call("chats.update", params{"chat": oldest, "pinned": true}).AssertOK()
	for range 50 {
		s.Owner().Call("chats.update", params{"chat": s.create(), "pinned": true, "title": "Newer"}).AssertOK()
	}

	watch := s.Owner().Watch("chats.watch", params{})
	watch.Next()
	held.Reply("Going on.")
	shown := watch.Until(func(list *nytetest.JSON) bool { return list.Decode[[]row]("chats")[0].ID == oldest })

	if pinned := shown.Decode[[]row]("pinned"); pinned[0].ID != oldest {
		t.Errorf("the chat that moved is first in the list, and the first of the pinned is %s, want %s", pinned[0].ID, oldest)
	}
}
