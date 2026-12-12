package chats

import (
	"context"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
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
