package broker_test

import (
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type params = nytetest.Params

type run struct {
	ID string `json:"id"`

	Status string `json:"status"`
}

type message struct {
	Role  string `json:"role"`
	Parts []struct {
		Text string `json:"text"`
	} `json:"parts"`
	Call    string `json:"call"`
	Name    string `json:"name"`
	Outcome string `json:"outcome"`
	From    string `json:"from"`
}

func (m message) text() string {
	if len(m.Parts) == 0 {
		return ""
	}
	return m.Parts[0].Text
}

type modelName struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

type chatInfo struct {
	ID     string     `json:"id"`
	Folder string     `json:"folder"`
	Model  *modelName `json:"model"`
	Parent *link      `json:"parent"`
}

type link struct {
	Chat       string `json:"chat"`
	Run        string `json:"run"`
	Call       string `json:"call"`
	Background bool   `json:"background"`
}

type chatRead struct {
	Chat  chatInfo `json:"chat"`
	Turns []struct {
		ID   string `json:"id"`
		Run  string `json:"run"`
		From string `json:"from"`
		End  string `json:"end"`
		Text string `json:"text"`
	} `json:"turns"`
	Runs  []run `json:"runs"`
	Inbox []struct {
		Text string `json:"text"`
		From string `json:"from"`
		End  string `json:"end"`
	} `json:"inbox"`
}

type entriesResult struct {
	Entries []struct {
		Message message `json:"message"`
	} `json:"entries"`
}

type watched struct {
	Runs []run `json:"runs"`
	Live *struct {
		Items []liveItem `json:"items"`
	} `json:"live"`
}

type liveItem struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type session struct {
	t      *testing.T
	app    *nytetest.App
	owner  *nytetest.Client
	engine *enginetest.Engine
}

type turn struct {
	*session
	*enginetest.Run
	at chatInfo
}

func connect(t *testing.T) *session {
	t.Helper()
	app := nytetest.New(t)
	return &session{t: t, app: app, owner: app.Owner(), engine: enginetest.New(app)}
}

func (s *session) next() *turn {
	s.t.Helper()
	claimed := s.engine.Claim()
	return &turn{session: s, Run: claimed, at: claimed.Decode[chatInfo]("chat")}
}

func (s *session) start(text string, create params) *turn {
	s.t.Helper()
	made := nytetest.NewID("chat")
	input := params{"id": made}
	maps.Copy(input, create)
	s.owner.Call("chats.create", input).AssertOK()
	s.owner.Call("chats.send", params{"chat": made, "id": nytetest.NewID("entry"), "text": text}).AssertOK()
	return s.next()
}

func mkfifo(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "hold")
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func calling(t *testing.T, folder, tool string, input params) *turn {
	t.Helper()
	create := params{}
	if folder != "" {
		create["folder"] = folder
	}
	made := connect(t).start("go", create)
	made.makes(enginetest.ToolCall("c1", tool, input))
	return made
}

func (t *turn) makes(calls ...params) {
	t.t.Helper()
	t.Append(calls...).AssertOK()
}

func (t *turn) read() chatRead {
	t.t.Helper()
	return t.owner.Call("chats.read", params{"chat": t.Chat}).Decode[chatRead]("")
}

func (t *turn) call() *nytetest.Stream { return t.callTool("c1") }

func (t *turn) callTool(call string) *nytetest.Stream {
	return t.Watch("tools.call", params{"call": call})
}

func realTempDir(t *testing.T) string {
	t.Helper()
	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return folder
}

func TestToolsCall(t *testing.T) {
	t.Parallel()
	folder, chatFolder := realTempDir(t), realTempDir(t)

	cases := []struct {
		name    string
		folder  string
		tool    string
		input   params
		outcome string
		says    string
	}{
		{name: "a command's output is the result", tool: "shell", input: params{"command": "echo out; echo err >&2"}, outcome: "ok", says: "out\nerr\n"},
		{name: "a command runs in the chat's folder when it names none", folder: chatFolder, tool: "shell", input: params{"command": "pwd"}, outcome: "ok", says: chatFolder + "\n"},
		{name: "an empty cwd, as models send, is none", folder: chatFolder, tool: "shell", input: params{"command": "pwd", "cwd": ""}, outcome: "ok", says: chatFolder + "\n"},
		{name: "the folder given wins over the chat's", folder: chatFolder, tool: "shell", input: params{"command": "pwd", "cwd": folder}, outcome: "ok", says: folder + "\n"},
		{name: "a command that prints nothing has an empty result", tool: "shell", input: params{"command": "true"}, outcome: "ok"},
		{name: "a command that exits with a failure is an error", tool: "shell", input: params{"command": "echo no; exit 3"}, outcome: "error", says: "no\n"},
		{name: "a command that hangs is ended at its time limit", tool: "shell", input: params{"command": "echo began; sleep 600", "timeout": 1}, outcome: "error", says: "began\nEnded at its time limit of 1s."},
		{name: "output that isn't text is still saved", tool: "shell", input: params{"command": `printf 'a\377b'`}, outcome: "ok", says: "a\uFFFDb"},
		{name: "input the tool doesn't accept is an error result", tool: "shell", input: params{"cmd": "echo hi"}, outcome: "error", says: "shell"},
		{name: "a relative folder is an error result", tool: "shell", input: params{"command": "pwd", "cwd": "src"}, outcome: "error", says: "cwd"},
		{name: "a tool the server doesn't run is an error result", tool: "search", input: params{}, outcome: "error", says: "search"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			made := calling(t, c.folder, c.tool, c.input)

			made.engine.Dial().Call("tools.call", params{"run": made.ID, "call": "c1"}).AssertCode(api.CodeDenied)
			saved := made.call().End().Decode[message]("entry.message")
			if saved.Call != "c1" || saved.Name != c.tool || saved.Outcome != c.outcome || !strings.Contains(saved.text(), c.says) || (c.says == "" && len(saved.Parts) != 0) {
				t.Errorf("tools.call answered %+v (%q); want %s saying %q", saved, saved.text(), c.outcome, c.says)
			}
		})
	}
}

func TestAToolsOutputShowsWhileItRuns(t *testing.T) {
	t.Parallel()

	hold := mkfifo(t)
	made := calling(t, "", "shell", params{"command": "echo partial; read line < '" + hold + "'; echo done"})
	turnID := made.read().Turns[0].ID
	frames := made.owner.Watch("work.watch", params{"chat": made.Chat, "turn": turnID})
	called := made.call()

	showing := func(frame watched) string {
		if frame.Live == nil {
			return ""
		}
		if at := slices.IndexFunc(frame.Live.Items, func(item liveItem) bool { return item.ID == "c1" && item.Kind == "tool" }); at >= 0 {
			return frame.Live.Items[at].Text
		}
		return ""
	}

	frames.Until(func(j *nytetest.JSON) bool { return showing(j.Decode[watched]("")) == "partial\n" })

	writer, err := os.OpenFile(hold, os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.WriteString("go on\n"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != "partial\ndone\n" {
		t.Errorf("tools.call answered %+v, want the whole output", got)
	}
}

func TestEndingARunEndsItsToolsProcesses(t *testing.T) {
	t.Parallel()

	stop := func(made *turn) {
		made.owner.Watch("runs.stop", params{"chat": made.Chat, "run": made.ID})
	}
	fail := func(made *turn) {
		made.Watch("runs.finish", params{"error": "the model refused"})
	}

	cases := []struct {
		name    string
		prepare string
		end     func(*turn)
		final   string
		fenced  bool
	}{
		{name: "runs.stop on a command that ignores SIGTERM, which reads stopping until it is killed", prepare: "trap '' TERM; ", end: stop, final: "stopped", fenced: true},
		{name: "runs.finish with an error", end: fail, final: "failed"},
		{name: "the engine letting go of its claim", end: func(made *turn) { made.Drop() }, final: "failed"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			hold := mkfifo(t)
			made := calling(t, "", "shell", params{"command": c.prepare + "sleep 600 > '" + hold + "' & wait"})
			frames := made.owner.Watch("turns.watch", params{"chat": made.Chat})
			called := made.call()

			child, err := os.Open(hold)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = child.Close() }()

			c.end(made)

			sawStopping := false
			for status := ""; status != c.final; {
				frame := frames.Next().Decode[watched]("")
				if len(frame.Runs) == 0 || frame.Runs[0].Status == status {
					continue
				}
				status = frame.Runs[0].Status
				if !c.fenced || status != "stopping" {
					continue
				}
				sawStopping = true
				made.Call("runs.append", params{"id": nytetest.NewID("entry"), "parts": []params{{"type": "text", "text": "late"}}}).AssertCode(api.CodeEnded)
			}

			if c.fenced && !sawStopping {
				t.Errorf("the run never read stopping while its command was being killed")
			}
			if alive, err := held(child); alive || err != nil {
				t.Errorf("when the run read %s, the background process still held its output open (%v)", c.final, err)
			}
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "stopped" || !strings.HasSuffix(got.text(), "Stopped before it finished.") {
				t.Errorf("tools.call answered %+v (%q), want the outcome stopped, saying so", got, got.text())
			}
		})
	}
}

func held(pipe *os.File) (bool, error) {
	fd := int(pipe.Fd())
	if err := syscall.SetNonblock(fd, true); err != nil {
		return false, err
	}
	for {
		n, err := syscall.Read(fd, make([]byte, 1))
		switch {
		case errors.Is(err, syscall.EINTR):
			continue
		case errors.Is(err, syscall.EAGAIN):
			return true, nil
		default:
			return n > 0, err
		}
	}
}

const stoppedNote = "Stopped before it finished."

func delegating(t *testing.T, create, input params) (*turn, *nytetest.Stream, *turn) {
	t.Helper()
	parent := connect(t).start("go", create)
	parent.makes(enginetest.ToolCall("c1", "delegate", input))
	called := parent.call()
	child := parent.next()
	return parent, called, child
}

func reports(seen chatRead, from string) int {
	count := 0
	for _, tr := range seen.Turns {
		if tr.From == from {
			count++
		}
	}
	for _, waiting := range seen.Inbox {
		if waiting.From == from {
			count++
		}
	}
	return count
}

func TestADelegatedChatComesFromTheCallThatStartedIt(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name       string
		input      params
		model      modelName
		background bool
	}{
		{name: "with the parent's model", input: params{"task": "look around"}, model: modelName{Provider: "acme", ID: "first"}},
		{name: "with the model named", input: params{"task": "look around", "model": params{"provider": "acme", "id": "second"}}, model: modelName{Provider: "acme", ID: "second"}},
		{name: "in the background", input: params{"task": "look around", "background": true}, model: modelName{Provider: "acme", ID: "first"}, background: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			folder := realTempDir(t)
			parent, called, child := delegating(t, params{"folder": folder, "model": params{"provider": "acme", "id": "first"}}, c.input)

			want := link{Chat: parent.Chat, Run: parent.ID, Call: "c1", Background: c.background}
			if child.at.Parent == nil || *child.at.Parent != want || child.at.Folder != folder || child.at.Model == nil || *child.at.Model != c.model {
				t.Errorf("the delegated chat is %+v from %+v, want it from %+v in %s with the model %+v", child.at, child.at.Parent, want, folder, c.model)
			}
			if task := child.read().Turns[0]; task.Text != "look around" || task.From != "" {
				t.Errorf("the delegated chat starts with %+v, want the task as the owner's message", task)
			}

			child.Reply("found it")
			child.Finish()
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" || (c.background && !strings.HasPrefix(got.text(), "Started in "+child.Chat)) {
				t.Errorf("the delegate call answered %+v (%q)", got, got.text())
			}
		})
	}
}

func TestAForegroundDelegateAnswersWithTheChildsReport(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		end     func(child *turn)
		outcome string
		says    string
	}{
		{name: "a completed run's last text", end: func(child *turn) { child.Reply("the report"); child.Finish() }, outcome: "ok", says: "the report"},
		{name: "a failed run's last text and its error", end: func(child *turn) { child.Fail("the model refused") }, outcome: "error", says: "partial\nFailed: the model refused"},
		{name: "a run the owner stopped in the delegated chat", end: func(child *turn) {
			child.owner.Call("runs.stop", params{"chat": child.Chat, "run": child.ID}).AssertOK()
		}, outcome: "stopped", says: "partial\n" + stoppedNote},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent, called, child := delegating(t, nil, params{"task": "work it out"})
			child.Reply("partial")

			if called.Answered() {
				t.Fatal("the delegate call answered while the delegated run worked")
			}

			c.end(child)
			if got := called.End().Decode[message]("entry.message"); got.Outcome != c.outcome || got.text() != c.says {
				t.Errorf("the delegate call answered %s %q, want %s %q", got.Outcome, got.text(), c.outcome, c.says)
			}
			if status := parent.read().Runs[0].Status; status != "running" {
				t.Errorf("the parent's run is %s once its delegate answered, want running", status)
			}
		})
	}
}

func TestARunTheOwnerStartsInADelegatedChatReportsToo(t *testing.T) {
	t.Parallel()

	parent, called, child := delegating(t, nil, params{"task": "go on alone", "background": true})
	called.End().AssertOK()
	child.Reply("first")
	child.Finish()

	child.owner.Call("chats.send", params{"chat": child.Chat, "id": nytetest.NewID("entry"), "text": "and more"}).AssertOK()
	again := parent.next()
	if again.Chat != child.Chat {
		t.Fatalf("claimed a run in %s, want the delegated chat's second run", again.Chat)
	}
	again.Reply("second")
	again.Finish()

	if count := reports(parent.read(), child.Chat); count != 2 {
		t.Errorf("after the delegated chat's second run the parent holds %d reports from it, want 2: no call waits for a run the owner started", count)
	}
}

func (c *turn) asksLate(question string) {
	c.t.Helper()
	worker := c.app.Engine().Dial()
	held := worker.Watch("activity.notify", params{"id": question, "app": "agent", "state": "blocked", "kind": "question", "title": "Ask", "chat": c.Chat, "run": c.ID, "questions": []params{{"question": "Which?"}}})
	c.owner.Watch("activity.watch", params{}).Until(func(seen *nytetest.JSON) bool { return strings.Contains(string(seen.Raw("")), question) })
	worker.Call("activity.leave", params{"id": question}).AssertOK()
	held.End()
}

func TestALateAnswerToASubagentsQuestionReachesTheParent(t *testing.T) {
	t.Parallel()

	for name, background := range map[string]bool{"a background delegate": true, "a blocking delegate": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			parent, called, child := delegating(t, nil, params{"task": "pick one", "background": background})
			child.asksLate("ask/" + child.Chat)
			child.Reply("assumed A")
			child.Finish()
			called.End().AssertOK()
			parent.Reply("done, based on A")
			parent.Finish()
			if background {
				told := parent.next()
				told.Reply("done, based on A")
				told.Finish()
			}
			before := reports(parent.read(), child.Chat)

			child.owner.Call("activity.act", params{"id": "ask/" + child.Chat, "text": "B"}).AssertOK()
			again := parent.next()
			if again.Chat != child.Chat {
				t.Fatalf("the answer started a run in %s, want the subagent %s", again.Chat, child.Chat)
			}
			again.Reply("redone with B")
			again.Finish()

			if got := reports(parent.read(), child.Chat); got != before+1 {
				t.Errorf("the parent holds %d reports from the subagent, want %d: the run the owner's answer started has no call waiting for it", got, before+1)
			}
			if woke := parent.next(); woke.Chat != parent.Chat {
				t.Errorf("the report started a run in %s, want the parent %s", woke.Chat, parent.Chat)
			}
		})
	}
}

func TestAReportSaysHowTheRunThatWroteItEnded(t *testing.T) {
	t.Parallel()

	take := func(parent *turn) {
		parent.Call("runs.take", params{"after": parent.String("run.input")}).AssertOK()
	}
	cases := []struct {
		name string
		ends func(parent, child *turn)
		land func(parent *turn)
		want []string
	}{
		{
			name: "a child that reported, was sent more work and failed at it",
			ends: func(parent, child *turn) {
				child.Reply("found three files")
				child.Finish()
				if sent := parent.used("send", params{"chat": child.Chat, "text": "now read the second one"}); sent.Outcome != "ok" {
					parent.t.Fatalf("send answered %q (%s), want ok", sent.text(), sent.Outcome)
				}
				parent.next().Fail("the model gave up")
			},
			land: take,
			want: []string{"completed", "failed"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent := connect(t).start("go", nil)
			_, child := parent.delegates("go on alone")
			c.ends(parent, child)

			var waiting, landed []string
			for _, item := range parent.read().Inbox {
				if item.From == child.Chat {
					waiting = append(waiting, item.End)
				}
			}
			if !slices.Equal(waiting, c.want) {
				t.Errorf("the reports waiting in the parent's inbox say their runs ended %q, want %q", waiting, c.want)
			}

			c.land(parent)
			seen := parent.read()
			for _, tr := range seen.Turns {
				if tr.From == child.Chat {
					landed = append(landed, tr.End)
				}
			}
			if !slices.Equal(landed, c.want) || len(seen.Inbox) != 0 || seen.Turns[0].End != "" {
				t.Errorf("once landed, the report turns say their runs ended %q with %d left waiting and the owner's own turn saying %q; want %q, none waiting, and no end on the owner's turn", landed, len(seen.Inbox), seen.Turns[0].End, c.want)
			}
		})
	}
}

func TestTheOwnerCanSteerADelegatedChat(t *testing.T) {
	t.Parallel()

	_, called, child := delegating(t, nil, params{"task": "work it out"})
	child.owner.Call("chats.send", params{"chat": child.Chat, "id": nytetest.NewID("entry"), "text": "also this"}).AssertOK()

	taken := child.Call("runs.take", params{"after": child.String("run.input")}).Decode[entriesResult]("").Entries
	if len(taken) != 1 || taken[0].Message.text() != "also this" || taken[0].Message.From != "" {
		t.Errorf("runs.take in the delegated chat answered %+v, want the owner's steer", taken)
	}

	child.Reply("done")
	child.Finish()
	if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != "done" {
		t.Errorf("the delegate call answered %+v", got)
	}
}

func TestToolsThatReadWaitOrDelegateRunAtOnce(t *testing.T) {
	t.Parallel()

	var atOnce []string
	for _, listed := range connect(t).owner.Call("tools.list", params{}).Decode[[]struct {
		Name          string `json:"name"`
		ExecutionMode string `json:"execution_mode"`
	}]("tools") {
		if listed.ExecutionMode != "sequential" {
			atOnce = append(atOnce, listed.Name)
		}
	}
	slices.Sort(atOnce)
	if want := []string{"await", "delegate", "list", "read", "read_agent", "send", "stop", "thread_list"}; !slices.Equal(atOnce, want) {
		t.Errorf("the tools that run at once are %q, want %q", atOnce, want)
	}
}
