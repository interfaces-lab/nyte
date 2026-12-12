package chats

import (
	"cmp"
	"context"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// sideBudget is how much of its parent's path a side chat reads, from
	// the newest entry back.
	sideBudget = 24_000

	sideFraming = "You are in a side chat beside the user's main chat. The main chat may still be running in the same workspace. " +
		"Answer the user's questions about it. Read and search the workspace when it helps, but don't edit files, run commands that change anything, or carry on the main chat's task. " +
		"The main chat's recent history, as it stood when this side chat opened, is below. It may have moved on since."

	// ReadOnlyRefusal is the result of a call a read-only run makes to a tool
	// that changes things.
	ReadOnlyRefusal = "This chat belongs to a side chat, which is read-only: it can't edit files, run commands or use tools that change things. Tell the user they can do this from the main chat."
)

// Reads reports whether a tool of kind only reads, so a side chat, and the
// subagents it starts, may call it. Every other kind may change something.
func Reads(kind ToolKind) bool {
	switch kind {
	case ToolRead, ToolList, ToolSearch, ToolFetch, ToolRender, ToolDelegate, ToolScript:
		return true
	default:
		return false
	}
}

func (c *Chats) createSide(ctx context.Context, p createParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if made, exists, err := store.GetChat(ctx, tx, p.ID); err != nil {
			return err
		} else if exists {
			if made.Side == nil || made.Side.Chat != *p.SideOf {
				return apiErrf(api.CodeConflict, "the ID %s is already used for another chat; make a new ID for each chat", p.ID)
			}
			return nil
		}
		if err := rejectDeleted(ctx, tx, p.ID); err != nil {
			return err
		}
		beside, err := requireChat(ctx, tx, *p.SideOf)
		if err != nil {
			return err
		}
		if beside.Side != nil {
			return apiErrf(api.CodeBadRequest, "chat %s is a side chat, and side chats can't start side chats", beside.ID)
		}
		if p.Folder != "" && filepath.Clean(p.Folder) != beside.Folder {
			return apiErrf(api.CodeBadRequest, "chats.create: folder is %q, but a side chat runs in the folder of chat %s, %q; leave folder out", p.Folder, beside.ID, beside.Folder)
		}
		if err := c.offered(p.Model); err != nil {
			return err
		}
		now := time.Now().UTC()
		return store.InsertChat(ctx, tx, store.Chat{
			ID:        p.ID,
			Title:     p.Title,
			Folder:    beside.Folder,
			Model:     cmp.Or(p.Model, beside.Model),
			Thinking:  cmp.Or(p.Thinking, beside.Thinking),
			CreatedAt: now,
			UpdatedAt: now,
			Side:      &store.Side{Chat: beside.ID, Entry: beside.Head},
		})
	})
}

// readOnly reports whether chat's runs may only read: a side chat, or a chat
// the agents of one started, at any depth.
func readOnly(ctx context.Context, from store.Reader, chat store.Chat) (bool, error) {
	for chat.Side == nil {
		if chat.Parent == nil {
			return false, nil
		}
		var err error
		if chat, err = requireChat(ctx, from, chat.Parent.Chat); err != nil {
			return false, err
		}
	}
	return true, nil
}

// ReadOnly reports whether run may only read, as its claim says.
func (c *Chats) ReadOnly(ctx context.Context, run id.Run) (bool, error) {
	var reads bool
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := requireRun(ctx, from, run)
		if err != nil {
			return err
		}
		chat, err := requireChat(ctx, from, saved.Chat)
		if err == nil {
			reads, err = readOnly(ctx, from, chat)
		}
		return err
	})
	return reads, err
}

// ReadOnly reports whether the call's run may only read.
func (t *ToolCall) ReadOnly() bool { return t.work.readOnly }

// sideSection is what a side chat's runs are told of the chat it sits beside:
// that chat's path up to the entry it had reached when the side chat opened,
// its newest lines within sideBudget.
func (c *Chats) sideSection(ctx context.Context, side store.Side) (resources.Section, error) {
	var lines []string
	if side.Entry != nil {
		err := c.store.Read(ctx, func(from *store.Snapshot) error {
			path, err := store.Path[Message](ctx, from, side.Chat, *side.Entry)
			for _, node := range path {
				lines = append(lines, sideLines(node.Body)...)
			}
			return err
		})
		if err != nil {
			return resources.Section{}, err
		}
	}
	return resources.Section{ID: "side-chat", Order: 30, Text: sideFraming + "\n\n<main_chat>\n" + newestLines(lines, sideBudget) + "\n</main_chat>"}, nil
}

func sideLines(message Message) []string {
	var lines []string
	switch message.Role {
	case RoleUser:
		var said strings.Builder
		for _, part := range message.Parts {
			if part.Type == PartText {
				said.WriteString(part.Text)
			}
		}
		lines = append(lines, "User: "+said.String())
	case RoleAssistant:
		for _, part := range message.Parts {
			switch part.Type {
			case PartText:
				lines = append(lines, "Assistant: "+part.Text)
			case PartToolCall:
				lines = append(lines, "["+part.Name+"]")
			}
		}
	}
	return lines
}

// newestLines joins the newest of lines that fit in budget bytes, a blank
// line apart. A newest line longer than budget keeps its tail.
func newestLines(lines []string, budget int) string {
	var kept []string
	used := 0
	for _, line := range slices.Backward(lines) {
		if len(kept) == 0 && len(line) > budget {
			tail := line[len(line)-budget:]
			for tail != "" && !utf8.RuneStart(tail[0]) {
				tail = tail[1:]
			}
			kept = append(kept, "…"+tail)
			break
		}
		if used+len(line) > budget {
			break
		}
		kept = append(kept, line)
		used += len(line) + 2
	}
	slices.Reverse(kept)
	return strings.Join(kept, "\n\n")
}
