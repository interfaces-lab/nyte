package broker_test

import (
	"cmp"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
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
	Held   bool       `json:"held"`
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
		{name: "a command runs in the folder given", tool: "shell", input: params{"command": "pwd", "cwd": folder}, outcome: "ok", says: folder + "\n"},
		{name: "a command runs in the chat's folder when it names none", folder: chatFolder, tool: "shell", input: params{"command": "pwd"}, outcome: "ok", says: chatFolder + "\n"},
		{name: "the folder given wins over the chat's", folder: chatFolder, tool: "shell", input: params{"command": "pwd", "cwd": folder}, outcome: "ok", says: folder + "\n"},
		{name: "a command that prints nothing has an empty result", tool: "shell", input: params{"command": "true"}, outcome: "ok"},
		{name: "a command that exits with a failure is an error", tool: "shell", input: params{"command": "echo no; exit 3"}, outcome: "error", says: "no\nExit code 3."},
		{name: "output that isn't text is still saved", tool: "shell", input: params{"command": `printf 'a\377b'`}, outcome: "ok", says: "a\uFFFDb"},
		{name: "input the tool doesn't accept is an error result", tool: "shell", input: params{"cmd": "echo hi"}, outcome: "error", says: "The input doesn't fit shell"},
		{name: "a relative folder is an error result", tool: "shell", input: params{"command": "pwd", "cwd": "src"}, outcome: "error", says: "absolute path"},
		{name: "a tool the server doesn't run is an error result", tool: "search", input: params{}, outcome: "error", says: `The server runs no tool named "search", and no extension registered one.`},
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

			made.call().End().AssertCode(api.CodeConflict)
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
	after := made.owner.Call("work.list", params{"chat": made.Chat, "turn": turnID}).Decode[watched]("")
	if shown := showing(after); shown != "" {
		t.Errorf("once its result landed the tool still shows %q", shown)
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
		{name: "runs.stop", end: stop, final: "stopped"},
		{name: "runs.stop on a command that ignores SIGTERM, which reads stopping until it is killed", prepare: "trap '' TERM; ", end: stop, final: "stopped", fenced: true},
		{name: "runs.finish with an error", end: fail, final: "failed"},
		{
			name:    "runs.stop after the run failed, while its command is still being killed",
			prepare: "trap '' TERM; ",
			end: func(made *turn) {
				fail(made)
				made.End()
				stop(made)
			},
			final: "stopped",
		},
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

			made.Call("runs.result", params{"call": "c1", "text": "mine"}).AssertCode(api.CodeConflict)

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
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" || (!c.background && got.text() != "found it") || (c.background && !strings.HasPrefix(got.text(), "Started in "+child.Chat)) {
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

			parent.Call("runs.finish", params{}).AssertCode(api.CodeConflict)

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

func TestStoppingAParentStopsWhatItDelegatedFirst(t *testing.T) {
	t.Parallel()

	parent := connect(t).start("go", nil)
	parent.makes(enginetest.ToolCall("c1", "delegate", params{"task": "in front"}), enginetest.ToolCall("c2", "delegate", params{"task": "behind", "background": true}))
	waited := parent.callTool("c1")
	front := parent.next()

	if got := parent.callTool("c2").End().Decode[message]("entry.message"); got.Outcome != "ok" {
		t.Fatalf("the background delegate answered %+v", got)
	}
	behind := parent.next()
	front.Reply("partial in front")
	behind.Reply("partial behind")

	frames := parent.owner.Watch("turns.watch", params{"chat": parent.Chat})
	stopped := parent.owner.Watch("runs.stop", params{"chat": parent.Chat, "run": parent.ID})
	for status := ""; status != "stopped"; {
		frame := frames.Next().Decode[watched]("")
		if len(frame.Runs) > 0 {
			status = frame.Runs[0].Status
		}
	}

	for _, child := range []*turn{front, behind} {
		if status := child.read().Runs[0].Status; status != "stopped" {
			t.Errorf("when the parent read stopped, the delegated chat %s was %s", child.Chat, status)
		}
	}
	stopped.End().AssertOK()

	if got := waited.End().Decode[message]("entry.message"); got.Outcome != "stopped" || got.text() != "partial in front\n"+stoppedNote {
		t.Errorf("the foreground delegate answered %s %q, want the stopped report", got.Outcome, got.text())
	}
	seen := parent.read()
	if len(seen.Runs) != 1 || !seen.Chat.Held || len(seen.Inbox) != 1 || seen.Inbox[0].From != behind.Chat || seen.Inbox[0].Text != "partial behind\n"+stoppedNote {
		t.Errorf("after the stop the parent has runs %+v, held %t and inbox %+v; want the one stopped run, and the background report held", seen.Runs, seen.Chat.Held, seen.Inbox)
	}
}

func TestABackgroundReportReachesItsParent(t *testing.T) {
	t.Parallel()
	const said = "done in the background"

	cases := []struct {
		name   string
		before func(parent *turn)
		check  func(t *testing.T, parent *turn, from string)
	}{
		{
			name: "it joins the parent's running run at its next take",
			check: func(t *testing.T, parent *turn, from string) {
				t.Helper()
				taken := parent.Call("runs.take", params{"after": parent.String("run.input")}).Decode[entriesResult]("").Entries
				if last := taken[len(taken)-1].Message; last.Role != "user" || last.From != from || last.text() != said {
					t.Errorf("runs.take ended with %+v, want the report from %s", last, from)
				}
			},
		},
		{
			name:   "it starts a run on an idle parent",
			before: func(parent *turn) { parent.Reply("carry on"); parent.Finish() },
			check: func(t *testing.T, parent *turn, from string) {
				t.Helper()
				seen := parent.read()
				last := seen.Turns[len(seen.Turns)-1]
				if len(seen.Runs) != 2 || seen.Runs[1].Status != "queued" || last.Run != seen.Runs[1].ID || last.From != from || last.Text != said {
					t.Errorf("the parent has runs %+v ending with %+v, want a queued run started by the report from %s", seen.Runs, last, from)
				}
			},
		},
		{
			name: "it waits in a parent the owner stopped, starting nothing",
			before: func(parent *turn) {
				parent.Finish()
				parent.owner.Call("chats.send", params{"chat": parent.Chat, "id": nytetest.NewID("entry"), "text": "again"}).AssertOK()
				parent.owner.Call("chats.send", params{"chat": parent.Chat, "id": nytetest.NewID("entry"), "text": "later", "delivery": "queue"}).AssertOK()
				runs := parent.read().Runs
				parent.owner.Call("runs.stop", params{"chat": parent.Chat, "run": runs[len(runs)-1].ID}).AssertOK()
			},
			check: func(t *testing.T, parent *turn, from string) {
				t.Helper()
				seen := parent.read()
				if len(seen.Runs) != 2 || seen.Runs[1].Status != "stopped" || !seen.Chat.Held || len(seen.Inbox) != 2 || seen.Inbox[1].From != from {
					t.Errorf("the parent has runs %+v, held %t and inbox %+v; want it held with the report waiting behind later", seen.Runs, seen.Chat.Held, seen.Inbox)
				}
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent, called, child := delegating(t, nil, params{"task": "go on alone", "background": true})
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" {
				t.Fatalf("the background delegate answered %+v", got)
			}
			if c.before != nil {
				c.before(parent)
			}
			child.Reply(said)
			child.Finish()
			c.check(t, parent, child.Chat)
			if count := reports(parent.read(), child.Chat); count != 1 {
				t.Errorf("the parent holds %d reports from the delegated chat, want 1", count)
			}
		})
	}
}

func TestABackgroundChildTheOwnerStoppedSendsItsParentNothing(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		parent func(parent *turn)
	}{
		{name: "a running parent isn't steered"},
		{name: "an idle parent isn't woken", parent: func(parent *turn) { parent.Reply("carry on"); parent.Finish() }},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			parent, called, child := delegating(t, nil, params{"task": "go on alone", "background": true})
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" {
				t.Fatalf("the background delegate answered %+v", got)
			}
			if c.parent != nil {
				c.parent(parent)
			}
			child.Reply("partial")
			child.owner.Call("runs.stop", params{"chat": child.Chat, "run": child.ID}).AssertOK()

			if seen := parent.read(); len(seen.Runs) != 1 || reports(seen, child.Chat) != 0 {
				t.Errorf("the parent has runs %+v and inbox %+v; want its one run, and no report from the child the owner stopped", seen.Runs, seen.Inbox)
			}
		})
	}
}

func TestADelegatedChatReportsOnce(t *testing.T) {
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

	if count := reports(parent.read(), child.Chat); count != 1 {
		t.Errorf("after the delegated chat's second run the parent holds %d reports from it, want 1", count)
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
			name: "a child that finished",
			ends: func(_, child *turn) { child.Reply("done"); child.Finish() },
			land: take,
			want: []string{"completed"},
		},
		{
			name: "a child that failed",
			ends: func(_, child *turn) { child.Reply("half done"); child.Fail("the model gave up") },
			land: take,
			want: []string{"failed"},
		},
		{
			name: "a child stopped because its parent was",
			ends: func(parent, child *turn) {
				child.Reply("partial")
				parent.owner.Call("runs.stop", params{"chat": parent.Chat, "run": parent.ID}).AssertOK()
			},
			land: func(parent *turn) { parent.owner.Call("inbox.deliver", params{"chat": parent.Chat}).AssertOK() },
			want: []string{"stopped"},
		},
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

func TestAStopAtTheTopReachesEveryLevel(t *testing.T) {
	t.Parallel()

	top, waited, middle := delegating(t, nil, params{"task": "middle"})
	middle.makes(enginetest.ToolCall("c1", "delegate", params{"task": "bottom"}))
	middleWaited := middle.call()
	bottom := middle.next()

	bottom.Reply("deep down")
	top.owner.Call("runs.stop", params{"chat": top.Chat, "run": top.ID}).AssertOK()

	for _, level := range []*turn{top, middle, bottom} {
		if status := level.read().Runs[0].Status; status != "stopped" {
			t.Errorf("chat %s is %s after a stop at the top, want stopped", level.Chat, status)
		}
	}
	for _, answered := range []*nytetest.Stream{waited, middleWaited} {
		if got := answered.End().Decode[message]("entry.message"); got.Outcome != "stopped" {
			t.Errorf("a delegate call answered %+v, want stopped", got)
		}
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

func TestAnIsolatedDelegateThatWasStoppedLeavesItsChangesInTheCopy(t *testing.T) {
	t.Parallel()
	if runtime.GOOS != "darwin" {
		t.Skip("following a repository needs the file events of macOS")
	}

	repo := gittest.New(t)
	repo.Write("shared.txt", "base\n")
	repo.Commit("base")

	_, called, child := delegating(t, params{"folder": repo.Dir}, params{"task": "change things", "isolated": true})
	child.makes(enginetest.ToolCall("c1", "shell", params{"command": "printf 'child\\n' > shared.txt"}))
	if got := child.call().End().Decode[message]("entry.message"); got.Outcome != "ok" {
		t.Fatalf("the delegated chat's write answered %+v", got)
	}

	child.Reply("partial")
	child.owner.Call("runs.stop", params{"chat": child.Chat, "run": child.ID}).AssertOK()

	says := "partial\n" + stoppedNote + "\n\nIts changes weren't applied here. They are in " + child.at.Folder + "."
	if got := called.End().Decode[message]("entry.message"); got.Outcome != "stopped" || got.text() != says {
		t.Errorf("the delegate call answered %s %q, want stopped saying %q", got.Outcome, got.text(), says)
	}
	if got := readFile(t, filepath.Join(repo.Dir, "shared.txt")); got != "base\n" {
		t.Errorf("the parent's shared.txt reads %q after its delegated chat was stopped, want base", got)
	}
}

func TestAnIsolatedDelegateBringsItsChangesBack(t *testing.T) {
	t.Parallel()
	if runtime.GOOS != "darwin" {
		t.Skip("following a repository needs the file events of macOS")
	}

	cases := []struct {
		name      string
		meanwhile string
		says      string
	}{
		{name: "it applies everything when the parent left its files alone", says: "done\n\nApplied its changes to 2 files here: made.txt, shared.txt."},
		{name: "it leaves alone a file the parent changed meanwhile", meanwhile: "parent too\n", says: "done\n\nApplied its changes to 1 files here: made.txt. Left alone, because they changed here meanwhile: shared.txt. Its versions are in "},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			repo := gittest.New(t)
			repo.Write("shared.txt", "base\n")
			repo.Write("mine.txt", "base\n")
			repo.Commit("base")
			repo.Write("mine.txt", "parent\n")

			_, called, child := delegating(t, params{"folder": repo.Dir}, params{"task": "change things", "isolated": true})
			if child.at.Folder == repo.Dir || readFile(t, filepath.Join(child.at.Folder, "mine.txt")) != "parent\n" {
				t.Fatalf("the delegated chat works in %s, want a copy of %s with the parent's uncommitted edit", child.at.Folder, repo.Dir)
			}

			child.makes(enginetest.ToolCall("c1", "shell", params{"command": "printf 'child\\n' > shared.txt; printf 'new\\n' > made.txt"}))
			if got := child.call().End().Decode[message]("entry.message"); got.Outcome != "ok" {
				t.Fatalf("the delegated chat's writes answered %+v", got)
			}

			kept := c.meanwhile != ""
			if kept {
				repo.Write("shared.txt", c.meanwhile)
			}
			child.Reply("done")
			child.Finish()

			says := c.says
			if kept {
				says += child.at.Folder + "."
			}
			if got := called.End().Decode[message]("entry.message"); got.Outcome != "ok" || got.text() != says {
				t.Errorf("the delegate call answered %s %q, want ok saying %q", got.Outcome, got.text(), says)
			}
			for path, want := range map[string]string{"mine.txt": "parent\n", "made.txt": "new\n", "shared.txt": cmp.Or(c.meanwhile, "child\n")} {
				if got := readFile(t, filepath.Join(repo.Dir, path)); got != want {
					t.Errorf("the parent's %s reads %q, want %q", path, got, want)
				}
			}
			worktrees := strings.Count(string(repo.Git("worktree", "list", "--porcelain")), "worktree ")
			if want := map[bool]int{false: 1, true: 2}[kept]; worktrees != want {
				t.Errorf("git worktree list has %d work trees, want %d", worktrees, want)
			}
		})
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
