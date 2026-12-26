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
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	sideBudget = 24_000
	sideBatch  = 128

	sideFraming = "You are in a side chat beside the user's main chat. The main chat may still be running in the same workspace. " +
		"Answer the user's questions about it. Read and search the workspace when it helps, but don't edit files, run commands that change anything, or carry on the main chat's task. " +
		"The main chat's recent history, as it stood when this side chat opened, is below. It may have moved on since."
)

var reading = []ToolKind{ToolFetch, ToolList, ToolRead, ToolRender, ToolScript, ToolSearch}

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
			Project:   beside.Project,
			Model:     cmp.Or(p.Model, beside.Model),
			Thinking:  cmp.Or(p.Thinking, beside.Thinking),
			CreatedAt: now,
			UpdatedAt: now,
			Side:      &store.Side{Chat: beside.ID, Entry: beside.Head},
			Tools:     recast[string](reading),
		})
	})
}

func (c *Chats) sideSection(ctx context.Context, side store.Side) (resources.Section, error) {
	var lines []string
	if side.Entry != nil {
		err := c.store.Read(ctx, func(from *store.Snapshot) error {
			// The outline may be held in memory, so a query has to fix the moment
			// SQLite reads at first, and tell whether the entry was still there.
			stands, err := store.Outcomes(ctx, from, side.Chat, []id.Entry{*side.Entry})
			if err != nil || len(stands) == 0 {
				return err
			}

			// Past this size, newestLines stops at a line already read.
			size, tip := 0, side.Entry
			for turns := pageTurns; tip != nil && size <= sideBudget+2; turns *= 2 {
				path, _, err := store.OutlineTail(ctx, from, side.Chat, *tip, turns)
				if err != nil {
					return err
				}
				tip = path[0].Parent

				var speakers []id.Entry
				for _, entry := range path {
					if role := Role(entry.Role); role == RoleUser || role == RoleAssistant {
						speakers = append(speakers, entry.ID)
					}
				}
				for len(speakers) > 0 && size <= sideBudget+2 {
					at := max(0, len(speakers)-sideBatch)
					nodes, err := store.EntriesByID[Message](ctx, from, side.Chat, speakers[at:])
					if err != nil {
						return err
					}
					var said []string
					for _, node := range nodes {
						for _, line := range sideLines(node.Body) {
							said, size = append(said, line), size+len(line)+2
						}
					}
					lines, speakers = append(said, lines...), speakers[:at]
				}
			}
			return nil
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
