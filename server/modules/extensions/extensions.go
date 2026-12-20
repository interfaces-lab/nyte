// Package extensions lets programs add to the server while they stay
// connected: tools for agents, slash commands, settings, prompt sections and
// skills. An extension registers with extensions.register and serves the
// calls of its tools and commands on the same connection. The package also
// keeps the owner's MCP servers, which the engine runs and registers as
// extensions.
package extensions

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/modules/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

var (
	errWithdrawn = errors.New("the extension's registration ended")
	toolName     = regexp.MustCompile("^[a-z][a-z0-9_]{0,63}$")
)

// Tool is a tool a run can call, as tools.list lists it: the server's own or
// an extension's.
type Tool struct {
	Name        string         `json:"name" jsonschema:"lowercase letters, digits and underscores, starting with a letter, at most 64 bytes, unique among the server's tools and every extension's"`
	Title       string         `json:"title,omitzero" jsonschema:"what a client calls the tool, such as Read or Open page"`
	Description string         `json:"description" jsonschema:"what the model is told the tool does"`
	Input       api.JSONObject `json:"input" jsonschema:"the JSON Schema of the tool's input, an object"`
	Kind        chats.ToolKind `json:"kind,omitzero" jsonschema:"what the tool does, for a client to choose how to show it; other when left out"`
	Subject     string         `json:"subject,omitzero" jsonschema:"the input property that names what a call acts on, such as path, command or url; a client shows its value beside the title"`
	Extension   string         `json:"extension,omitzero" jsonschema:"the extension that runs it; absent for the server's own tools"`
	Exposure    Exposure       `json:"exposure,omitzero" jsonschema:"who calls it: model, offered to the model, or code, reached only from a tool that runs tools with tools.nest, such as a script; model when left out"`
	// StreamsInput has the engine show a call's input while the model
	// writes it, for a client to draw from before the call runs.
	StreamsInput bool `json:"streams_input,omitzero" jsonschema:"show each call's input as the live item tool_input while the model writes it, so a client can draw from it before the call runs"`
}

// Exposure says who calls a tool: the model, or only code a tool runs.
type Exposure string

const (
	// ExposureModel is a tool offered to the model.
	ExposureModel Exposure = "model"
	// ExposureCode is a tool reached only from a tool that runs tools, such
	// as a script.
	ExposureCode Exposure = "code"
)

// JSONSchema returns the JSON Schema the API checks an Exposure against.
func (Exposure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ExposureModel, ExposureCode}}
}

// Command is a command the owner runs by typing a slash and its name.
type Command struct {
	Name        string          `json:"name" jsonschema:"what follows the /, lowercase letters, digits, underscores and dashes"`
	Description string          `json:"description"`
	Hint        string          `json:"hint,omitzero" jsonschema:"what to type after the name, such as [instructions]"`
	TakesText   bool            `json:"takes_text,omitzero" jsonschema:"wait for text after the name before running; a hint or options imply this"`
	Options     []CommandOption `json:"options,omitzero" jsonschema:"suggested arguments in display order; clients filter by value or label prefix"`
}

// CommandOption is an argument a command suggests.
type CommandOption struct {
	Value       string `json:"value" jsonschema:"the complete text to insert after the command name"`
	Label       string `json:"label" jsonschema:"the name shown in the suggestions menu"`
	Description string `json:"description,omitzero"`
}

// Prompt is a section an extension adds to every run's system prompt.
type Prompt struct {
	// ID names the section. It is unique in the extension.
	ID    string `json:"id"`
	Order int    `json:"order" jsonschema:"where it goes among the sections, lower first: the folder's context files are 10 and the skills 90"`
	// Text is the section as the model reads it.
	Text string `json:"text"`
}

// Manifest describes an extension as extensions.register takes it: its name,
// and the tools, commands, settings, prompt sections and skills it adds.
type Manifest struct {
	api.Object
	Name        Name                   `json:"name"`
	Title       string                 `json:"title,omitzero"`
	Version     string                 `json:"version,omitzero"`
	Description string                 `json:"description,omitzero"`
	Tools       []Tool                 `json:"tools,omitzero"`
	Commands    []Command              `json:"commands,omitzero"`
	Settings    []settings.Declaration `json:"settings,omitzero"`
	Sections    []settings.Section     `json:"settings_sections,omitzero" jsonschema:"icons for the sections its settings name"`
	Prompts     []Prompt               `json:"prompts,omitzero" jsonschema:"sections of every run's system prompt, each ID unique in the extension"`
	Skills      []string               `json:"skills,omitzero" jsonschema:"absolute paths of skill folders, each holding a SKILL.md; folders inside one that hold their own are skills too"`
}

// Name is an extension's name: lowercase letters, digits and underscores,
// starting with a letter, at most 40 bytes.
type Name string

// JSONSchema returns the JSON Schema the API checks a Name against.
func (Name) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[a-z][a-z0-9_]{0,39}$"}
}

// Registered is an event of extensions.register: the values of the
// extension's settings, sent once it is registered and whenever one changes.
type Registered struct {
	api.Object
	Settings map[string]api.JSON `json:"settings" jsonschema:"every setting the extension declared, by ID, with its value now, secrets included; a secret nobody has set is left out"`
}

// Call is a call of an extension's tool, as [Extensions.Run] takes it.
type Call struct {
	// Tool is the name of the tool.
	Tool string `json:"tool"`
	// Input is what the model gave the tool.
	Input api.JSONObject `json:"input"`
	// Chat and Run are the chat and run that call the tool.
	Chat id.Chat `json:"chat"`
	Run  id.Run  `json:"run"`
	// Call is the ID of the tool call in the run.
	Call string `json:"call"`
	// Folder is the folder the chat works in, when it has one.
	Folder string `json:"folder,omitzero"`
}

type toolParams struct {
	api.Object
	Extension string         `json:"extension"`
	Tool      string         `json:"tool"`
	Input     api.JSONObject `json:"input"`
	Chat      id.Chat        `json:"chat"`
	Run       id.Run         `json:"run"`
	Call      string         `json:"call"`
	Folder    string         `json:"folder,omitzero"`
}

type toolOutput struct {
	api.Object
	Output string `json:"output" jsonschema:"output to add to what the call shows while it runs"`
}

type toolResult struct {
	api.Object
	Output  string        `json:"output"`
	Outcome chats.Outcome `json:"outcome,omitzero" jsonschema:"ok when left out"`
	Edits   []chats.Write `json:"edits,omitzero" jsonschema:"the files the call wrote, each with its text before and after, for the run's change card"`
	Images  []Image       `json:"images,omitzero" jsonschema:"images for the model to see with the result, at most 8: PNG, JPEG, GIF or WebP of up to 20 MB each, scaled to fit 2000 pixels a side; one the server can't keep is named in the result's text instead"`
}

// Image is an image a tool returned.
type Image struct {
	Data string `json:"data" jsonschema:"the image's bytes in base64"`
	Name string `json:"name,omitzero" jsonschema:"a file name to show it by"`
}

// Result is what an extension's tool answered for a call.
type Result struct {
	// Output is the text the model is given.
	Output string
	// Outcome says how the call ended. It is never empty.
	Outcome chats.Outcome
	// Edits are the files the call wrote, each with its text before and
	// after.
	Edits []chats.Write
	// Images are images for the model to see with Output.
	Images []Image
}

type commandParams struct {
	api.Object
	Extension string   `json:"extension"`
	Command   string   `json:"command"`
	Text      string   `json:"text,omitzero"`
	Chat      *id.Chat `json:"chat,omitzero"`
	Folder    string   `json:"folder,omitzero"`
}

type commandResult struct {
	api.Object
	Send   string `json:"send,omitzero" jsonschema:"a message the server sends to the chat as the owner's"`
	Notice string `json:"notice,omitzero" jsonschema:"a line to show the owner"`
}

type registration struct {
	name       string
	connection uint64
	tools      []Tool
	commands   []Command
	accepts    map[string]*jsonschema.Resolved
	sections   []resources.Section
	skills     []resources.Skill
	answerer   api.Answerer
	ctx        context.Context
	cancel     context.CancelFunc
}

type snapshot struct {
	tools    []Tool
	commands []Listed
	added    resources.Added
}

// Extensions is the service that keeps the registered extensions and the
// owner's MCP servers.
type Extensions struct {
	store    *store.Store
	settings *settings.Settings
	chats    *chats.Chats
	service  *api.Service
	toolCall api.Callback[toolParams, toolOutput, toolResult]
	cmdCall  api.Callback[commandParams, api.None, commandResult]

	mu        sync.Mutex
	reserved  []string
	byName    map[string]*registration
	byTool    map[string]*registration
	byCommand map[string]*registration
	snap      snapshot
	reports   map[MCPName]mcpReportParams
	changed   chan struct{}

	mcpEngine mcpEngine
	signIns   *models.SignIns
}

// New returns the service. It keeps the MCP servers in s, declares the
// extensions' settings in settings, and sends the messages their commands ask
// for through chats.
func New(s *store.Store, settings *settings.Settings, chats *chats.Chats) *Extensions {
	service := api.NewService[api.Engine]("extension", "What an extension does for the server while it holds extensions.register open on the same connection: run its tools and its commands. The server calls the connection that registered them.")
	mcp := api.NewService[api.Engine]("mcp", "What the engine does when the owner signs in to an MCP server or reconnects one. The owner's call of the same name brings each one to the latest engine connection that serves mcp. When none does, those calls fail.")
	return &Extensions{
		store: s, settings: settings, chats: chats, service: service,
		toolCall:  api.StreamCallback[toolParams, toolOutput, toolResult](service, "extension.tool", "Run one of the extension's tools for a run's tool call, with the input the model gave, which fits the tool's schema. Send output as events while it runs, and the owner sees it live. Answer with the result: its text, its outcome, the files it wrote and the images it returned for the model to see. The outcome is ok unless given: error for a failure the model should see, or stopped when the call was cut short. The server cancels the call when the run is stopped, so answer promptly then. A call whose connection goes before it answers is recorded with the outcome unknown, so a tool that must not run twice is never run again on its own."),
		cmdCall:   api.DefineCallback[commandParams, commandResult](service, "extension.command", "Run one of the extension's commands, with what the owner typed after its name and the chat it was typed in, when there is one. Answer with send to have the server send a message to that chat as the owner's, notice for a line to show the owner, or neither."),
		byName:    map[string]*registration{},
		byTool:    map[string]*registration{},
		byCommand: map[string]*registration{},
		snap:      snapshot{commands: []Listed{{Command: compact, Source: "server"}}},
		reports:   map[MCPName]mcpReportParams{},
		changed:   make(chan struct{}),
		mcpEngine: mcpEngine{
			service:   mcp,
			login:     api.StreamCallback[mcpLoginParams, models.Step, api.None](mcp, "mcp.login", "Sign in to the MCP server with this name over OAuth, under the ID the owner made. Send each step as an event. open carries the sign-in page's URL. paste says the owner may send back the address the browser ended on, with mcp.answer. waiting means there is nothing to do yet. Keep what the sign-in yields where only the engine reads it, reconnect the server, then answer. Fail with the reason when the sign-in can't finish. The server cancels the call when the owner cancels the sign-in, or when nobody has followed it for ten minutes."),
			answer:    api.DefineCallback[mcpAnswerParams, api.None](mcp, "mcp.answer", "Take the owner's answer to the paste step of the MCP sign-in with this ID. Refuse it when that sign-in isn't waiting for one."),
			reconnect: api.DefineCallback[mcpNameParams, api.None](mcp, "mcp.reconnect", "Stop the MCP server with this name and start it again."),
		},
		signIns: models.NewSignIns("mcp.login"),
	}
}

// Reserve keeps extensions from registering tools under names, which the
// server's own tools use.
func (e *Extensions) Reserve(names ...string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.reserved = append(e.reserved, names...)
}

// Methods returns the API methods the service serves.
func (e *Extensions) Methods() []api.Method {
	return []api.Method{
		e.service.Method(),
		api.Stream("extensions.register", "Add an extension to the server for as long as this call stays open: its tools to tools.list, its commands to commands.list, its settings to settings.watch, its prompt sections to every run's system prompt and its skills to every folder's catalog. The connection must serve the extension service, whose callbacks run its tools and commands. The first event says the server took it and carries its settings' values, and another follows whenever one of them changes. Registering a name that another registration holds takes the extension over, and the other call ends with a conflict. This lets a restarted extension replace the one whose connection hasn't gone yet. A tool name that the server or another extension uses is refused, and so is a setting ID that doesn't start with the extension's name and a dot. Cancel the call, or close the connection, to take it all away. A tool call it was running is recorded with the outcome unknown.", e.register),
		api.Define("commands.list", "Read the commands the owner can run by typing / and a name: the server's own, such as compact, and those of the extensions registered now, each with what to type after it and its source. A client adds its own, and offers the folder's skills from catalog.watch, which it sends in the message's text.", e.commands, api.Repeatable),
		api.Define("commands.run", "Run a command with what the owner typed after its name. compact compacts the chat, as chats.compact does, with the text as what the summary should keep, and answers with the compaction. An extension's command runs on the extension, which can have the server send a message to the chat as the owner's, under the ID given, or show a notice. A name commands.list doesn't have is not found.", e.run),
		api.Stream("mcp.watch", "Follow the MCP servers the owner added. Each comes with how it is started, whether it is disabled, how the model reaches its tools, and how it is doing: starting, connected with the tools it offers, needs_sign_in, failed with the reason, or off. The engine starts each one that isn't disabled and registers its tools as the extension named mcp__ and the server's name, so they appear in tools.list as that extension's. With the exposure codemode, the default, they are code tools that only scripts call. With direct, they are offered to the model. The first event lists them all. The call sends the whole list again whenever one is added, changed or removed, or how one is doing changes, and each event replaces what you hold. The engine follows it to start and stop them. Cancel the request to stop.", e.mcpWatch, api.Repeatable),
		api.Define("mcp.add", "Add an MCP server, or replace the one of the same name: a command the engine runs, speaking MCP over its stdin and stdout, or a url speaking it over HTTP. The engine starts it unless it is disabled, and its tools join tools.list once it has connected.", e.mcpAdd),
		api.Define("mcp.remove", "Remove an MCP server. The engine stops it and its tools leave tools.list. Removing one that isn't there changes nothing.", e.mcpRemove),
		api.Define("mcp.report", "Say how an MCP server the owner added is doing, for mcp.watch: starting, connected, needs_sign_in, failed with the reason, or off. A server's tools come from its registration as an extension, not from here.", e.mcpReport),
		e.mcpEngine.service.Method(),
		api.Stream("mcp.login", "Sign in to an MCP server that has a url and asks for OAuth, as mcp.watch shows with the state needs_sign_in. The caller makes the ID. The call sends each step of the sign-in as accounts.login does. open carries the URL of the server's sign-in page to open in a browser. paste says the browser's address can be sent back with mcp.answer, for when the page it ends on can't reach the server's machine. The last step is done or failed, and then the call answers. browser says where the browser is: host when it is on the server's machine, or elsewhere. The sign-in belongs to the ID, not to this call. Calling again with the same ID sends every step so far and follows it from there. A sign-in nobody follows is kept for ten minutes, then cancelled. mcp.cancel ends one at once. Once signed in, the server reconnects. What the sign-in yields is kept where only the engine reads it and is never given back by any method.", e.mcpLogin, api.Repeatable),
		api.Define("mcp.answer", "Answer the paste step of an MCP sign-in with the address the browser ended on.", e.mcpAnswer),
		api.Define("mcp.cancel", "End an MCP sign-in that hasn't finished. Its mcp.login calls get the step failed.", e.mcpCancel),
		api.Define("mcp.reconnect", "Stop an MCP server the owner added and start it again, as when it has stopped answering. One that is disabled is refused.", e.mcpReconnect),
	}
}

func (e *Extensions) register(ctx context.Context, engine api.Engine, m Manifest, emit func(Registered) error) (api.None, error) {
	answerer, ok := e.service.Peer(ctx)
	if !ok {
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: the connection doesn't serve extension; connect with ?serve=extension so the server can run the extension's tools and commands")
	}

	name := string(m.Name)
	if name == settings.Server {
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: name is %q, which the server's own settings use", name)
	}
	if err := settings.Check(name, m.Settings); err != nil {
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: %v", err)
	}

	mine := &registration{
		name:       name,
		connection: engine.Connection,
		tools:      make([]Tool, len(m.Tools)),
		commands:   slices.Clone(m.Commands),
		accepts:    make(map[string]*jsonschema.Resolved, len(m.Tools)),
		answerer:   answerer,
	}
	for i, tool := range m.Tools {
		var schema jsonschema.Schema
		switch {
		case !toolName.MatchString(tool.Name):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q isn't lowercase letters, digits and underscores, starting with a letter, at most 64 bytes", tool.Name)
		case json.Unmarshal(tool.Input, &schema) != nil || schema.Type != "object":
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q has an input schema that isn't an object's", tool.Name)
		case mine.accepts[tool.Name] != nil:
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q is declared twice", tool.Name)
		}
		resolved, err := schema.Resolve(nil)
		if err != nil {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q has an input schema that doesn't resolve: %v", tool.Name, err)
		}
		tool.Extension, tool.Kind = name, cmp.Or(tool.Kind, chats.ToolOther)
		mine.tools[i], mine.accepts[tool.Name] = tool, resolved
	}
	for i, cmd := range m.Commands {
		mine.commands[i].TakesText = cmd.TakesText || cmd.Hint != "" || len(cmd.Options) > 0
	}
	for _, p := range m.Prompts {
		mine.sections = append(mine.sections, resources.Section{ID: name + "/" + p.ID, Order: p.Order, Text: p.Text})
	}
	for _, dir := range m.Skills {
		mine.skills = append(mine.skills, resources.SkillsAt(filepath.Clean(dir))...)
	}

	if err := func() error {
		e.mu.Lock()
		defer e.mu.Unlock()
		for _, t := range mine.tools {
			if slices.Contains(e.reserved, t.Name) {
				return apiErrorf(api.CodeConflict, "extensions.register: the server has its own tool %s", t.Name)
			}
			if other := e.byTool[t.Name]; other != nil && other.name != name {
				return apiErrorf(api.CodeConflict, "extensions.register: the extension %s has a tool named %s", other.name, t.Name)
			}
		}
		for _, c := range mine.commands {
			if c.Name == compact.Name {
				return apiErrorf(api.CodeConflict, "extensions.register: the server has its own command %s", c.Name)
			}
			if other := e.byCommand[c.Name]; other != nil && other.name != name {
				return apiErrorf(api.CodeConflict, "extensions.register: the extension %s has a command named %s", other.name, c.Name)
			}
		}
		if old := e.byName[name]; old != nil {
			e.detachLocked(old)
		}
		mine.ctx, mine.cancel = context.WithCancel(context.Background())
		e.byName[name] = mine
		for tool := range mine.accepts {
			e.byTool[tool] = mine
		}
		for _, c := range mine.commands {
			e.byCommand[c.Name] = mine
		}
		e.refreshLocked()
		e.wake()
		return nil
	}(); err != nil {
		return api.None{}, err
	}
	defer func() {
		e.mu.Lock()
		if e.byName[name] == mine {
			delete(e.byName, name)
			e.detachLocked(mine)
			e.refreshLocked()
			e.wake()
		}
		e.mu.Unlock()
	}()

	if len(m.Settings) > 0 || len(m.Sections) > 0 {
		withdraw, err := e.settings.Declare(name, m.Settings, m.Sections)
		if err != nil {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: %v", err)
		}
		defer withdraw()
	}

	var sent map[string]api.JSON
	for {
		values, changed, err := e.settings.Values(ctx, name)
		if err != nil {
			return api.None{}, err
		}
		if sent == nil || !maps.EqualFunc(values, sent, func(a, b api.JSON) bool { return string(a) == string(b) }) {
			if err := emit(Registered{Settings: values}); err != nil {
				return api.None{}, err
			}
			sent = values
		}
		select {
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		case <-mine.ctx.Done():
			return api.None{}, apiErrorf(api.CodeConflict, "extensions.register: another registration of %s took it over", name)
		case <-changed:
		}
	}
}

// wake tells the open mcp.watch calls that something changed. The caller
// holds e.mu.
func (e *Extensions) wake() {
	close(e.changed)
	e.changed = make(chan struct{})
}

// detachLocked takes r's tools and commands out of the lookup tables and
// ends r, which withdraws the calls it is running. The caller holds e.mu.
func (e *Extensions) detachLocked(r *registration) {
	for name := range r.accepts {
		delete(e.byTool, name)
	}
	for _, c := range r.commands {
		delete(e.byCommand, c.Name)
	}
	r.cancel()
}

// refreshLocked rebuilds the tools, commands, prompt sections and skills that
// the registrations offer, in order of extension name. The caller holds e.mu.
func (e *Extensions) refreshLocked() {
	var tools []Tool
	cmds := []Listed{{Command: compact, Source: "server"}}
	var added resources.Added
	for _, name := range slices.Sorted(maps.Keys(e.byName)) {
		r := e.byName[name]
		tools = append(tools, r.tools...)
		for _, cmd := range r.commands {
			cmds = append(cmds, Listed{Command: cmd, Source: name, Completes: len(cmd.Options) > 0})
		}
		added.Sections = append(added.Sections, r.sections...)
		added.Skills = append(added.Skills, r.skills...)
	}
	e.snap = snapshot{tools: tools, commands: cmds, added: added}
}

// open finds the registration that table holds under name, or returns nil.
// It also returns a context for the call that ends when ctx does, or with
// errWithdrawn when the registration ends, and a function that releases it.
func (e *Extensions) open(ctx context.Context, table map[string]*registration, name string) (*registration, context.Context, func()) {
	e.mu.Lock()
	r := table[name]
	if r == nil {
		e.mu.Unlock()
		return nil, nil, nil
	}
	calling, cancel := context.WithCancelCause(ctx)
	stop := context.AfterFunc(r.ctx, func() { cancel(errWithdrawn) })
	e.mu.Unlock()
	return r, calling, func() {
		stop()
		cancel(nil)
	}
}

// Tools returns the tools the registered extensions offer.
func (e *Extensions) Tools() []Tool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.snap.tools
}

// Added returns the prompt sections and skills the registered extensions add.
func (e *Extensions) Added() resources.Added {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.snap.added
}

// Answers reports whether the extension that runs tool now is registered
// on connection, which answers its calls.
func (e *Extensions) Answers(tool string, connection uint64) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	r := e.byTool[tool]
	return r != nil && r.connection == connection
}

// Run calls the tool c names on the extension that offers it, passes what the
// tool shows as it runs to show, and returns its result. It reports false
// when no extension offers the tool. A failure the model should see, such as
// input that doesn't fit the tool's schema, is a Result with an error
// outcome.
func (e *Extensions) Run(ctx context.Context, c Call, show func(output string)) (Result, bool) {
	owner, calling, finish := e.open(ctx, e.byTool, c.Tool)
	if owner == nil {
		return Result{}, false
	}
	defer finish()
	var instance any
	if err := json.Unmarshal(c.Input, &instance); err != nil {
		return Result{Output: "The input isn't JSON: " + err.Error(), Outcome: chats.OutcomeError}, true
	}
	if err := owner.accepts[c.Tool].Validate(instance); err != nil {
		return Result{Output: "The input doesn't fit " + c.Tool + ": " + err.Error(), Outcome: chats.OutcomeError}, true
	}
	answer, err := e.toolCall.CallOn(calling, owner.answerer, toolParams{
		Extension: owner.name,
		Tool:      c.Tool,
		Input:     c.Input,
		Chat:      c.Chat,
		Run:       c.Run,
		Call:      c.Call,
		Folder:    c.Folder,
	}, func(o toolOutput) error {
		show(o.Output)
		return nil
	})
	finish()

	switch {
	case errors.Is(context.Cause(calling), errWithdrawn) && ctx.Err() == nil:
		return Result{Output: fmt.Sprintf("The extension %s stopped offering %s before the call finished, so whether it took effect is unknown.", owner.name, c.Tool), Outcome: chats.OutcomeUnknown}, true
	case err == nil:
		return Result{Output: answer.Output, Outcome: cmp.Or(answer.Outcome, chats.OutcomeOK), Edits: answer.Edits, Images: answer.Images}, true
	case errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		return Result{Output: fmt.Sprintf("The extension %s went away before %s finished, so whether it took effect is unknown.", owner.name, c.Tool), Outcome: chats.OutcomeUnknown}, true
	case ctx.Err() != nil:
		return Result{Output: "Stopped before it finished.", Outcome: chats.OutcomeStopped}, true
	default:
		return Result{Output: err.Error(), Outcome: chats.OutcomeError}, true
	}
}

func apiErrorf(code api.Code, format string, args ...any) error {
	return &api.Error{Code: code, Message: fmt.Sprintf(format, args...)}
}
