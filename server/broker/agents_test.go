package broker_test

import (
	"database/sql"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func (c *turn) uses(tool string, input params) *nytetest.Stream {
	c.t.Helper()
	call := nytetest.NewID("call")
	c.makes(enginetest.ToolCall(call, tool, input))
	return c.callTool(call)
}

func (c *turn) used(tool string, input params) message {
	c.t.Helper()
	return c.uses(tool, input).End().Decode[message]("entry.message")
}

var startedIn = regexp.MustCompile(`chat_[0-9a-f-]{36}`)

func (c *turn) delegates(task string) (string, *turn) {
	c.t.Helper()
	started := c.used("delegate", params{"task": task, "background": true})
	child := startedIn.FindString(started.text())
	if started.Outcome != "ok" || child == "" {
		c.t.Fatalf("delegate answered %q (%s), want the subagent's chat", started.text(), started.Outcome)
	}
	return child, c.next()
}

func reportsFrom(read chatRead, child string) []string {
	var out []string
	for _, waiting := range read.Inbox {
		if waiting.From == child {
			out = append(out, waiting.Text)
		}
	}
	return out
}

func TestSendGivesASubagentMoreWorkAndAwaitTakesItsReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, first := parent.delegates("look around")
	first.Reply("found three files")
	first.Finish()

	sent := parent.used("send", params{"chat": child, "text": "now read the second one"})
	if sent.Outcome != "ok" {
		t.Fatalf("send answered %q (%s), want ok", sent.text(), sent.Outcome)
	}

	r.owner.Call("work.list", params{"chat": parent.Chat, "turn": parent.read().Turns[0].ID}).JSON().Equals("steps.0.child", child)
	second := r.next()
	if second.Chat != child {
		t.Fatalf("the run after send is in %s, want the subagent's chat %s", second.Chat, child)
	}

	awaited := parent.uses("await", params{"chat": child})
	second.Reply("the second one is the config")
	second.Finish()

	if got := awaited.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != "the second one is the config" {
		t.Errorf("await answered %q (%s), want the second run's report", got.text(), got.Outcome)
	}
	if got := reportsFrom(parent.read(), child); len(got) != 1 || got[0] != "found three files" {
		t.Errorf("the parent's inbox holds the reports %q, want only the first: the one await took doesn't arrive again", got)
	}
}

func TestWhatAnAgentSendsItsSubagentSaysWhoSentIt(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", params{"model": params{"provider": "acme", "id": "first"}})
	child, _ := parent.delegates("look around")
	parent.used("send", params{"chat": child, "text": "and the tests"})
	r.owner.Call("chats.send", params{"chat": child, "id": nytetest.NewID("entry"), "text": "and the docs"}).AssertOK()

	r.owner.Call("chats.read", params{"chat": child}).JSON().
		Equals("turns.0.sent_by.chat", parent.Chat).
		Equals("turns.0.sent_by.model.id", "first").
		Equals("inbox.0.sent_by.chat", parent.Chat).
		Equals("inbox.0.sent_by.model.id", "first").
		Missing("inbox.1.sent_by")
}

func TestAnAwaitThatTimesOutLeavesTheReportToArriveAsAMessage(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, busy := parent.delegates("take your time")

	waited := parent.used("await", params{"chat": child, "timeout": 1})
	if waited.Outcome != "ok" || !strings.Contains(waited.text(), "still working") {
		t.Errorf("await answered %q (%s), want ok saying it is still working", waited.text(), waited.Outcome)
	}

	busy.Reply("done at last")
	busy.Finish()
	if got := reportsFrom(parent.read(), child); len(got) != 1 || got[0] != "done at last" {
		t.Errorf("the parent's inbox holds the reports %q, want the report that arrived after the await gave up", got)
	}
}

func TestStopEndsASubagentsRunWithoutAReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, _ := parent.delegates("run forever")

	stopped := parent.used("stop", params{"chat": child})
	if stopped.Outcome != "ok" {
		t.Fatalf("stop answered %q (%s), want ok", stopped.text(), stopped.Outcome)
	}

	read := r.owner.Call("chats.read", params{"chat": child}).Decode[chatRead]("")
	if last := read.Runs[len(read.Runs)-1]; last.Status != "stopped" {
		t.Errorf("the subagent's run is %s once stop answered, want stopped", last.Status)
	}
	if got := reportsFrom(parent.read(), child); len(got) != 0 {
		t.Errorf("the parent's inbox holds the reports %q from a subagent it stopped, want none", got)
	}
}

func TestReadAgentShowsTheSubagentsTranscript(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, busy := parent.delegates("count the files")
	busy.Reply("there are 42 files")

	got := parent.used("read_agent", params{"chat": child})
	if got.Outcome != "ok" || !strings.Contains(got.text(), "count the files") || !strings.Contains(got.text(), "there are 42 files") {
		t.Errorf("read_agent answered %q (%s), want the task and what the subagent said", got.text(), got.Outcome)
	}
}

func TestAChatReachesOnlyTheSubagentsItStarted(t *testing.T) {
	t.Parallel()

	r := connect(t)
	stranger := r.start("someone else", nil)
	parent := r.start("go", nil)

	for _, tool := range []string{"send", "await", "read_agent", "stop"} {
		input := params{"chat": stranger.Chat}
		if tool == "send" {
			input["text"] = "hi"
		}
		if got := parent.used(tool, input); got.Outcome != "error" || !strings.Contains(got.text(), "isn't a subagent") {
			t.Errorf("%s on another chat answered %q (%s), want an error saying it isn't a subagent of this chat", tool, got.text(), got.Outcome)
		}
	}
}

func TestStoppingTheRunThatSentWorkLeavesTheSubagentWorking(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go", nil)
	child, busy := first.delegates("look around")
	busy.Finish()
	first.Finish()

	r.owner.Call("chats.send", params{"chat": first.Chat, "id": nytetest.NewID("entry"), "text": "again"}).AssertOK()
	later := r.next()
	later.used("send", params{"chat": child, "text": "keep going"})
	r.next()
	r.owner.Call("runs.stop", params{"chat": later.Chat, "run": later.ID}).AssertOK()

	read := r.owner.Call("chats.read", params{"chat": child}).Decode[chatRead]("")
	if last := read.Runs[len(read.Runs)-1]; last.Status != "running" {
		t.Errorf("the subagent's run is %s once the run that sent it work stopped, want running", last.Status)
	}
}

func TestAwaitMovesTheChildToTheForegroundOnItsOpenWatch(t *testing.T) {
	t.Parallel()

	parent := connect(t).start("go", nil)
	child, busy := parent.delegates("look around")
	following := parent.owner.Watch("turns.watch", params{"chat": child})
	following.Next().Equals("chat.parent.background", true)

	awaited := parent.uses("await", params{"chat": child, "timeout": 60})
	following.Until(func(j *nytetest.JSON) bool { return !j.Decode[link]("chat.parent").Background }).Equals("chat.parent.chat", parent.Chat)
	busy.Reply("done")
	busy.Finish()
	awaited.End().JSON().Equals("entry.message.outcome", "ok").Equals("entry.message.parts.0.text", "done")
}

type awaitedRun struct {
	ID      string `json:"id"`
	Waiting *struct {
		On    string `json:"on"`
		Chat  string `json:"chat"`
		Title string `json:"title"`
	} `json:"waiting"`
}

func waitingOn(j *nytetest.JSON, run string) string {
	for _, shown := range j.Decode[[]awaitedRun]("runs") {
		if shown.ID == run && shown.Waiting != nil && shown.Waiting.On == "subagent" {
			return shown.Waiting.Chat + " " + shown.Waiting.Title
		}
	}
	return ""
}

func childOf(j *nytetest.JSON, key string) string {
	for _, shown := range j.Decode[[]struct {
		Key    string `json:"key"`
		Child  string `json:"child"`
		Result string `json:"result"`
	}]("steps") {
		if shown.Key == key && shown.Result == "" {
			return shown.Child
		}
	}
	return ""
}

func TestABlockingDelegateLinksItsSubagentWhileItWorksAndItsRunWaitsOnIt(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	following := r.owner.Watch("turns.watch", params{"chat": parent.Chat})
	working := r.owner.Watch("work.watch", params{"chat": parent.Chat, "turn": following.Next().String("turns.0.id")})

	call := nytetest.NewID("call")
	parent.makes(enginetest.ToolCall(call, "delegate", params{"task": "count the files"}))
	delegated := parent.callTool(call)
	child := r.next()
	title := r.owner.Call("chats.read", params{"chat": child.Chat}).String("chat.title")

	working.Until(func(j *nytetest.JSON) bool { return childOf(j, "call:"+call) == child.Chat })
	following.Until(func(j *nytetest.JSON) bool { return waitingOn(j, parent.ID) == child.Chat+" "+title })

	child.Reply("there are 42 files")
	child.Finish()
	delegated.End().JSON().Equals("entry.message.outcome", "ok")
	following.Until(func(j *nytetest.JSON) bool { return waitingOn(j, parent.ID) == "" })
	r.owner.Call("work.list", params{"chat": parent.Chat, "turn": parent.read().Turns[0].ID}).JSON().Equals("steps.0.child", child.Chat)
}

func TestAwaitLinksItsSubagentWhileItWaitsAndTheRunSaysSo(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	child, busy := parent.delegates("look around")
	following := r.owner.Watch("turns.watch", params{"chat": parent.Chat})
	working := r.owner.Watch("work.watch", params{"chat": parent.Chat, "turn": following.Next().String("turns.0.id")})

	call := nytetest.NewID("call")
	parent.makes(enginetest.ToolCall(call, "await", params{"chat": child}))
	awaited := parent.callTool(call)
	working.Until(func(j *nytetest.JSON) bool { return childOf(j, "call:"+call) == child })
	following.Until(func(j *nytetest.JSON) bool { return strings.HasPrefix(waitingOn(j, parent.ID), child+" ") })

	busy.Reply("done looking")
	busy.Finish()
	awaited.End().JSON().Equals("entry.message.parts.0.text", "done looking")
	following.Until(func(j *nytetest.JSON) bool { return waitingOn(j, parent.ID) == "" })
}

func TestADelegateNamesItsSubagentByItsTitleOrTheTasksFirstLine(t *testing.T) {
	t.Parallel()

	line := strings.Repeat("abcdefghi ", 10)
	cases := []struct {
		name  string
		input params
		title string
		label string
	}{
		{name: "by its title", input: params{"task": line + "\nand the rest", "title": "Reconnect backoff"}, title: "Reconnect backoff", label: "delegate: Reconnect backoff"},
		{name: "by the task's first line, cut to 60 runes", input: params{"task": line + "\nand the rest"}, title: strings.TrimSpace(line[:60]) + "…", label: "delegate: " + line},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent, _, child := delegating(t, nil, c.input)

			child.owner.Call("chats.read", params{"chat": child.Chat}).JSON().Equals("chat.title", c.title)
			parent.owner.Call("work.list", params{"chat": parent.Chat, "turn": parent.read().Turns[0].ID}).JSON().
				Equals("steps.0.label", c.label).
				Equals("steps.0.child", child.Chat)
		})
	}
}

func TestAWorkingSubagentsRowSaysWhatItIsDoing(t *testing.T) {
	t.Parallel()

	type activity struct {
		Kind  string `json:"kind"`
		Name  string `json:"name"`
		Label string `json:"label"`
		Tool  struct {
			Kind string `json:"kind"`
		} `json:"tool"`
		Input struct {
			Path string `json:"path"`
		} `json:"input"`
	}
	type agentRow struct {
		ID       string    `json:"id"`
		Activity *activity `json:"activity"`
	}

	r := connect(t)
	parent := r.start("go", nil)
	child, working := parent.delegates("look around")
	watching := r.owner.Watch("chats.watch", params{})
	does := func(kind string) activity {
		t.Helper()
		var seen activity
		watching.Until(func(j *nytetest.JSON) bool {
			for _, row := range j.Decode[[]agentRow]("chats") {
				if row.ID == child && row.Activity != nil && row.Activity.Kind == kind {
					seen = *row.Activity
					return true
				}
			}
			return false
		})
		return seen
	}

	working.makes(enginetest.ToolCall("r1", "read", params{"path": "notes.txt"}))
	if got := does("tool"); got.Name != "read" || got.Label != "read notes.txt" || got.Tool.Kind != "read" || got.Input.Path != "notes.txt" {
		t.Errorf("the row of a subagent with a read call open says %+v, want the call by its name, label, tool and input", got)
	}

	working.Respond("r1", "the notes")
	working.Progress("m1", "thinking", "what do they say")
	does("thinking")
	working.Progress("m2", "text", "They say")
	does("writing")

	working.Reply("They say hello.")
	working.Finish()
	r.owner.Call("chats.list", params{"parent": parent.Chat}).JSON().Equals("chats.0.id", child).Missing("chats.0.activity")
}

var reachingChats = []string{"delegate", "send", "await", "read_agent", "stop", "thread_start", "thread_list"}

func TestASubagentStartsNoAgents(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	for _, name := range reachingChats {
		if offered := parent.offered(); !slices.Contains(offered, name) {
			t.Errorf("a chat the owner started is offered %q, want it to hold %s", offered, name)
		}
	}
	child, working := parent.delegates("split it up")

	offered := working.offered()
	for _, name := range reachingChats {
		if slices.Contains(offered, name) {
			t.Errorf("subagent %s is offered %q, which holds %s", child, offered, name)
		}
	}
	for _, name := range reachingChats {
		if refused := working.used(name, params{"task": "take the first half", "prompt": "elsewhere", "chat": child}); refused.Outcome != "error" || !strings.Contains(refused.text(), name) {
			t.Errorf("subagent %s's %s call answered %q (%s), want an error naming it", child, name, refused.text(), refused.Outcome)
		}
	}
}

func TestASubagentInItsOwnWorktreeLeavesTheSharedFolderAlone(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("a.txt", "shared\n")
	repo.Commit("first")
	parent := connect(t).start("go", params{"folder": repo.Dir})

	started := parent.used("delegate", params{"task": "change a.txt", "background": true, "worktree": true})
	child := startedIn.FindString(started.text())
	branch := "nyte/" + child[len(child)-8:]
	if started.Outcome != "ok" || !strings.Contains(started.text(), "on the branch "+branch) {
		t.Fatalf("delegate answered %q (%s), want the subagent's branch %s", started.text(), started.Outcome, branch)
	}

	agent := parent.next()
	if edited := agent.used("edit", params{"path": "a.txt", "old": "shared", "new": "changed"}); edited.Outcome != "ok" {
		t.Fatalf("the subagent's edit answered %q (%s)", edited.text(), edited.Outcome)
	}
	if held, err := os.ReadFile(filepath.Join(repo.Dir, "a.txt")); err != nil || string(held) != "shared\n" {
		t.Errorf("the shared folder's a.txt holds %q (%v), want it untouched", held, err)
	}
	listed := string(repo.Git("worktree", "list", "--porcelain"))
	_, folder, _ := strings.Cut(listed[strings.LastIndex(listed, "worktree "):], " ")
	folder, _, _ = strings.Cut(folder, "\n")
	if held, err := os.ReadFile(filepath.Join(folder, "a.txt")); err != nil || string(held) != "changed\n" || !strings.Contains(listed, "refs/heads/"+branch) {
		t.Errorf("the worktree %s holds %q (%v) in\n%s", folder, held, err, listed)
	}
}

func TestARefusedModelLeavesNoWorktreeBehind(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("a.txt", "shared\n")
	repo.Commit("first")
	s := connect(t)
	s.publishCatalog()
	parent := s.start("go", params{"folder": repo.Dir})
	if refused := parent.used("delegate", params{"task": "change a.txt", "worktree": true, "model": params{"provider": "antigravity", "id": "nothing"}}); refused.Outcome != "error" {
		t.Fatalf("delegate answered %q (%s), want an error", refused.text(), refused.Outcome)
	}
	if branches := strings.TrimSpace(string(repo.Git("branch", "--list", "nyte/*"))); branches != "" {
		t.Errorf("the refused call left %q behind", branches)
	}
}

func TestAWorktreeOutsideARepositoryIsRefused(t *testing.T) {
	t.Parallel()

	parent := connect(t).start("go", params{"folder": realTempDir(t)})
	if refused := parent.used("delegate", params{"task": "look around", "worktree": true}); refused.Outcome != "error" {
		t.Errorf("delegate answered %q (%s), want an error", refused.text(), refused.Outcome)
	}
}

func TestASubagentItsParentWaitsForGoesOnAfterARestart(t *testing.T) {
	t.Parallel()

	_, _, child := delegating(t, nil, params{"task": "look around"})
	child.app.Restart()

	seen := child.owner.Call("chats.read", params{"chat": child.Chat}).JSON()
	seen.Equals("runs.0.status", "queued")
}

func TestACrashSendsTheReportOfASubagentItsParentWaitedForAsAMessage(t *testing.T) {
	t.Parallel()

	parent, _, child := delegating(t, nil, params{"task": "look around"})

	// The store as a crash leaves it: nothing saved that the wait was cut off.
	path := filepath.Join(parent.app.Home(), "nyte.db")
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), "VACUUM INTO ?", path+".crashed"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	parent.app.Close()
	if err := os.Rename(path+".crashed", path); err != nil {
		t.Fatal(err)
	}
	parent.app.Restart()

	engine := enginetest.New(parent.app)
	engine.Claim().Equals("run.id", parent.ID)
	again := engine.Claim()
	again.Equals("run.id", child.ID)
	again.Reply("found it")
	again.Finish()

	parent.owner.Call("chats.read", params{"chat": parent.Chat}).JSON().Count("inbox", 1).Equals("inbox.0.from", child.Chat).Equals("inbox.0.text", "found it")
}
