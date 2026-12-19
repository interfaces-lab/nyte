// Package broker runs the tools agents call. It serves the server's own tools
// (files, shell commands and jobs, code navigation, subagents and other
// chats) and passes every other tool to the extension that registered it. A
// run calls a tool with tools.call or tools.run, and a script calls one
// inside another with tools.nest. The broker records each result in the run's
// chat.
package broker

import (
	"context"
	"encoding/base64"
	"encoding/json/v2"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/modules/extensions"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	showEvery = 50 * time.Millisecond
	showLimit = 64 << 10
)

type tool struct {
	meta extensions.Tool
	run  func(ctx context.Context, call *chats.ToolCall, input api.JSONObject) (string, chats.Outcome)
}

// Broker holds the tools a run can call and runs them.
type Broker struct {
	chats      *chats.Chats
	files      *workspace.Workspace
	terminals  *terminals.Terminals
	activity   *activity.Activity
	extensions *extensions.Extensions
	language   *language.Language
	models     *models.Models
	home       string
	listed     []extensions.Tool
	tools      map[string]tool

	mu   sync.Mutex
	jobs map[id.Terminal]id.Chat
}

type listParams struct {
	api.Object

	Run *id.Run `json:"run,omitzero" jsonschema:"the run to offer the tools to; it is offered only the tools of the kinds its chat allows"`
}

type listResult struct {
	api.Object

	Tools []extensions.Tool `json:"tools"`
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

type nestParams struct {
	api.Object

	Run    id.Run         `json:"run"`
	Parent string         `json:"parent" jsonschema:"the ID of the call to run it inside, which the run is running now"`
	Name   string         `json:"name"`
	Input  api.JSONObject `json:"input"`
}

type nestResult struct {
	api.Object

	Call    string        `json:"call" jsonschema:"the ID the server gave the call: parent's, a colon and its number"`
	Output  string        `json:"output"`
	Outcome chats.Outcome `json:"outcome"`
}

type runToolResult struct {
	api.Object

	Output  string        `json:"output"`
	Outcome chats.Outcome `json:"outcome"`
	Edits   []chats.Write `json:"edits,omitzero"`
}

// New makes the broker. home is the owner's home: where a chat with no folder
// runs its commands and reads its relative paths, and what ~ stands for.
func New(c *chats.Chats, files *workspace.Workspace, terms *terminals.Terminals, act *activity.Activity, ext *extensions.Extensions, lang *language.Language, catalog *models.Models, home string) *Broker {
	b := &Broker{
		home:       home,
		models:     catalog,
		chats:      c,
		files:      files,
		terminals:  terms,
		activity:   act,
		extensions: ext,
		language:   lang,
		tools:      map[string]tool{},
		jobs:       map[id.Terminal]id.Chat{},
	}

	for _, t := range []tool{
		bind(extensions.Tool{Name: "delegate", Kind: chats.ToolDelegate, Title: "Delegate", Subject: "task", Description: "Hand a task to another agent, which works on it in a chat of its own with the same folder. The result is its report: the last thing it wrote, and an error if it failed. Without background, the call waits for the report until the owner sends a message, then says the agent is still working, and the report arrives later as a message. With isolated, when a call that waited ends, the copy's changes are applied to this folder, except files changed here meanwhile, which the result names. Stopping this run stops the agents it delegated to. In a reply, link an agent as [short title](agent:<chat ID>), which the owner can open."}, b.delegate),
		bind(extensions.Tool{Name: "send", Kind: chats.ToolDelegate, Title: "Send", Subject: "chat", Description: "Send a message to a subagent this chat started. It joins the subagent's run if it is working, or starts one. Its report arrives as a message, unless await takes it. Stopping this run stops the subagent."}, b.send),
		bind(extensions.Tool{Name: "await", Kind: chats.ToolDelegate, Title: "Await", Subject: "chat", Description: "Wait for a subagent this chat started to finish, and answer with its report. If timeout passes or the owner sends a message first, it answers that the subagent is still working, and the report arrives later as a message. A report await took doesn't also arrive as a message."}, b.await),
		bind(extensions.Tool{Name: "read_agent", Kind: chats.ToolDelegate, Title: "Read agent", Subject: "chat", Description: "Read a subagent's transcript, oldest first: what it was asked, what it wrote, and its tool calls and results, each cut at 512 bytes. It keeps the first 4 KB and the last 12 KB."}, b.readAgent),
		bind(extensions.Tool{Name: "stop", Kind: chats.ToolDelegate, Title: "Stop agent", Subject: "chat", Description: "Stop a subagent this chat started, and answer once it has stopped. A stopped subagent sends no report; send gives it work again."}, b.stop),
		bind(extensions.Tool{Name: "read", Kind: chats.ToolRead, Title: "Read", Subject: "path", Description: "Read a text file or an image. Each line comes back as its number, a tab and its text, so a reply can cite path:line; copy text for edit without the number and the tab. It reads up to limit lines or 32 KB from offset, cuts lines longer than 2000 bytes and says how much it cut, and when the file goes on, ends with how many lines are left and the offset to continue from. A PNG, JPEG, GIF or WebP image comes back as the image, scaled to fit 2000 pixels a side. Other binary files are refused."}, b.readFile),
		bind(extensions.Tool{Name: "list", Kind: chats.ToolList, Title: "List", Subject: "path", Description: "List a folder, one entry per line in name order, a folder's name ending in /. Entries git ignores are left out and named on the last line, unless the folder itself is ignored."}, b.listFolder),
		bind(extensions.Tool{Name: "edit", Kind: chats.ToolEdit, Title: "Edit", Subject: "path", Description: "Change a file's text by replacing old with new, or make a file and the folders above it. Prefer it to shell for changing files: the change is recorded as this chat's, and the owner sees what it changed."}, b.edit),
		bind(extensions.Tool{Name: "shell", Kind: chats.ToolShell, Title: "Shell", Subject: "command", Description: "Run a command line with /bin/sh and return its stdout and stderr together, keeping the first 8 KB and the last 24 KB. A nonzero exit is an error. Processes it leaves in the background end when it returns. With background, a command still running after a second goes on as a job in a terminal of this chat, after this run too, and the call returns the job's ID and its output so far. Read or stop it with job; the owner sees it and can stop it too."}, b.shell),
		bind(extensions.Tool{Name: "job", Kind: chats.ToolShell, Title: "Job", Subject: "id", Description: "Read a job that shell started: whether it is running or its exit code, and its terminal's text, keeping the first 8 KB and the last 24 KB."}, b.job),
		bind(extensions.Tool{Name: "thread_start", Kind: chats.ToolOther, Title: "Start chat", Subject: "title", Description: "Start a top-level chat. Not delegation: it doesn't report back. `prompt` is all it knows. Omit `workspace` and `model` to inherit yours. `thread_list` shows whether it is still working."}, b.threadStart),
		bind(extensions.Tool{Name: "thread_list", Kind: chats.ToolOther, Title: "List chats", Subject: "query", Description: "List other top-level chats, newest first, in this folder unless `everywhere`."}, b.threadList),
		bind(extensions.Tool{Name: "code_definition", Kind: chats.ToolRead, Title: "Find definition", Subject: "path", Description: "Find where a symbol is defined, using the workspace's language servers (TypeScript, Python, Go, Rust, C and more). Answers path:line:column per definition."}, b.codeDefinition),
		bind(extensions.Tool{Name: "code_references", Kind: chats.ToolRead, Title: "Find references", Subject: "path", Description: "Find every reference to a symbol, its declaration included. Answers path:line:column per reference."}, b.codeReferences),
		bind(extensions.Tool{Name: "code_diagnostics", Kind: chats.ToolRead, Title: "Check diagnostics", Subject: "path", Description: "List the compiler and analyzer errors and warnings for a file as it is on disk."}, b.codeDiagnostics),
		bind(extensions.Tool{Name: "code_rename", Kind: chats.ToolEdit, Title: "Rename symbol", Subject: "path", Description: "Rename a symbol everywhere the language servers find it, and write the edited files. Changes nothing when a file changed since a server read it."}, b.codeRename),
	} {
		b.tools[t.meta.Name] = t
		b.listed = append(b.listed, t.meta)
		ext.Reserve(t.meta.Name)
	}

	c.Present(b)
	return b
}

// Methods returns the API methods the broker serves.
func (b *Broker) Methods() []api.Method {
	return []api.Method{
		api.Define("tools.list", "List the tools a run can call: the server's own and those of the extensions registered now, each with a description and the JSON Schema of its input, to offer them to the model, and how a client shows its calls: kind says what it does (read, list, search, edit, shell, fetch, browse, render, ask, delegate, script or other), title what to call it, subject the input property naming what a call acts on, extension the extension that runs it, and exposure code a tool not to offer the model, which a script reaches with tools.nest. work.watch shows each call's step with the same kind, title and extension. A run reads the list when it is claimed, so an extension registered later is offered from the next run. With run, the run is listed only the tools of the kinds its chat allows, which chats.create took as tools, and a call it makes to a tool of any other kind, through tools.call, tools.run or tools.nest, gets an error result saying the chat can't use it. Only a chat the owner started is listed the tools that start other chats or work with them (delegate, send, await, read_agent, stop, thread_start and thread_list): a subagent or a side chat is not, and its call to one gets an error result, so agents never nest. For a run that may use them, delegate's and thread_start's descriptions end with the models a chat can be started on now, by provider, so the model names one without searching for it.", b.list, api.Repeatable),
		api.Define("tools.call", "Run one of the run's open tool calls and record its result. The call must already be saved by runs.append; its part names the tool and carries the input. Only the connection holding the run's claim can call it, and each call runs once: calling it again is refused. The request stays open while the tool runs and answers with the result's entry. A tool the server doesn't run, or input the tool doesn't accept, is recorded as an error result, so the model can correct it; tools.list names the tools, and runs.result records a tool the engine ran itself. The tool's processes are ended when the request is canceled, or when the run is stopped, fails or is let go; what the tool printed until then is the result.", b.call),
		api.Define("tools.nest", "Run a tool inside an open tool call, for a tool that calls tools, such as a script. Only the connection running parent may call it: the one holding the run's claim, or the extension answering parent. The server names the call parent's ID, a colon and its number from 0, runs it as tools.call would, and records it on parent's result, not as a step of its own: work.watch shows it in the step's calls, and entries.read in the result's. A call made inside a nested call is refused. Files it writes count as parent's. It is canceled when parent ends, and its outcome is then stopped.", b.nest),
		api.Define("tools.run", "Run a server broker tool directly for a claimed run without requiring a pre-saved runs.append tool call, returning output, outcome, and raw edits. Used by external engines bridging broker tools over MCP. Streams live output under call when provided and cancels on runs.stop.", b.runTool),
	}
}

func (b *Broker) list(ctx context.Context, _ api.Caller, p listParams) (listResult, error) {
	tools := slices.Concat(b.listed, b.extensions.Tools())
	if p.Run == nil {
		return listResult{Tools: tools}, nil
	}
	reach, err := b.chats.Reach(ctx, *p.Run)
	if err != nil {
		return listResult{}, err
	}
	tools = slices.DeleteFunc(tools, func(listed extensions.Tool) bool {
		return !chats.Allows(reach.Kinds, listed.Kind) || (!reach.Agents && reachesChats(listed.Name, listed.Kind))
	})
	// The tools that start a chat name its model, so they carry the models on
	// offer: a model can't otherwise learn their IDs without searching for them.
	menu, err := b.models.Menu(ctx)
	if err != nil || menu == "" {
		return listResult{Tools: tools}, err
	}
	for i, listed := range tools {
		if listed.Name == "delegate" || listed.Name == "thread_start" {
			tools[i].Description += "\n\n" + menu
		}
	}
	return listResult{Tools: tools}, nil
}

// reachesChats reports whether a tool starts other chats or works with them,
// which only a chat the owner started may use: a subagent or a side chat
// starts no agents, so agents never nest.
func reachesChats(name string, kind chats.ToolKind) bool {
	return kind == chats.ToolDelegate || name == "thread_start" || name == "thread_list"
}

// Present says how a client shows a call to the tool name: its kind, its
// title and the extension that runs it. It reports false for a tool nobody
// serves.
func (b *Broker) Present(name string) (chats.ToolView, bool) {
	if t, ok := b.tools[name]; ok {
		return chats.ToolView{Kind: t.meta.Kind, Title: t.meta.Title, Subject: t.meta.Subject}, true
	}
	for _, t := range b.extensions.Tools() {
		if t.Name == name {
			return chats.ToolView{Kind: t.Kind, Title: t.Title, Extension: t.Extension, Subject: t.Subject}, true
		}
	}
	return chats.ToolView{}, false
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

	output, outcome := b.execute(call, p.Name, p.Input)
	call.Release()
	return runToolResult{Output: output, Outcome: outcome, Edits: call.Writes()}, nil
}

func (b *Broker) nest(ctx context.Context, engine api.Engine, p nestParams) (nestResult, error) {
	call, err := b.chats.StartNested(ctx, engine, p.Run, p.Parent, p.Name, p.Input, func(tool string) bool {
		return b.extensions.Answers(tool, engine.Connection)
	})
	if err != nil {
		return nestResult{}, err
	}

	output, outcome := b.execute(call, p.Name, p.Input)
	call.Settle(output, outcome)
	return nestResult{Call: call.ID, Output: output, Outcome: outcome}, nil
}

func (b *Broker) execute(call *chats.ToolCall, name string, input api.JSONObject) (string, chats.Outcome) {
	if view, ok := b.Present(name); ok {
		reach := call.Reach()
		if !chats.Allows(reach.Kinds, view.Kind) {
			return fmt.Sprintf("This chat can't use %s tools.", view.Kind), chats.OutcomeError
		}
		if !reach.Agents && reachesChats(name, view.Kind) {
			return fmt.Sprintf("Only a chat the owner started can use %s, not a subagent or a side chat. Do the work here instead.", name), chats.OutcomeError
		}
	}
	if t, ok := b.tools[name]; ok {
		return t.run(call.Context, call, input)
	}

	progress := newStreamed(call)
	defer progress.stop()

	result, ok := b.extensions.Run(call.Context, extensions.Call{Tool: name, Input: input, Chat: call.Chat(), Run: call.Run(), Call: call.ID, Folder: call.Folder}, func(chunk string) {
		_, _ = progress.Write([]byte(chunk))
	})
	if !ok {
		return fmt.Sprintf("The server runs no tool named %q, and no extension registered one.", name), chats.OutcomeError
	}
	for _, edit := range result.Edits {
		call.Wrote(edit)
	}
	lines := []string{result.Output}
	for _, img := range result.Images {
		data, err := base64.StdEncoding.DecodeString(img.Data)
		line := ""
		if err == nil {
			line, err = call.Image(data, img.Name)
		}
		if err != nil {
			line = fmt.Sprintf("[An image the tool returned was left out: %v.]", err)
		}
		lines = append(lines, line)
	}
	return strings.Join(slices.DeleteFunc(lines, func(line string) bool { return line == "" }), "\n\n"), result.Outcome
}

// bind makes a tool of run, whose input is I: the model is offered I's JSON
// Schema, and input that doesn't fit it is an error result.
func bind[I any](meta extensions.Tool, run func(context.Context, *chats.ToolCall, I) (string, chats.Outcome)) tool {
	schema, err := jsonschema.For[I](&jsonschema.ForOptions{TypeSchemas: map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[id.Chat]():     id.Chat{}.JSONSchema(),
		reflect.TypeFor[id.Terminal](): id.Terminal{}.JSONSchema(),
		reflect.TypeFor[lineNumber]():  {Type: "integer", Minimum: new(1.0)},
		reflect.TypeFor[count]():       {Type: "integer", Minimum: new(0.0)},
		reflect.TypeFor[nonBlank]():    {Type: "string", Pattern: `\S`},
	}})
	var accepts *jsonschema.Resolved
	if err == nil {
		accepts, err = schema.Resolve(nil)
	}
	if err == nil {
		meta.Input, err = json.Marshal(schema)
	}
	if err != nil {
		panic(fmt.Sprintf("broker: tool %s: %v", meta.Name, err))
	}

	return tool{
		meta: meta,
		run: func(ctx context.Context, call *chats.ToolCall, raw api.JSONObject) (string, chats.Outcome) {
			var (
				instance any
				input    I
			)
			err := json.Unmarshal(raw, &instance)
			if err == nil {
				err = accepts.Validate(instance)
			}
			if err == nil {
				err = json.Unmarshal(raw, &input)
			}
			if err != nil {
				return "The input doesn't fit " + meta.Name + ": " + err.Error(), chats.OutcomeError
			}
			return run(ctx, call, input)
		},
	}
}

// lineNumber is a line of a file, counted from 1. count is zero or more, and
// nonBlank is text with more than spaces in it.
type (
	lineNumber int
	count      int
	nonBlank   string
)

// streamed shows what a tool prints while it runs: what is written to it
// goes to show at most every showEvery, cut on whole characters, until
// showLimit bytes have gone.
type streamed struct {
	show     func(output string)
	canceled <-chan struct{}
	// showing holds a token while show runs.
	showing chan struct{}

	mu      sync.Mutex
	pending []byte
	shown   int
	timer   *time.Timer
	stopped bool
}

func newStreamed(call *chats.ToolCall) *streamed {
	return &streamed{show: call.Progress, canceled: call.Context.Done(), showing: make(chan struct{}, 1)}
}

func (s *streamed) Write(output []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.stopped && s.shown+len(s.pending) < showLimit {
		s.pending = append(s.pending, output...)
		if s.timer == nil {
			s.timer = time.AfterFunc(showEvery, s.flush)
		}
	}
	return len(output), nil
}

func (s *streamed) flush() {
	s.showing <- struct{}{}
	defer func() { <-s.showing }()

	s.mu.Lock()
	s.timer = nil
	whole := runeEnd(s.pending)
	output := strings.ToValidUTF8(string(s.pending[:whole]), "\uFFFD")
	s.pending = append(s.pending[:0], s.pending[whole:]...)
	s.shown += whole
	stopped := s.stopped
	s.mu.Unlock()

	if !stopped && output != "" {
		s.show(output)
	}
}

// stop shows nothing more. It waits for a show in flight to end, so nothing
// shows after the call's result. Once the call is canceled it stops waiting,
// because the show in flight may itself be waiting for the call to end.
func (s *streamed) stop() {
	s.mu.Lock()
	s.stopped = true
	if s.timer != nil {
		s.timer.Stop()
	}
	s.mu.Unlock()

	select {
	case s.showing <- struct{}{}:
		<-s.showing
	case <-s.canceled:
	}
}

// runeEnd returns the length of text without a character cut short at its
// end.
func runeEnd[T string | []byte](text T) int {
	for back := 1; back <= utf8.UTFMax && back <= len(text); back++ {
		if at := len(text) - back; utf8.RuneStart(text[at]) {
			if !utf8.FullRuneInString(string(text[at:])) {
				return at
			}
			break
		}
	}
	return len(text)
}
