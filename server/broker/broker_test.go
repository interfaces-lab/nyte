package broker_test

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/gittest"
)

// The broker's shell tool starts this test binary again to watch each
// command; the supervisor's init answers that start.

var (
	owner  = api.Owner{}
	engine = api.Engine{}
)

type params = map[string]any

type run struct {
	ID     string `json:"id"`
	Input  string `json:"input"`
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

// link is where a delegated chat came from.
type link struct {
	Chat       string `json:"chat"`
	Run        string `json:"run"`
	Call       string `json:"call"`
	Background bool   `json:"background"`
}

// chatRead is what chats.read and each turns.watch event say of a chat.
type chatRead struct {
	Chat  chatInfo `json:"chat"`
	Turns []struct {
		ID   string `json:"id"`
		Run  string `json:"run"`
		From string `json:"from"`
		Text string `json:"text"`
	} `json:"turns"`
	Runs  []run `json:"runs"`
	Inbox []struct {
		Text string `json:"text"`
		From string `json:"from"`
	} `json:"inbox"`
}

type result struct {
	Entry struct {
		Message message `json:"message"`
	} `json:"entry"`
}

type watched struct {
	Runs    []run `json:"runs"`
	Entries []struct {
		Message message `json:"message"`
	} `json:"entries"`
	Live *struct {
		Items []liveItem `json:"items"`
	} `json:"live"`
}

type liveItem struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Text string `json:"text"`
}

// turn is a run an engine has claimed, in its chat.
type turn struct {
	t       *testing.T
	api     *api.Registry
	chat    string
	at      chatInfo
	run     run
	letGo   context.CancelFunc
	claimed <-chan struct{}
}

func (m message) text() string {
	if len(m.Parts) == 0 {
		return ""
	}

	return m.Parts[0].Text
}

func ask[R any](t *turn, caller api.Caller, method string, input params) (R, *api.Error) {
	t.t.Helper()

	var decoded R

	encoded, err := json.Marshal(input)
	if err != nil {
		t.t.Fatal(err)
	}

	answer, refused := t.api.Call(context.Background(), caller, method, encoded, func(jsontext.Value) error { return nil })
	if refused != nil {
		return decoded, refused
	}

	if err := json.Unmarshal(answer, &decoded); err != nil {
		t.t.Fatalf("%s answered %s: %v", method, answer, err)
	}

	return decoded, nil
}

func must[R any](t *turn, caller api.Caller, method string, input params) R {
	t.t.Helper()

	answer, refused := ask[R](t, caller, method, input)
	if refused != nil {
		t.t.Fatalf("%s was refused: %s", method, refused.Message)
	}

	return answer
}

// follow opens a streaming call. Its events come on the channel, which closes
// when the call has answered.
func follow[E any](t *turn, caller api.Caller, method string, input params) (<-chan E, context.CancelFunc) {
	t.t.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		t.t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	events := make(chan E)
	ended := make(chan struct{})

	go func() {
		defer close(ended)
		defer close(events)

		_, _ = t.api.Call(ctx, caller, method, encoded, func(event jsontext.Value) error {
			var decoded E

			if err := json.Unmarshal(event, &decoded); err != nil {
				return err
			}

			select {
			case events <- decoded:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()

	t.t.Cleanup(func() {
		cancel()
		<-ended
	})

	return events, cancel
}

func newID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
}

// begin starts a server, makes a chat with the fields of create, sends it a
// message and claims its run.
func begin(t *testing.T, create params) *turn {
	t.Helper()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = server.Close() })

	host := &turn{t: t, api: server.API}
	made := newID("chat")
	input := params{"id": made}
	maps.Copy(input, create)

	must[struct{}](host, owner, "chats.create", input)
	must[struct{}](host, owner, "chats.send", params{"chat": made, "id": newID("entry"), "text": "go"})

	return host.next()
}

// next claims the next run to be queued, in any chat of the server.
func (t *turn) next() *turn {
	t.t.Helper()

	claimed, letGo := follow[struct {
		Run  run      `json:"run"`
		Chat chatInfo `json:"chat"`
	}](t, engine, "runs.claim", params{"wait": true})

	got := <-claimed

	// The claim's channel closes once the claim has answered, which it does
	// when the run has been asked to end.
	answered := make(chan struct{})

	go func() {
		for range claimed {
		}

		close(answered)
	}()

	return &turn{t: t.t, api: t.api, chat: got.Chat.ID, at: got.Chat, run: got.Run, letGo: letGo, claimed: answered}
}

// calling starts a server, makes a chat in folder, and has its run make the
// tool call c1 to tool with input.
func calling(t *testing.T, folder, tool string, input params) *turn {
	t.Helper()

	create := params{}

	if folder != "" {
		create["folder"] = folder
	}

	made := begin(t, create)
	made.makes(toolCall("c1", tool, input))

	return made
}

func toolCall(id, tool string, input params) params {
	return params{"type": "tool_call", "id": id, "name": tool, "input": input}
}

// makes writes an assistant message with the tool calls given.
func (t *turn) makes(calls ...params) {
	t.t.Helper()

	must[struct{}](t, engine, "runs.append", params{"run": t.run.ID, "id": newID("entry"), "parts": calls})
}

func (t *turn) say(text string) {
	t.t.Helper()

	must[struct{}](t, engine, "runs.append", params{"run": t.run.ID, "id": newID("entry"), "parts": []params{{"type": "text", "text": text}}})
}

func (t *turn) finish(failure string) {
	t.t.Helper()

	input := params{"run": t.run.ID}

	if failure != "" {
		input["error"] = failure
	}

	must[struct{}](t, engine, "runs.finish", input)
}

func (t *turn) read() chatRead {
	t.t.Helper()

	return must[chatRead](t, owner, "chats.read", params{"chat": t.chat})
}

func (t *turn) call() <-chan result {
	return t.callTool("c1")
}

// callTool has the server run one of the run's calls, and answers with its
// result on the channel.
func (t *turn) callTool(call string) <-chan result {
	called := make(chan result, 1)

	go func() {
		got, _ := ask[result](t, engine, "tools.call", params{"run": t.run.ID, "call": call})
		called <- got
	}()

	return called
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
		{name: "a tool the server doesn't run is an error result", tool: "search", input: params{}, outcome: "error", says: `The server runs no tool named "search".`},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			made := calling(t, c.folder, c.tool, c.input)

			if _, other := ask[result](made, api.Engine{Connection: 7}, "tools.call", params{"run": made.run.ID, "call": "c1"}); other == nil || other.Code != api.CodeDenied {
				t.Errorf("tools.call from a connection that doesn't hold the run answered %v, want denied", other)
			}

			got, refused := ask[result](made, engine, "tools.call", params{"run": made.run.ID, "call": "c1"})
			saved := got.Entry.Message

			if refused != nil || saved.Call != "c1" || saved.Name != c.tool || saved.Outcome != c.outcome || !strings.Contains(saved.text(), c.says) || (c.says == "" && len(saved.Parts) != 0) {
				t.Errorf("tools.call answered %+v (%q), %v; want %s saying %q", saved, saved.text(), refused, c.outcome, c.says)
			}

			if _, again := ask[result](made, engine, "tools.call", params{"run": made.run.ID, "call": "c1"}); again == nil || again.Code != api.CodeConflict {
				t.Errorf("running the same call again answered %v, want conflict", again)
			}
		})
	}
}

func TestAToolsOutputShowsWhileItRuns(t *testing.T) {
	t.Parallel()

	hold := filepath.Join(t.TempDir(), "hold")

	if err := syscall.Mkfifo(hold, 0o600); err != nil {
		t.Fatal(err)
	}

	made := calling(t, "", "shell", params{"command": "echo partial; read line < '" + hold + "'; echo done"})

	// A running tool's output is the turn's work, which a client follows
	// while it shows that work.
	turn := made.read().Turns[0].ID
	frames, _ := follow[watched](made, owner, "work.watch", params{"chat": made.chat, "turn": turn})
	called := made.call()

	showing := func(frame watched) string {
		if frame.Live == nil {
			return ""
		}

		at := slices.IndexFunc(frame.Live.Items, func(item liveItem) bool { return item.ID == "c1" && item.Kind == "tool" })
		if at < 0 {
			return ""
		}

		return frame.Live.Items[at].Text
	}

	for shown := ""; shown != "partial\n"; {
		frame, open := <-frames
		if !open {
			t.Fatal("the watch ended before the tool's output showed")
		}

		shown += showing(frame)
	}

	// Opening the pipe returns once the command waits to read it.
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

	if got := (<-called).Entry.Message; got.Outcome != "ok" || got.text() != "partial\ndone\n" {
		t.Errorf("tools.call answered %+v, want the whole output", got)
	}

	after, _ := ask[watched](made, owner, "work.list", params{"chat": made.chat, "turn": turn})

	if shown := showing(after); shown != "" {
		t.Errorf("once its result landed the tool still shows %q", shown)
	}
}

func TestEndingARunEndsItsToolsProcesses(t *testing.T) {
	t.Parallel()

	stop := func(made *turn) {
		_, _ = ask[struct{}](made, owner, "runs.stop", params{"chat": made.chat, "run": made.run.ID})
	}
	fail := func(made *turn) {
		_, _ = ask[struct{}](made, engine, "runs.finish", params{"run": made.run.ID, "error": "the model refused"})
	}

	cases := []struct {
		name    string
		prepare string
		end     func(*turn)
		final   string
		fenced  bool
	}{
		{
			name:  "runs.stop",
			end:   stop,
			final: "stopped",
		},
		{
			name:    "runs.stop on a command that ignores SIGTERM, which reads stopping until it is killed",
			prepare: "trap '' TERM; ",
			end:     stop,
			final:   "stopped",
			fenced:  true,
		},
		{
			name:  "runs.finish with an error",
			end:   fail,
			final: "failed",
		},
		{
			name:    "runs.stop after the run failed, while its command is still being killed",
			prepare: "trap '' TERM; ",
			end: func(made *turn) {
				go fail(made)

				// The claim answers once the failure has been asked for. The
				// command ignores SIGTERM, so it is killed only after the
				// supervisor's grace, and the stop comes well before that.
				<-made.claimed
				stop(made)
			},
			final: "stopped",
		},
		{
			name:  "the engine letting go of its claim",
			end:   func(made *turn) { made.letGo() },
			final: "failed",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			hold := filepath.Join(t.TempDir(), "hold")

			if err := syscall.Mkfifo(hold, 0o600); err != nil {
				t.Fatal(err)
			}

			made := calling(t, "", "shell", params{"command": c.prepare + "sleep 600 > '" + hold + "' & wait"})
			frames, _ := follow[watched](made, owner, "turns.watch", params{"chat": made.chat})
			called := made.call()

			// Opening the pipe returns once the background process has opened
			// its end, which is the command having started. That process then
			// holds the pipe open for as long as it lives.
			child, err := os.Open(hold)
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = child.Close() }()

			if _, own := ask[result](made, engine, "runs.result", params{"run": made.run.ID, "call": "c1", "text": "mine"}); own == nil || own.Code != api.CodeConflict {
				t.Errorf("the engine's own result for a call the server is running answered %v, want conflict", own)
			}

			go c.end(made)

			sawStopping := false

			for status := ""; status != c.final; {
				frame, open := <-frames
				if !open {
					t.Fatalf("the watch ended before the run read %s", c.final)
				}

				if len(frame.Runs) == 0 || frame.Runs[0].Status == status {
					continue
				}

				status = frame.Runs[0].Status

				if !c.fenced || status != "stopping" {
					continue
				}

				sawStopping = true

				if _, late := ask[result](made, engine, "runs.append", params{"run": made.run.ID, "id": newID("entry"), "parts": []params{{"type": "text", "text": "late"}}}); late == nil || late.Code != api.CodeEnded {
					t.Errorf("runs.append while stopping answered %v, want ended", late)
				}
			}

			if c.fenced && !sawStopping {
				t.Errorf("the run never read stopping while its command was being killed")
			}

			if alive, err := held(child); alive || err != nil {
				t.Errorf("when the run read %s, the background process still held its output open (%v)", c.final, err)
			}

			if got := (<-called).Entry.Message; got.Outcome != "stopped" || !strings.HasSuffix(got.text(), "Stopped before it finished.") {
				t.Errorf("tools.call answered %+v (%q), want the outcome stopped, saying so", got, got.text())
			}
		})
	}
}

// held reports whether any process still has the pipe open for writing,
// without waiting for one to close it.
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

// delegating has a new chat's run delegate with input, and returns the run,
// the call's result to come, and the delegated chat's claimed run.
func delegating(t *testing.T, create, input params) (*turn, <-chan result, *turn) {
	t.Helper()

	parent := begin(t, create)
	parent.makes(toolCall("c1", "delegate", input))
	called := parent.call()
	first := parent.next()

	return parent, called, first
}

// reports counts what a chat holds from another: its turns and its inbox
// items that say they come from it.
func reports(seen chatRead, from string) int {
	count := 0

	for _, turn := range seen.Turns {
		if turn.From == from {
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

			want := link{Chat: parent.chat, Run: parent.run.ID, Call: "c1", Background: c.background}

			if child.at.Parent == nil || *child.at.Parent != want || child.at.Folder != folder || child.at.Model == nil || *child.at.Model != c.model {
				t.Errorf("the delegated chat is %+v from %+v, want it from %+v in %s with the model %+v", child.at, child.at.Parent, want, folder, c.model)
			}

			if task := child.read().Turns[0]; task.Text != "look around" || task.From != "" {
				t.Errorf("the delegated chat starts with %+v, want the task as the owner's message", task)
			}

			child.say("found it")
			child.finish("")

			if got := (<-called).Entry.Message; got.Outcome != "ok" || (!c.background && got.text() != "found it") || (c.background && !strings.HasPrefix(got.text(), "Started in "+child.chat)) {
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
		{
			name:    "a completed run's last text",
			end:     func(child *turn) { child.say("the report"); child.finish("") },
			outcome: "ok",
			says:    "the report",
		},
		{
			name:    "a failed run's last text and its error",
			end:     func(child *turn) { child.finish("the model refused") },
			outcome: "error",
			says:    "partial\nFailed: the model refused",
		},
		{
			name: "a run the owner stopped in the delegated chat",
			end: func(child *turn) {
				must[struct{}](child, owner, "runs.stop", params{"chat": child.chat, "run": child.run.ID})
			},
			outcome: "stopped",
			says:    "partial\n" + stoppedNote,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			parent, called, child := delegating(t, nil, params{"task": "work it out"})
			child.say("partial")

			select {
			case got := <-called:
				t.Fatalf("the delegate call answered %+v while the delegated run worked", got.Entry.Message)
			default:
			}

			if _, refused := ask[struct{}](parent, engine, "runs.finish", params{"run": parent.run.ID}); refused == nil || refused.Code != api.CodeConflict {
				t.Errorf("completing the parent while its delegate works answered %v, want conflict", refused)
			}

			c.end(child)

			if got := (<-called).Entry.Message; got.Outcome != c.outcome || got.text() != c.says {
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

	parent := begin(t, nil)
	parent.makes(toolCall("c1", "delegate", params{"task": "in front"}), toolCall("c2", "delegate", params{"task": "behind", "background": true}))

	waited := parent.callTool("c1")
	front := parent.next()

	if got := (<-parent.callTool("c2")).Entry.Message; got.Outcome != "ok" {
		t.Fatalf("the background delegate answered %+v", got)
	}

	behind := parent.next()

	front.say("partial in front")
	behind.say("partial behind")

	frames, _ := follow[chatRead](parent, owner, "turns.watch", params{"chat": parent.chat})
	stopped := make(chan struct{})

	go func() {
		_, _ = ask[struct{}](parent, owner, "runs.stop", params{"chat": parent.chat, "run": parent.run.ID})
		close(stopped)
	}()

	for status := ""; status != "stopped"; {
		frame, open := <-frames
		if !open {
			t.Fatal("the watch ended before the parent stopped")
		}

		if len(frame.Runs) > 0 {
			status = frame.Runs[0].Status
		}
	}

	// The parent reads stopped only once what it delegated has stopped.
	for _, child := range []*turn{front, behind} {
		if status := child.read().Runs[0].Status; status != "stopped" {
			t.Errorf("when the parent read stopped, the delegated chat %s was %s", child.chat, status)
		}
	}

	<-stopped

	if got := (<-waited).Entry.Message; got.Outcome != "stopped" || got.text() != "partial in front\n"+stoppedNote {
		t.Errorf("the foreground delegate answered %s %q, want the stopped report", got.Outcome, got.text())
	}

	seen := parent.read()

	if len(seen.Runs) != 1 || !seen.Chat.Held || len(seen.Inbox) != 1 || seen.Inbox[0].From != behind.chat || seen.Inbox[0].Text != "partial behind\n"+stoppedNote {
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

				taken := must[struct {
					Entries []struct {
						Message message `json:"message"`
					} `json:"entries"`
				}](parent, engine, "runs.take", params{"run": parent.run.ID, "after": parent.run.Input}).Entries

				if last := taken[len(taken)-1].Message; last.Role != "user" || last.From != from || last.text() != said {
					t.Errorf("runs.take ended with %+v, want the report from %s", last, from)
				}
			},
		},
		{
			name: "it starts a run on an idle parent",
			before: func(parent *turn) {
				parent.say("carry on")
				parent.finish("")
			},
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
				parent.finish("")
				must[struct{}](parent, owner, "chats.send", params{"chat": parent.chat, "id": newID("entry"), "text": "again"})
				must[struct{}](parent, owner, "chats.send", params{"chat": parent.chat, "id": newID("entry"), "text": "later", "delivery": "queue"})
				runs := parent.read().Runs
				must[struct{}](parent, owner, "runs.stop", params{"chat": parent.chat, "run": runs[len(runs)-1].ID})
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

			if got := (<-called).Entry.Message; got.Outcome != "ok" {
				t.Fatalf("the background delegate answered %+v", got)
			}

			if c.before != nil {
				c.before(parent)
			}

			child.say(said)
			child.finish("")
			c.check(t, parent, child.chat)

			if count := reports(parent.read(), child.chat); count != 1 {
				t.Errorf("the parent holds %d reports from the delegated chat, want 1", count)
			}
		})
	}
}

func TestADelegatedChatReportsOnce(t *testing.T) {
	t.Parallel()

	parent, called, child := delegating(t, nil, params{"task": "go on alone", "background": true})
	<-called

	child.say("first")
	child.finish("")

	must[struct{}](child, owner, "chats.send", params{"chat": child.chat, "id": newID("entry"), "text": "and more"})

	again := parent.next()

	if again.chat != child.chat {
		t.Fatalf("claimed a run in %s, want the delegated chat's second run", again.chat)
	}

	again.say("second")
	again.finish("")

	if count := reports(parent.read(), child.chat); count != 1 {
		t.Errorf("after the delegated chat's second run the parent holds %d reports from it, want 1", count)
	}
}

func TestAStopAtTheTopReachesEveryLevel(t *testing.T) {
	t.Parallel()

	top, waited, middle := delegating(t, nil, params{"task": "middle"})
	middle.makes(toolCall("c1", "delegate", params{"task": "bottom"}))

	middleWaited := middle.call()
	bottom := middle.next()

	bottom.say("deep down")
	must[struct{}](top, owner, "runs.stop", params{"chat": top.chat, "run": top.run.ID})

	for _, level := range []*turn{top, middle, bottom} {
		if status := level.read().Runs[0].Status; status != "stopped" {
			t.Errorf("chat %s is %s after a stop at the top, want stopped", level.chat, status)
		}
	}

	for _, answered := range []<-chan result{waited, middleWaited} {
		if got := (<-answered).Entry.Message; got.Outcome != "stopped" {
			t.Errorf("a delegate call answered %+v, want stopped", got)
		}
	}
}

func TestTheOwnerCanSteerADelegatedChat(t *testing.T) {
	t.Parallel()

	_, called, child := delegating(t, nil, params{"task": "work it out"})

	must[struct{}](child, owner, "chats.send", params{"chat": child.chat, "id": newID("entry"), "text": "also this"})

	taken := must[struct {
		Entries []struct {
			Message message `json:"message"`
		} `json:"entries"`
	}](child, engine, "runs.take", params{"run": child.run.ID, "after": child.run.Input}).Entries

	if len(taken) != 1 || taken[0].Message.text() != "also this" || taken[0].Message.From != "" {
		t.Errorf("runs.take in the delegated chat answered %+v, want the owner's steer", taken)
	}

	child.say("done")
	child.finish("")

	if got := (<-called).Entry.Message; got.Outcome != "ok" || got.text() != "done" {
		t.Errorf("the delegate call answered %+v", got)
	}
}

func TestAnIsolatedDelegateBringsItsChangesBack(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "darwin" {
		t.Skip("following a repository needs the file events of macOS")
	}

	cases := []struct {
		name string

		// meanwhile is what the parent's folder writes to shared.txt while
		// the delegated chat works, if anything.
		meanwhile string
		says      string
	}{
		{
			name: "it applies everything when the parent left its files alone",
			says: "done\n\nApplied its changes to 2 files here: made.txt, shared.txt.",
		},
		{
			name:      "it leaves alone a file the parent changed meanwhile",
			meanwhile: "parent too\n",
			says:      "done\n\nApplied its changes to 1 files here: made.txt. Left alone, because they changed here meanwhile: shared.txt. Its versions are in ",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			repo := gittest.New(t)
			repo.Write("shared.txt", "base\n")
			repo.Write("mine.txt", "base\n")
			repo.Commit("base")
			repo.Write("mine.txt", "parent\n")

			parent := begin(t, params{"folder": repo.Dir})
			parent.makes(toolCall("c1", "delegate", params{"task": "change things", "isolated": true}))

			called := parent.call()
			child := parent.next()

			if child.at.Folder == repo.Dir || readFile(t, filepath.Join(child.at.Folder, "mine.txt")) != "parent\n" {
				t.Fatalf("the delegated chat works in %s, want a copy of %s with the parent's uncommitted edit", child.at.Folder, repo.Dir)
			}

			child.makes(toolCall("c1", "shell", params{"command": "printf 'child\\n' > shared.txt; printf 'new\\n' > made.txt"}))

			if got := (<-child.callTool("c1")).Entry.Message; got.Outcome != "ok" {
				t.Fatalf("the delegated chat's writes answered %+v", got)
			}

			kept := c.meanwhile != ""

			if kept {
				repo.Write("shared.txt", c.meanwhile)
			}

			child.say("done")
			child.finish("")

			says := c.says

			if kept {
				says += child.at.Folder + "."
			}

			if got := (<-called).Entry.Message; got.Outcome != "ok" || got.text() != says {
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
