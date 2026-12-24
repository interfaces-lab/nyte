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
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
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

type Broker struct {
	chats      *chats.Chats
	files      *workspace.Workspace
	terminals  *terminals.Terminals
	activity   *activity.Activity
	extensions *extensions.Extensions
	language   *language.Language
	models     *models.Models
	trees      *tree.Ledger
	home       string
	env        agentenv.Env
	listed     []extensions.Tool
	tools      map[string]tool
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

	Run    id.Run         `json:"run"`
	Call   string         `json:"call,omitzero" jsonschema:"the ID the engine will save the call under, so its step names the chat the tool delegated to"`
	Parent string         `json:"parent,omitzero" jsonschema:"in place of call, the ID the engine will save the agent's own call under when the agent runs this tool inside it, such as from a script"`
	Name   string         `json:"name"`
	Input  api.JSONObject `json:"input"`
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

func New(c *chats.Chats, files *workspace.Workspace, terms *terminals.Terminals, act *activity.Activity, ext *extensions.Extensions, lang *language.Language, catalog *models.Models, trees *tree.Ledger, home string, env agentenv.Env) *Broker {
	b := &Broker{
		trees:      trees,
		home:       home,
		env:        env,
		models:     catalog,
		chats:      c,
		files:      files,
		terminals:  terms,
		activity:   act,
		extensions: ext,
		language:   lang,
		tools:      map[string]tool{},
	}

	for _, t := range []tool{
		bind(extensions.Tool{Name: "delegate", Kind: chats.ToolDelegate, Title: "Delegate", Subject: "task", Description: "Start a subagent on a task, in a chat of its own with the same folder, and wait for its report. If timeout passes or the owner sends a message first, the report arrives later as a message. Give agents that run at once their own files, or a worktree each. Link one in a reply as [short title](agent:<chat ID>)."}, b.delegate),
		bind(extensions.Tool{Name: "send", Kind: chats.ToolDelegate, Title: "Send", Subject: "chat", Description: "Send a message to a subagent, joining its run or starting one. Its report arrives as a message."}, b.send),
		bind(extensions.Tool{Name: "await", Kind: chats.ToolDelegate, Title: "Await", Subject: "chat", Description: "Wait for a subagent's report. If timeout passes or the owner sends a message first, it arrives later as a message."}, b.await),
		bind(extensions.Tool{Name: "read_agent", Kind: chats.ToolDelegate, Title: "Read agent", Subject: "chat", Description: "Read a subagent's transcript, shortened to its start and latest steps."}, b.readAgent),
		bind(extensions.Tool{Name: "stop", Kind: chats.ToolDelegate, Title: "Stop agent", Subject: "chat", Description: "Stop a subagent. send gives it work again."}, b.stop),
		bind(extensions.Tool{Name: "read", Kind: chats.ToolRead, Title: "Read", Subject: "path", Description: "Read a text file or an image. Each line comes back as its number, a tab and its text; leave out the number and tab when copying text for edit. Stops at 2000 lines or 32 KB; continue with offset."}, b.readFile),
		bind(extensions.Tool{Name: "list", Kind: chats.ToolList, Title: "List", Subject: "path", Description: "List a folder. Entries git ignores are left out."}, b.listFolder),
		bind(extensions.Tool{Name: "edit", Kind: chats.ToolEdit, Title: "Edit", Subject: "path", Description: "Replace old with new in a file, or make a file. Use it instead of shell to change files, so the owner sees what changed."}, b.edit),
		bind(extensions.Tool{Name: "shell", Kind: chats.ToolShell, Title: "Shell", Subject: "command", Description: "Run a command with /bin/sh. Returns stdout and stderr, cut to the first 8 KB and last 24 KB. Processes left running end when it returns; set background to keep a command going as a job, whose result arrives as a message once it ends."}, b.shell),
		bind(extensions.Tool{Name: "job", Kind: chats.ToolShell, Title: "Job", Subject: "id", Description: "Read a background job's state and output, or stop it."}, b.job),
		bind(extensions.Tool{Name: "thread_start", Kind: chats.ToolOther, Title: "Start chat", Subject: "title", Description: "Start a separate top-level chat, which doesn't report back. `prompt` is all it knows. Models are named as in `delegate`."}, b.threadStart),
		bind(extensions.Tool{Name: "thread_list", Kind: chats.ToolOther, Title: "List chats", Subject: "query", Description: "List other top-level chats, newest first, in this folder unless `everywhere`."}, b.threadList),
		bind(extensions.Tool{Name: "code_definition", Exposure: extensions.ExposureCode, Kind: chats.ToolRead, Title: "Find definition", Subject: "path", Description: "Find where a symbol is defined, using the workspace's language servers (TypeScript, Python, Go, Rust, C and more). Answers path:line:column per definition."}, b.codeDefinition),
		bind(extensions.Tool{Name: "code_references", Exposure: extensions.ExposureCode, Kind: chats.ToolRead, Title: "Find references", Subject: "path", Description: "Find every reference to a symbol, its declaration included. Answers path:line:column per reference."}, b.codeReferences),
		bind(extensions.Tool{Name: "code_diagnostics", Exposure: extensions.ExposureCode, Kind: chats.ToolRead, Title: "Check diagnostics", Subject: "path", Description: "List the compiler and analyzer errors and warnings for a file as it is on disk."}, b.codeDiagnostics),
		bind(extensions.Tool{Name: "code_rename", Exposure: extensions.ExposureCode, Kind: chats.ToolEdit, Title: "Rename symbol", Subject: "path", Description: "Rename a symbol everywhere the language servers find it, and write the edited files. Changes nothing when a file changed since a server read it."}, b.codeRename),
	} {
		b.tools[t.meta.Name] = t
		b.listed = append(b.listed, t.meta)
		ext.Reserve(t.meta.Name)
	}

	return b
}

func (b *Broker) Methods() []api.Method {
	return []api.Method{
		api.Define("tools.list", "List the tools a run can call: the server's own and those of the extensions registered now, each with a description and the JSON Schema of its input, to offer them to the model, and how a client shows its calls: kind says what it does (read, list, search, edit, shell, fetch, browse, render, ask, delegate, script or other), title what to call it, subject the input property naming what a call acts on, extension the extension that runs it, and exposure code a tool not to offer the model, which a script reaches with tools.nest. work.watch shows each call's step with the same kind, title and extension. A run reads the list when it is claimed, so an extension registered later is offered from the next run. With run, the run is listed only the tools of the kinds its chat allows, which chats.create took as tools, and a call it makes to a tool of any other kind, through tools.call, tools.run or tools.nest, gets an error result saying the chat can't use it. Only a chat the owner started is listed the tools that start other chats or work with them (delegate, send, await, read_agent, stop, thread_start and thread_list): a subagent or a side chat is not, and its call to one gets an error result, so agents never nest. For a run that may use them, delegate's description ends with the models a chat can be started on now, by provider, so the model names one without searching for it.", b.list, api.Repeatable),
		api.Define("tools.call", "Run one of the run's open tool calls and record its result. The call must already be saved by runs.append; its part names the tool and carries the input. Only the connection holding the run's claim can call it, and each call runs once: calling it again is refused. The request stays open while the tool runs and answers with the result's entry. A tool the server doesn't run, or input the tool doesn't accept, is recorded as an error result, so the model can correct it; tools.list names the tools, and runs.result records a tool the engine ran itself. The tool's processes are ended when the request is canceled, or when the run is stopped, fails or is let go; what the tool printed until then is the result.", b.call),
		api.Define("tools.nest", "Run a tool inside an open tool call, for a tool that calls tools, such as a script. Only the connection running parent may call it: the one holding the run's claim, or the extension answering parent. The server names the call parent's ID, a colon and its number from 0, runs it as tools.call would, and records it on parent's result, not as a step of its own: work.watch shows it in the step's calls, and entries.read in the result's. A call made inside a nested call is refused. Files it writes count as parent's. It is canceled when parent ends, and its outcome is then stopped.", b.nest),
		api.Define("tools.run", "Run a server broker tool directly for a claimed run without requiring a pre-saved runs.append tool call, returning output, outcome, and raw edits. Used by external engines bridging broker tools over MCP. Streams live output under call when provided and cancels on runs.stop. The chat it delegates to is recorded on call's result, and with parent the whole call is recorded inside parent's, as tools.nest records one: work.watch and live show both before the result is saved. Canceling the request while the run goes on moves a subagent it waits for to the background, and its report arrives as a message.", b.runTool),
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
	menu, err := b.models.Menu(ctx)
	if err != nil || menu == "" {
		return listResult{Tools: tools}, err
	}
	for i, listed := range tools {
		if listed.Name == "delegate" {
			tools[i].Description += "\n\n" + menu
		}
	}
	return listResult{Tools: tools}, nil
}

func reachesChats(name string, kind chats.ToolKind) bool {
	return kind == chats.ToolDelegate || name == "thread_start" || name == "thread_list"
}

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
	call, err := b.chats.StartTool(ctx, engine, p.Run, chats.Part{Type: chats.PartToolCall, ID: p.Call, Name: p.Name, Input: p.Input}, p.Parent)
	if err != nil {
		return runToolResult{}, err
	}

	output, outcome := b.execute(call, p.Name, p.Input)
	call.Settle(output, outcome)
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

type (
	lineNumber int
	count      int
	nonBlank   string
)

type streamed struct {
	show     func(output string)
	canceled <-chan struct{}
	showing  chan struct{}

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
