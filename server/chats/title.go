package chats

import (
	"context"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type titleParams struct {
	api.Object
	Chat  id.Chat `json:"chat"`
	Title string  `json:"title"`
}

type titleResult struct {
	api.Object
	Titled bool `json:"titled" jsonschema:"whether the chat took the title; false when it had one it keeps"`
}

func (c *Chats) title(ctx context.Context, _ api.Engine, p titleParams) (titleResult, error) {
	title := strings.TrimSpace(p.Title)
	if title == "" || strings.ContainsAny(title, "\r\n") {
		return titleResult{}, apiErrf(api.CodeBadRequest, "chats.title: title is %q; give one line of text", p.Title)
	}
	var titled bool
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil || chat.Parent != nil || chat.Head == nil || chat.Title == title {
			return err
		}
		outline, err := store.Outline(ctx, tx, chat.ID, *chat.Head)
		if err != nil {
			return err
		}
		first, _, err := store.Lookup[Message](ctx, tx, outline[0].ID)
		if err != nil || !titledByFirst(chat, first) {
			return err
		}
		titled = true
		return store.RenameChat(ctx, tx, chat.ID, title)
	})
	return titleResult{Titled: titled}, err
}

// titledByFirst says whether the chat has the title its first message gave it,
// which the engine can replace.
func titledByFirst(chat store.Chat, first store.Node[Message]) bool {
	if chat.Parent != nil || first.Body.Role != RoleUser {
		return false
	}
	var said strings.Builder
	name := ""
	for _, part := range first.Body.Parts {
		switch {
		case part.Type == PartText:
			said.WriteString(part.Text)
		case part.Type == PartFile && name == "":
			name = part.Name
		}
	}
	if said.Len() == 0 {
		said.WriteString(name)
	}
	return chat.Title == titleFrom(said.String())
}
