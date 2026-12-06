// Package broker runs the tools the server offers to engines.
//
// A tool call is saved in the chat before the broker will run it, and its
// result is saved when it ends, so the chat always shows what was asked for
// and what came of it. The broker ends a tool's processes as soon as its run
// is told to end, and chats holds the run as stopping until the result is in.
package broker

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// showEvery is how often a running tool's new output is passed on, so a
	// command that prints a lot doesn't wake its watchers for every line.
	showEvery = 50 * time.Millisecond

	// showLimit is how much of a running tool's output is passed on. Past it
	// the watchers wait for the result, which keeps the end of the output.
	showLimit = 64 << 10
)

// Tool is what an engine tells the model about a tool: its name, what it does,
// and the JSON Schema of the input it takes.
type Tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Input       api.JSONObject `json:"input"`
}

type tool struct {
	Tool

	// run checks the input against the tool's schema and runs the tool. Input
	// that doesn't fit is an error result, never a refusal, so the model
	// reads what was wrong and can call again.
	run func(ctx context.Context, where place, input api.JSONObject) (string, chats.Outcome)
}

// place is where a tool call runs: the call itself, the chat's folder, and
// somewhere to show output while the tool is still running.
type place struct {
	call   *chats.ToolCall
	folder string
	output io.Writer
}

type Broker struct {
	chats *chats.Chats
	files *workspace.Workspace
	tools []tool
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

func New(conversations *chats.Chats, files *workspace.Workspace) *Broker {
	b := &Broker{chats: conversations, files: files}

	b.tools = []tool{
		define("delegate", "Hand a task to another agent, which works on it in a chat of its own with the same folder. task is everything that agent is told. The result is the last thing it wrote, and an error if it failed. With background, the call returns at once and the agent's report arrives later as a message; without it, the call waits for the report. With isolated, the agent works in a copy of the folder, a git work tree that starts from the files as they are now, so it can write while you and others keep working here; when a call that waited ends, the copy's changes are applied to this folder, and a file changed here in the meantime is left as it is and named in the result. Stopping this run stops the agents it delegated to.", b.delegate),
		define("edit", "Change a file's text: replace old with new, where old is text the file has exactly once, or everywhere with all. Leave old out to make a new file whose text is new, with the folders above it. The file is written as the call runs, and the change is recorded as this chat's. Prefer it to shell for changing files: the owner sees what it changed.", b.edit),
		define("shell", "Run a command line with /bin/sh in the chat's folder and return what it printed, stdout and stderr together, keeping the last 64 KB. A command that exits with anything but 0 is an error. Processes it leaves in the background end when it returns.", b.shell),
	}

	return b
}

func (b *Broker) Methods() []api.Method {
	return []api.Method{
		api.Define("tools.list", "List the tools the server runs, each with a description and the JSON Schema of its input, to offer them to the model.", b.list),
		api.Define("tools.call", "Run one of the run's open tool calls and record its result. The call must already be saved by runs.append; its part names the tool and carries the input. Only the connection holding the run's claim can call it, and each call runs once: calling it again is refused. The request stays open while the tool runs and answers with the result's entry. A tool the server doesn't run, or input the tool doesn't accept, is recorded as an error result, so the model can correct it; tools.list names the tools, and runs.result records a tool the engine ran itself. The tool's processes are ended when the request is canceled, or when the run is stopped, fails or is let go; what the tool printed until then is the result.", b.call),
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

	// A call that was started and never finished, as after a panic in a tool,
	// would keep its run from ending.
	defer call.Release()

	var (
		output  string
		outcome chats.Outcome
	)

	if at := slices.IndexFunc(b.tools, func(known tool) bool { return known.Name == call.Name }); at < 0 {
		output, outcome = fmt.Sprintf("The server runs no tool named %q.", call.Name), chats.OutcomeError
	} else {
		shown := &streamed{show: call.Progress}
		output, outcome = b.tools[at].run(call.Context, place{call: call, folder: call.Folder, output: shown}, call.Input)
		shown.stop()
	}

	entry, err := call.Finish(output, outcome)

	return callResult{Entry: entry}, err
}

// define makes a tool from a function and the type of its input. It panics on
// an input type that has no schema, which is a mistake in the tool.
func define[I any](name, description string, run func(context.Context, place, I) (string, chats.Outcome)) tool {
	schema, err := jsonschema.For[I](nil)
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

			// Validate required properties only when schema requires fields;
			// json.Unmarshal accepts omitted required fields as zero values.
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

// streamed passes a running command's output on in batches, as text.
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

// flush shows what has gathered, up to the last whole character: a write can
// end in the middle of one, and the rest of it comes with the next.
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
