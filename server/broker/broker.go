package broker

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/activity"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/terminals"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	showEvery = 50 * time.Millisecond

	showLimit = 64 << 10
)

type Tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Input       api.JSONObject `json:"input"`
}

type tool struct {
	Tool

	run func(ctx context.Context, where place, input api.JSONObject) (string, chats.Outcome)
}

type place struct {
	call   *chats.ToolCall
	folder string
	output io.Writer
}

type Broker struct {
	chats     *chats.Chats
	files     *workspace.Workspace
	terminals *terminals.Terminals
	activity  *activity.Activity
	tools     []tool

	mu   sync.Mutex
	jobs map[id.Terminal]id.Chat
}

type listResult struct {
	api.Object

	Tools []Tool `json:"tools"`
}

type callParams struct {
	api.Object

	Run  id.Run `json:"run"`
	Call string `json:"call"`
}

type callResult struct {
	api.Object

	Entry chats.Entry `json:"entry"`
}

type runToolParams struct {
	api.Object

	Run   id.Run         `json:"run"`
	Call  string         `json:"call,omitzero"`
	Name  string         `json:"name"`
	Input api.JSONObject `json:"input"`
}

type runToolResult struct {
	api.Object

	Output  string        `json:"output"`
	Outcome chats.Outcome `json:"outcome"`
	Edits   []chats.Write `json:"edits,omitzero"`
}

func New(conversations *chats.Chats, files *workspace.Workspace, shells *terminals.Terminals, doing *activity.Activity) *Broker {
	b := &Broker{chats: conversations, files: files, terminals: shells, activity: doing, jobs: map[id.Terminal]id.Chat{}}

	b.tools = []tool{
		define("delegate", "Hand a task to another agent, which works on it in a chat of its own with the same folder. task is everything that agent is told. The result is the last thing it wrote, and an error if it failed. With background, the call returns at once and the agent's report arrives later as a message; without it, the call waits for the report. With isolated, the agent works in a copy of the folder, a git work tree that starts from the files as they are now, so it can write while you and others keep working here; when a call that waited ends, the copy's changes are applied to this folder, and a file changed here in the meantime is left as it is and named in the result. Stopping this run stops the agents it delegated to.", b.delegate),
		define("send", "Send a message to a subagent this chat started, by the ID delegate answered with. It joins the subagent's run if it is working, or starts one. Its report arrives here as a message, unless await takes it. Stopping this run stops the subagent.", b.send),
		define("await", "Wait for a subagent this chat started to finish, and answer with its report: the last thing it wrote. timeout is in seconds; when it passes, the answer says it is still working, and its report arrives as a message later. A report await took doesn't also arrive as a message.", b.await),
		define("read_agent", "Read a subagent's transcript, newest last, keeping the last 64 KB: what it was asked, what it wrote and the tools it called.", b.readAgent),
		define("stop", "Stop a subagent this chat started, and answer once it has stopped. A stopped subagent sends no report; send gives it work again.", b.stop),
		define("edit", "Change a file's text: replace old with new, where old is text the file has exactly once, or everywhere with all. Leave old out to make a new file whose text is new, with the folders above it. The file is written as the call runs, and the change is recorded as this chat's. Prefer it to shell for changing files: the owner sees what it changed.", b.edit),
		define("shell", "Run a command line with /bin/sh in the chat's folder and return what it printed, stdout and stderr together, keeping the last 64 KB. A command that exits with anything but 0 is an error. Processes it leaves in the background end when it returns. With background, the command runs as a job in a terminal of this chat: if it is still running after a second, the call returns with the job's ID and its output so far, and the job goes on after this run ends, until it exits or is stopped. Read it or stop it with job; the owner sees it and can stop it too.", b.shell),
		define("job", "Read a job that shell started in the background: whether it is running or exited with its code, and the last 64 KB of its terminal's text. With stop, end it first and answer once it has exited.", b.job),
	}

	return b
}

func (b *Broker) Methods() []api.Method {
	return []api.Method{
		api.Define("tools.list", "List the tools the server runs, each with a description and the JSON Schema of its input, to offer them to the model.", b.list),
		api.Define("tools.call", "Run one of the run's open tool calls and record its result. The call must already be saved by runs.append; its part names the tool and carries the input. Only the connection holding the run's claim can call it, and each call runs once: calling it again is refused. The request stays open while the tool runs and answers with the result's entry. A tool the server doesn't run, or input the tool doesn't accept, is recorded as an error result, so the model can correct it; tools.list names the tools, and runs.result records a tool the engine ran itself. The tool's processes are ended when the request is canceled, or when the run is stopped, fails or is let go; what the tool printed until then is the result.", b.call),
		api.Define("tools.run", "Run a server broker tool directly for a claimed run without requiring a pre-saved runs.append tool call, returning output, outcome, and raw edits. Used by external engines bridging broker tools over MCP. Streams live output under call when provided and cancels on runs.stop.", b.runTool),
	}
}

func (b *Broker) list(context.Context, api.Engine, api.None) (listResult, error) {
	listed := make([]Tool, len(b.tools))

	for i, known := range b.tools {
		listed[i] = known.Tool
	}

	return listResult{Tools: listed}, nil
}

func (b *Broker) call(ctx context.Context, engine api.Engine, p callParams) (callResult, error) {
	call, err := b.chats.StartCall(ctx, engine, p.Run, p.Call)
	if err != nil {
		return callResult{}, err
	}

	defer call.Release()

	output, outcome := b.execute(call, call.Name, call.Input)

	entry, err := call.Finish(output, outcome)

	return callResult{Entry: entry}, err
}

func (b *Broker) runTool(ctx context.Context, engine api.Engine, p runToolParams) (runToolResult, error) {
	call, err := b.chats.StartTool(ctx, engine, p.Run, p.Call, p.Name)
	if err != nil {
		return runToolResult{}, err
	}

	defer call.Release()

	output, outcome := b.execute(call, p.Name, p.Input)

	return runToolResult{Output: output, Outcome: outcome, Edits: call.Writes()}, nil
}

func (b *Broker) execute(call *chats.ToolCall, name string, input api.JSONObject) (string, chats.Outcome) {
	at := slices.IndexFunc(b.tools, func(known tool) bool { return known.Name == name })
	if at < 0 {
		return fmt.Sprintf("The server runs no tool named %q.", name), chats.OutcomeError
	}

	shown := &streamed{show: call.Progress}
	output, outcome := b.tools[at].run(call.Context, place{call: call, folder: call.Folder, output: shown}, input)
	shown.stop()

	return output, outcome
}

func define[I any](name, description string, run func(context.Context, place, I) (string, chats.Outcome)) tool {
	schema, err := jsonschema.For[I](&jsonschema.ForOptions{TypeSchemas: map[reflect.Type]*jsonschema.Schema{reflect.TypeFor[id.Chat](): id.Chat{}.JSONSchema(), reflect.TypeFor[id.Terminal](): id.Terminal{}.JSONSchema()}})
	if err != nil {
		panic(fmt.Sprintf("broker: tool %s: %v", name, err))
	}

	accepts, err := schema.Resolve(nil)
	if err != nil {
		panic(fmt.Sprintf("broker: tool %s: %v", name, err))
	}

	published, err := json.Marshal(schema)
	if err != nil {
		panic(fmt.Sprintf("broker: tool %s: %v", name, err))
	}

	return tool{
		Name:        name,
		Description: description,
		Input:       api.JSONObject(published),
		run: func(ctx context.Context, where place, raw api.JSONObject) (string, chats.Outcome) {
			var input I

			if err := json.Unmarshal(raw, &input, json.RejectUnknownMembers(true)); err != nil {
				var instance any
				if jsonErr := json.Unmarshal(raw, &instance); jsonErr != nil {
					return "The input isn't JSON: " + jsonErr.Error(), chats.OutcomeError
				}

				if valErr := accepts.Validate(instance); valErr != nil {
					return "The input doesn't fit " + name + ": " + valErr.Error(), chats.OutcomeError
				}

				return "The input doesn't fit " + name + ": " + err.Error(), chats.OutcomeError
			}

			if len(schema.Required) > 0 {
				var instance any
				if err := json.Unmarshal(raw, &instance); err != nil {
					return "The input isn't JSON: " + err.Error(), chats.OutcomeError
				}

				if err := accepts.Validate(instance); err != nil {
					return "The input doesn't fit " + name + ": " + err.Error(), chats.OutcomeError
				}
			}

			return run(ctx, where, input)
		},
	}
}

type streamed struct {
	show func(output string)

	mu      sync.Mutex
	pending []byte
	shown   int
	waiting *time.Timer
	stopped bool
}

func (s *streamed) Write(output []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.stopped || s.shown+len(s.pending) >= showLimit {
		return len(output), nil
	}

	s.pending = append(s.pending, output...)

	if s.waiting == nil {
		s.waiting = time.AfterFunc(showEvery, s.flush)
	}

	return len(output), nil
}

func (s *streamed) flush() {
	s.mu.Lock()

	whole := len(s.pending)

	for back := 1; back <= utf8.UTFMax && back <= len(s.pending); back++ {
		if utf8.RuneStart(s.pending[len(s.pending)-back]) {
			if !utf8.FullRune(s.pending[len(s.pending)-back:]) {
				whole = len(s.pending) - back
			}

			break
		}
	}

	output := strings.ToValidUTF8(string(s.pending[:whole]), "\uFFFD")
	s.pending = append(s.pending[:0], s.pending[whole:]...)
	s.shown += whole
	s.waiting = nil

	stopped := s.stopped

	s.mu.Unlock()

	if output != "" && !stopped {
		s.show(output)
	}
}

func (s *streamed) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.stopped = true

	if s.waiting != nil {
		s.waiting.Stop()
	}
}
