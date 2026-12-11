package extensions

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	nameLimit        = 40
	toolNameLimit    = 64
	descriptionLimit = 4 << 10
	promptLimit      = 32 << 10
	manifestTools    = 128
	commandOptions   = 128
)

var errWithdrawn = errors.New("the extension's registration ended")

type Tool struct {
	Name        string         `json:"name" jsonschema:"lowercase letters, digits and underscores, starting with a letter, at most 64 bytes, unique among the server's tools and every extension's"`
	Title       string         `json:"title,omitzero" jsonschema:"what a client calls the tool, such as Read or Open page"`
	Description string         `json:"description" jsonschema:"what the model is told the tool does"`
	Input       api.JSONObject `json:"input" jsonschema:"the JSON Schema of the tool's input, an object"`
	Kind        chats.ToolKind `json:"kind,omitzero" jsonschema:"what the tool does, for a client to choose how to show it; other when left out"`
	Subject     string         `json:"subject,omitzero" jsonschema:"the input property that names what a call acts on, such as path, command or url; a client shows its value beside the title"`
	Extension   string         `json:"extension,omitzero" jsonschema:"the extension that runs it; absent for the server's own tools"`
}

type Command struct {
	Name        string          `json:"name" jsonschema:"what follows the /, lowercase letters, digits, underscores and dashes"`
	Description string          `json:"description"`
	Hint        string          `json:"hint,omitzero" jsonschema:"what to type after the name, such as [instructions]"`
	TakesText   bool            `json:"takes_text,omitzero" jsonschema:"wait for text after the name before running; a hint or options imply this"`
	Options     []CommandOption `json:"options,omitzero" jsonschema:"up to 128 suggested arguments in display order; clients filter by value or label prefix"`
}

type CommandOption struct {
	Value       string `json:"value" jsonschema:"the complete text to insert after the command name"`
	Label       string `json:"label" jsonschema:"the name shown in the suggestions menu"`
	Description string `json:"description,omitzero"`
}

type Prompt struct {
	ID    string `json:"id"`
	Order int    `json:"order" jsonschema:"where it goes among the sections, lower first: the folder's context files are 10 and the skills 90"`
	Text  string `json:"text"`
}

type Manifest struct {
	api.Object
	Name        string                 `json:"name" jsonschema:"the extension's name, lowercase letters, digits and underscores, at most 40 bytes"`
	Title       string                 `json:"title,omitzero"`
	Version     string                 `json:"version,omitzero"`
	Description string                 `json:"description,omitzero"`
	Tools       []Tool                 `json:"tools,omitzero"`
	Commands    []Command              `json:"commands,omitzero"`
	Settings    []settings.Declaration `json:"settings,omitzero"`
	Prompts     []Prompt               `json:"prompts,omitzero" jsonschema:"sections of every run's system prompt, each ID unique in the extension"`
	Skills      []string               `json:"skills,omitzero" jsonschema:"absolute paths of skill folders, each holding a SKILL.md; folders inside one that hold their own are skills too"`
}

type Registered struct {
	api.Object
	Settings map[string]api.JSON `json:"settings" jsonschema:"every setting the extension declared, by ID, with its value now, secrets included; a secret nobody has set is left out"`
}

type Extension struct {
	Name        string    `json:"name"`
	Title       string    `json:"title,omitzero"`
	Version     string    `json:"version,omitzero"`
	Description string    `json:"description,omitzero"`
	Tools       []Tool    `json:"tools"`
	Commands    []Command `json:"commands"`
	Settings    []string  `json:"settings" jsonschema:"the IDs of its settings, in settings.list"`
	Prompts     []string  `json:"prompts" jsonschema:"the IDs of the sections it adds to the system prompt"`
	Skills      []string  `json:"skills" jsonschema:"the names of its skills"`
}

type Call struct {
	Tool   string         `json:"tool"`
	Input  api.JSONObject `json:"input"`
	Chat   id.Chat        `json:"chat"`
	Run    id.Run         `json:"run"`
	Call   string         `json:"call"`
	Folder string         `json:"folder,omitzero"`
}

type listResult struct {
	api.Object
	Extensions []Extension `json:"extensions"`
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
	view     Extension
	accepts  map[string]*jsonschema.Resolved
	sections []resources.Section
	skills   []resources.Skill
	answerer api.Answerer
	ctx      context.Context
	cancel   context.CancelFunc
}

type snapshot struct {
	listed   []Extension
	tools    []Tool
	commands []Listed
	added    resources.Added
}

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
	reports   map[string]mcpReportParams
	changed   chan struct{}
}

func New(s *store.Store, owned *settings.Settings, conversations *chats.Chats) *Extensions {
	served := api.NewService[api.Engine]("extension", "What an extension does for the server while it holds extensions.register open on the same connection: run its tools and its commands. The server calls the connection that registered them.")
	return &Extensions{
		store: s, settings: owned, chats: conversations, service: served,
		toolCall:  api.StreamCallback[toolParams, toolOutput, toolResult](served, "extension.tool", "Run one of the extension's tools for a run's tool call, with the input the model gave, which fits the tool's schema. Send output as events while it runs; the owner sees it live. Answer with the result: its text, its outcome (ok unless given: error for a failure the model should see, stopped when it was cut short) and the files it wrote. The server cancels the call when the run is stopped; answer promptly then. A call whose connection goes before it answers is recorded with the outcome unknown, so a tool that must not run twice is never run again on its own."),
		cmdCall:   api.DefineCallback[commandParams, commandResult](served, "extension.command", "Run one of the extension's commands, with what the owner typed after its name and the chat it was typed in, when there is one. Answer with send to have the server send a message to that chat as the owner's, notice for a line to show the owner, or neither."),
		byName:    map[string]*registration{},
		byTool:    map[string]*registration{},
		byCommand: map[string]*registration{},
		snap:      snapshot{listed: []Extension{}, commands: []Listed{{Command: compact, Source: "server"}}},
		reports:   map[string]mcpReportParams{},
		changed:   make(chan struct{}),
	}
}

func (e *Extensions) Reserve(names ...string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.reserved = append(e.reserved, names...)
}

func (e *Extensions) Methods() []api.Method {
	return []api.Method{
		e.service.Method(),
		api.Stream("extensions.register", "Add an extension to the server for as long as this call stays open: its tools to tools.list, its commands to commands.list, its settings to settings.list, its prompt sections to every run's system prompt and its skills to every folder's catalog. The connection must serve the extension service, whose callbacks run its tools and commands. The first event says the server took it and carries its settings' values, and another follows whenever one of them changes. A name another registration holds takes the extension over from it, whose call ends with a conflict, as a restarted extension replaces the one whose connection hasn't gone yet. A tool name the server or another extension uses is refused, as is a setting ID that doesn't start with the extension's name and a dot. Cancel the call, or close the connection, to take it all away; a tool call it was running is recorded with the outcome unknown.", e.register),
		api.Define("extensions.list", "Read the extensions registered now: each one's name, title, version and description, its tools with how clients show them, its commands, the IDs of its settings and prompt sections, and the names of its skills.", e.list, api.Repeatable),
		api.Stream("extensions.watch", "Follow the extensions registered: the first event lists them as extensions.list does, and the call sends the whole list again whenever one registers or goes; replace what you hold. Cancel the request to stop.", e.watch, api.Repeatable),
		api.Define("commands.list", "Read the commands the owner can run by typing / and a name: the server's own, such as compact, and those of the extensions registered now, each with what to type after it and its source. A client adds its own, and offers the folder's skills from catalog.watch, which it sends in the message's text. extensions.watch says when an extension's commands come or go.", e.commands, api.Repeatable),
		api.Define("commands.run", "Run a command with what the owner typed after its name. compact compacts the chat, as chats.compact does, with the text as what the summary should keep, and answers with the compaction. An extension's command runs on the extension, which can have the server send a message to the chat as the owner's, under the ID given, or show a notice. A name commands.list doesn't have is not found.", e.run),
		api.Define("mcp.list", "Read the MCP servers the owner added, each with how it is started, whether it is disabled, and how it is doing: starting, connected with the tools it offers, failed with why, or off. The engine starts each one that isn't disabled and registers its tools as the extension mcp_ and its name, so they are in tools.list as that extension's.", e.mcpList, api.Repeatable),
		api.Stream("mcp.watch", "Follow the MCP servers: the first event lists them as mcp.list does, and the call sends the whole list again whenever one is added, changed or removed, or how one is doing changes; replace what you hold. The engine follows it to start and stop them. Cancel the request to stop.", e.mcpWatch, api.Repeatable),
		api.Define("mcp.add", "Add an MCP server, or replace the one of the same name: a command the engine runs, speaking MCP over its stdin and stdout, or a url speaking it over HTTP. The engine starts it unless it is disabled, and its tools join tools.list once it has connected.", e.mcpAdd),
		api.Define("mcp.remove", "Remove an MCP server. The engine stops it and its tools leave tools.list. Removing one that isn't there changes nothing.", e.mcpRemove),
		api.Define("mcp.report", "Say how an MCP server the owner added is doing, for mcp.watch: starting, connected, failed with why, or off. A server's tools come from its registration as an extension, not from here.", e.mcpReport),
	}
}

func (e *Extensions) register(ctx context.Context, _ api.Engine, m Manifest, emit func(Registered) error) (api.None, error) {
	answerer, ok := e.service.Peer(ctx)
	if !ok {
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: the connection doesn't serve extension; connect with ?serve=extension so the server can run the extension's tools and commands")
	}

	switch {
	case !validName(m.Name, nameLimit, ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: name is %q; give lowercase letters, digits and underscores, starting with a letter, at most %d bytes", m.Name, nameLimit)
	case m.Name == settings.Server:
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: name is %q, which the server's own settings use", m.Name)
	case len(m.Tools) > manifestTools:
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: %s has %d tools; at most %d", m.Name, len(m.Tools), manifestTools)
	}

	mine := &registration{
		view: Extension{
			Name: m.Name, Title: m.Title, Version: m.Version, Description: m.Description,
			Tools: make([]Tool, len(m.Tools)), Commands: append([]Command{}, m.Commands...),
			Settings: make([]string, len(m.Settings)), Prompts: make([]string, len(m.Prompts)), Skills: []string{},
		},
		accepts:  make(map[string]*jsonschema.Resolved, len(m.Tools)),
		sections: make([]resources.Section, len(m.Prompts)),
		answerer: answerer,
	}

	for i, tool := range m.Tools {
		var schema jsonschema.Schema
		switch {
		case !validName(tool.Name, toolNameLimit, ""):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q isn't lowercase letters, digits and underscores, starting with a letter, at most %d bytes", tool.Name, toolNameLimit)
		case tool.Description == "" || len(tool.Description) > descriptionLimit:
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q needs a description of at most %d bytes", tool.Name, descriptionLimit)
		case json.Unmarshal(tool.Input, &schema) != nil || schema.Type != "object":
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q has an input schema that isn't an object's", tool.Name)
		case mine.accepts[tool.Name] != nil:
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q is declared twice", tool.Name)
		}
		resolved, err := schema.Resolve(nil)
		if err != nil {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: tool %q has an input schema that doesn't resolve: %v", tool.Name, err)
		}
		tool.Extension, tool.Kind = m.Name, cmp.Or(tool.Kind, chats.ToolOther)
		mine.view.Tools[i], mine.accepts[tool.Name] = tool, resolved
	}

	for i, cmd := range m.Commands {
		switch {
		case len(cmd.Options) > commandOptions:
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: command %q has more than %d options", cmd.Name, commandOptions)
		case !validName(cmd.Name, nameLimit, "-"):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: command %q isn't lowercase letters, digits, underscores and dashes, starting with a letter", cmd.Name)
		case slices.ContainsFunc(m.Commands[:i], func(prev Command) bool { return prev.Name == cmd.Name }):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: command %q is declared twice", cmd.Name)
		}
		seen := make(map[string]bool, len(cmd.Options))
		for _, option := range cmd.Options {
			if option.Value == "" || strings.TrimSpace(option.Value) != option.Value || strings.ContainsAny(option.Value, "\r\n") || strings.TrimSpace(option.Label) == "" || len(option.Value)+len(option.Label)+len(option.Description) > descriptionLimit {
				return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: command %q needs a single-line value without surrounding spaces and a label for each option, at most %d bytes per option", cmd.Name, descriptionLimit)
			}
			if seen[option.Value] {
				return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: command %q repeats an option value", cmd.Name)
			}
			seen[option.Value] = true
		}
		mine.view.Commands[i].TakesText = cmd.TakesText || cmd.Hint != "" || len(cmd.Options) > 0
	}

	for i, p := range m.Prompts {
		switch {
		case p.ID == "" || strings.ContainsAny(p.ID, "/ "):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: prompt %q needs an ID without slashes or spaces", p.ID)
		case len(p.Text) > promptLimit:
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: prompt %q is over %d bytes", p.ID, promptLimit)
		case slices.Contains(mine.view.Prompts[:i], p.ID):
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: prompt %q is declared twice", p.ID)
		}
		mine.view.Prompts[i] = p.ID
		mine.sections[i] = resources.Section{ID: m.Name + "/" + p.ID, Order: p.Order, Text: p.Text}
	}

	if err := settings.Check(m.Name, m.Settings); err != nil {
		return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: %v", err)
	}
	for i, s := range m.Settings {
		mine.view.Settings[i] = s.ID
	}

	for _, dir := range m.Skills {
		if !filepath.IsAbs(dir) {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: skill folder %q isn't an absolute path", dir)
		}
		if _, err := os.Stat(filepath.Join(dir, "SKILL.md")); err != nil {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: skill folder %s holds no SKILL.md", dir)
		}
		for _, s := range resources.SkillsAt(filepath.Clean(dir)) {
			mine.skills = append(mine.skills, s)
			mine.view.Skills = append(mine.view.Skills, s.Name)
		}
	}

	if err := func() error {
		e.mu.Lock()
		defer e.mu.Unlock()
		for _, t := range mine.view.Tools {
			if slices.Contains(e.reserved, t.Name) {
				return apiErrorf(api.CodeConflict, "extensions.register: the server has its own tool %s", t.Name)
			}
			if other := e.byTool[t.Name]; other != nil && other.view.Name != m.Name {
				return apiErrorf(api.CodeConflict, "extensions.register: the extension %s has a tool named %s", other.view.Name, t.Name)
			}
		}
		for _, c := range mine.view.Commands {
			if c.Name == compact.Name {
				return apiErrorf(api.CodeConflict, "extensions.register: the server has its own command %s", c.Name)
			}
			if other := e.byCommand[c.Name]; other != nil && other.view.Name != m.Name {
				return apiErrorf(api.CodeConflict, "extensions.register: the extension %s has a command named %s", other.view.Name, c.Name)
			}
		}
		if old := e.byName[m.Name]; old != nil {
			e.detachLocked(old)
		}
		mine.ctx, mine.cancel = context.WithCancel(context.Background())
		e.byName[m.Name] = mine
		for name := range mine.accepts {
			e.byTool[name] = mine
		}
		for _, c := range mine.view.Commands {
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
		if e.byName[m.Name] == mine {
			delete(e.byName, m.Name)
			e.detachLocked(mine)
			e.refreshLocked()
			e.wake()
		}
		e.mu.Unlock()
	}()

	if len(m.Settings) > 0 {
		withdraw, err := e.settings.Declare(m.Name, m.Settings)
		if err != nil {
			return api.None{}, apiErrorf(api.CodeBadRequest, "extensions.register: %v", err)
		}
		defer withdraw()
	}

	var sent map[string]api.JSON
	for {
		values, changed, err := e.settings.Values(ctx, m.Name)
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
			return api.None{}, apiErrorf(api.CodeConflict, "extensions.register: another registration of %s took it over", m.Name)
		case <-changed:
		}
	}
}

func (e *Extensions) wake() {
	close(e.changed)
	e.changed = make(chan struct{})
}

func (e *Extensions) detachLocked(r *registration) {
	for name := range r.accepts {
		delete(e.byTool, name)
	}
	for _, c := range r.view.Commands {
		delete(e.byCommand, c.Name)
	}
	r.cancel()
}

func (e *Extensions) refreshLocked() {
	listed := make([]Extension, 0, len(e.byName))
	tools := make([]Tool, 0, len(e.byTool))
	cmds := make([]Listed, 1, 1+len(e.byCommand))
	cmds[0] = Listed{Command: compact, Source: "server"}
	var added resources.Added
	for _, name := range slices.Sorted(maps.Keys(e.byName)) {
		r := e.byName[name]
		listed = append(listed, r.view)
		tools = append(tools, r.view.Tools...)
		for _, cmd := range r.view.Commands {
			cmds = append(cmds, Listed{Command: cmd, Source: name, Completes: len(cmd.Options) > 0})
		}
		added.Sections = append(added.Sections, r.sections...)
		added.Skills = append(added.Skills, r.skills...)
	}
	e.snap = snapshot{listed: listed, tools: tools, commands: cmds, added: added}
}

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

func (e *Extensions) listed() ([]Extension, <-chan struct{}) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.snap.listed, e.changed
}

func (e *Extensions) list(context.Context, api.Caller, api.None) (listResult, error) {
	listed, _ := e.listed()
	return listResult{Extensions: listed}, nil
}

func (e *Extensions) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(listResult) error) (api.None, error) {
	return watch(ctx, emit, func(context.Context) (listResult, <-chan struct{}, error) {
		listed, changed := e.listed()
		return listResult{Extensions: listed}, changed, nil
	})
}

func (e *Extensions) Tools() []Tool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.snap.tools
}

func (e *Extensions) Added() resources.Added {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.snap.added
}

func (e *Extensions) Run(ctx context.Context, c Call, show func(output string)) (output string, outcome chats.Outcome, edits []chats.Write, ok bool) {
	owner, calling, finish := e.open(ctx, e.byTool, c.Tool)
	if owner == nil {
		return "", "", nil, false
	}
	defer finish()
	var instance any
	if err := json.Unmarshal(c.Input, &instance); err != nil {
		return "The input isn't JSON: " + err.Error(), chats.OutcomeError, nil, true
	}
	if err := owner.accepts[c.Tool].Validate(instance); err != nil {
		return "The input doesn't fit " + c.Tool + ": " + err.Error(), chats.OutcomeError, nil, true
	}
	answer, err := e.toolCall.CallOn(calling, owner.answerer, toolParams{
		Extension: owner.view.Name,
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
		return fmt.Sprintf("The extension %s stopped offering %s before the call finished, so whether it took effect is unknown.", owner.view.Name, c.Tool), chats.OutcomeUnknown, nil, true
	case err == nil:
		return answer.Output, cmp.Or(answer.Outcome, chats.OutcomeOK), answer.Edits, true
	case errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		return fmt.Sprintf("The extension %s went away before %s finished, so whether it took effect is unknown.", owner.view.Name, c.Tool), chats.OutcomeUnknown, nil, true
	case ctx.Err() != nil:
		return "Stopped before it finished.", chats.OutcomeStopped, nil, true
	default:
		return err.Error(), chats.OutcomeError, nil, true
	}
}

func watch[T any](ctx context.Context, emit func(T) error, next func(context.Context) (T, <-chan struct{}, error)) (api.None, error) {
	for {
		value, changed, err := next(ctx)
		if err != nil {
			return api.None{}, err
		}
		if err := emit(value); err != nil {
			return api.None{}, err
		}
		select {
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		case <-changed:
		}
	}
}

func validName(name string, limit int, extra string) bool {
	return name != "" && len(name) <= limit && name[0] >= 'a' && name[0] <= 'z' && strings.Trim(name, "abcdefghijklmnopqrstuvwxyz0123456789_"+extra) == ""
}

func apiErrorf(code api.Code, format string, args ...any) error {
	return &api.Error{Code: code, Message: fmt.Sprintf(format, args...)}
}
