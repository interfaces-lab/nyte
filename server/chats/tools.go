package chats

import (
	"context"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type ToolKind string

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

type ToolView struct {
	Kind      ToolKind `json:"kind"`
	Title     string   `json:"title,omitzero"`
	Extension string   `json:"extension,omitzero"`
	Subject   string   `json:"-"`
}

type Presenter interface {
	Present(name string) (ToolView, bool)
}

func (c *Chats) Present(presenter Presenter) { c.tools = presenter }

func (c *Chats) present(name string, input []byte) (*ToolView, string) {
	if view, ok := c.tools.Present(name); ok {
		return &view, label(name, view.Subject, input)
	}
	return nil, label(name, "", input)
}

func (c *Chats) Send(ctx context.Context, chat id.Chat, entry id.Entry, text string) error {
	_, err := c.send(ctx, api.Owner{}, sendParams{Chat: chat, ID: entry, Text: text})
	return err
}

func (c *Chats) Compact(ctx context.Context, chat id.Chat, entry id.Entry, instructions string) (Entry, error) {
	compacted, err := c.compactChat(ctx, api.Owner{}, compactionParams{Chat: chat, ID: entry, Instructions: instructions})
	return compacted.Entry, err
}
