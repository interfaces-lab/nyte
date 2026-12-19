package chats

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// ToolKind is a kind of tool. A chat can limit its runs to some kinds.
type ToolKind string

// The tool kinds. ToolOther is any tool that fits none of the rest.
const (
	ToolRead     ToolKind = "read"
	ToolList     ToolKind = "list"
	ToolSearch   ToolKind = "search"
	ToolEdit     ToolKind = "edit"
	ToolShell    ToolKind = "shell"
	ToolFetch    ToolKind = "fetch"
	ToolBrowse   ToolKind = "browse"
	ToolRender   ToolKind = "render"
	ToolAsk      ToolKind = "ask"
	ToolDelegate ToolKind = "delegate"
	ToolScript   ToolKind = "script"
	ToolOther    ToolKind = "other"
)

// JSONSchema describes a ToolKind as a string that takes one of the kinds.
func (ToolKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ToolRead, ToolList, ToolSearch, ToolEdit, ToolShell, ToolFetch, ToolBrowse, ToolRender, ToolAsk, ToolDelegate, ToolScript, ToolOther}}
}

// Allows reports whether a run allowed tools may use a tool of kind. Nil
// tools allow every kind.
func Allows(tools []ToolKind, kind ToolKind) bool {
	return tools == nil || slices.Contains(tools, kind)
}

// Reach is what a run's chat lets it call: Kinds, the tool kinds it allows,
// nil for every kind, and Agents, whether it may start agents and other chats
// and work with them.
type Reach struct {
	Kinds  []ToolKind
	Agents bool
}

// startsAgents reports whether chat's runs may start agents and other chats:
// only a chat the owner started may, not a subagent or a side chat, so agents
// never nest.
func startsAgents(chat store.Chat) bool {
	return chat.Parent == nil && chat.Side == nil
}

// Reach reads what run's chat lets it call.
func (c *Chats) Reach(ctx context.Context, run id.Run) (Reach, error) {
	var reach Reach
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := requireRun(ctx, from, run)
		if err != nil {
			return err
		}
		chat, err := requireChat(ctx, from, saved.Chat)
		reach = Reach{Kinds: recast[ToolKind](chat.Tools), Agents: startsAgents(chat)}
		return err
	})
	return reach, err
}

// Reach reports what the call's run may call.
func (t *ToolCall) Reach() Reach { return t.work.reach }

// recast converts each of from, keeping nil apart from empty: a chat's tools
// are nil when it may use every kind.
func recast[To, From ~string](from []From) []To {
	if from == nil {
		return nil
	}
	to := make([]To, len(from))
	for i, each := range from {
		to[i] = To(each)
	}
	return to
}

// ToolView is how a tool presents itself in a step: its kind and title, and
// the extension that serves it. Subject, which isn't sent, names the input
// field a step's label shows after the tool's name.
type ToolView struct {
	Kind      ToolKind `json:"kind"`
	Title     string   `json:"title,omitzero"`
	Extension string   `json:"extension,omitzero"`
	Subject   string   `json:"-"`
}

// Presenter knows how each tool presents itself.
type Presenter interface {
	// Present returns how the tool name presents itself, and false for a
	// tool it doesn't know.
	Present(name string) (ToolView, bool)
}

// Present sets the Presenter c asks how tools present themselves. Call it
// before c serves a method.
func (c *Chats) Present(presenter Presenter) { c.tools = presenter }

func (c *Chats) present(name string, input []byte) (*ToolView, string) {
	if view, ok := c.tools.Present(name); ok {
		return &view, label(name, view.Subject, input)
	}
	return nil, label(name, "", input)
}

var delegateKeys = map[string]string{"prompt": "task", "description": "title", "run_in_background": "background"}

// harnessTools maps the names agent harnesses gave their own tools in calls
// saved before the agent wrote such calls as Nyte's to the Nyte tool each
// stands for, with the input keys that tool names differently.
var harnessTools = map[string]struct {
	name string
	keys map[string]string
}{
	"Bash":         {"shell", map[string]string{"run_in_background": "background"}},
	"Read":         {"read", map[string]string{"file_path": "path"}},
	"view_image":   {"read", nil},
	"Edit":         {"edit", map[string]string{"file_path": "path", "old_string": "old", "new_string": "new", "replace_all": "all"}},
	"MultiEdit":    {"edit", map[string]string{"file_path": "path"}},
	"Write":        {"edit", map[string]string{"file_path": "path", "content": "new"}},
	"NotebookEdit": {"edit", map[string]string{"notebook_path": "path", "new_source": "new"}},
	"apply_patch":  {"edit", nil},
	"Grep":         {"search", nil},
	"Glob":         {"find_files", nil},
	"LS":           {"list", nil},
	"Task":         {"delegate", delegateKeys},
	"Agent":        {"delegate", delegateKeys},
	"WebFetch":     {"web_fetch", nil},
	"WebSearch":    {"web_search", nil},
	"TodoWrite":    {"update_plan", nil},
}

// harnessCall reads a call that an agent harness saved under its own tool's
// name, such as Claude Code's Bash or Codex's apply_patch, as the Nyte tool it
// stands for, so an older chat reads as a newer one does. An apply_patch edits
// the path of its first change, and a TodoWrite's todos become an
// update_plan's plan. A Nyte tool a harness called as mcp__nyte__<tool> loses
// the prefix. Any other call comes back as it is.
func harnessCall(name string, input api.JSONObject) (string, api.JSONObject) {
	name = strings.TrimPrefix(name, "mcp__nyte__")
	tool, ok := harnessTools[name]
	var fields map[string]jsontext.Value
	if !ok || json.Unmarshal(input, &fields) != nil {
		return cmp.Or(tool.name, name), input
	}
	for from, to := range tool.keys {
		if v, ok := fields[from]; ok {
			fields[to] = v
			delete(fields, from)
		}
	}
	switch name {
	case "apply_patch":
		var changes []struct {
			Path string `json:"path"`
		}
		if json.Unmarshal(fields["changes"], &changes) == nil && len(changes) > 0 {
			fields["path"], _ = json.Marshal(changes[0].Path)
		}
	case "TodoWrite":
		var todos []struct {
			Content string `json:"content"`
			Status  string `json:"status"`
		}
		_ = json.Unmarshal(fields["todos"], &todos)
		plan := make([]map[string]string, len(todos))
		for i, todo := range todos {
			plan[i] = map[string]string{"step": todo.Content, "status": todo.Status}
		}
		delete(fields, "todos")
		fields["plan"], _ = json.Marshal(plan, json.Deterministic(true))
	}
	out, err := json.Marshal(fields, json.Deterministic(true))
	if err != nil {
		return tool.name, input
	}
	return tool.name, out
}

// Send sends text to chat as the owner, as chats.send does. entry is the
// message's ID, which makes a resend safe.
func (c *Chats) Send(ctx context.Context, chat id.Chat, entry id.Entry, text string) error {
	_, err := c.send(ctx, api.Owner{}, sendParams{Chat: chat, ID: entry, Text: text})
	return err
}

// Compact has the engine summarize chat for the owner, as chats.compact does,
// and returns the compaction once it lands. entry is the compaction's ID, and
// instructions say what the summary should keep.
func (c *Chats) Compact(ctx context.Context, chat id.Chat, entry id.Entry, instructions string) (Entry, error) {
	compacted, err := c.compactChat(ctx, api.Owner{}, compactionParams{Chat: chat, ID: entry, Instructions: instructions})
	return compacted.Entry, err
}
