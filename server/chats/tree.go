package chats

import (
	"context"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	nodeLabel = 120

	// readBatch is how many entries one read names, well under SQLite's
	// limit on a statement's variables.
	readBatch = 500
)

// Node is an entry of a chat's tree that says something and can be moved to:
// one of the owner's messages, or one of the assistant's with text and no
// tool calls. Parent is the nearest
// earlier one that says something, so the tree branches where the chat was
// edited or moved. OnPath says it is on the chat's path.
type Node struct {
	ID     id.Entry  `json:"id"`
	Parent *id.Entry `json:"parent,omitzero"`
	Role   Role      `json:"role"`
	Label  string    `json:"label"`
	OnPath bool      `json:"on_path,omitzero"`
}

// Tree is a chat's tree, oldest first.
type Tree struct {
	api.Object

	Head  *id.Entry `json:"head,omitzero"`
	Nodes []Node    `json:"nodes"`
}

type treeParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
}

func (c *Chats) tree(ctx context.Context, _ api.Owner, p treeParams) (Tree, error) {
	var answer Tree

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}

		all, err := store.ChatOutline(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		onPath := map[id.Entry]bool{}

		if chat.Head != nil {
			path, err := store.Outline(ctx, from, chat.ID, *chat.Head)
			if err != nil {
				return err
			}

			for _, entry := range path {
				onPath[entry.ID] = true
			}
		}

		var speakers []id.Entry

		for _, entry := range all {
			if role := Role(entry.Role); role == RoleUser || role == RoleAssistant {
				speakers = append(speakers, entry.ID)
			}
		}

		said := map[id.Entry]string{}

		for start := 0; start < len(speakers); start += readBatch {
			read, err := store.EntriesByID[Message](ctx, from, chat.ID, speakers[start:min(len(speakers), start+readBatch)])
			if err != nil {
				return err
			}

			for _, node := range read {
				// A message that made calls can't be moved to: its calls
				// would be left without their results.
				if _, calls := lastCall(node.Body); calls {
					continue
				}

				if text := strings.TrimSpace(spoken(node.Body)); text != "" {
					line, _, _ := strings.Cut(text, "\n")
					said[node.ID], _ = clip(line, nodeLabel)
				}
			}
		}

		// nearest maps each entry to the nearest one at or before it that
		// says something, or to nothing.
		nearest := map[id.Entry]*id.Entry{}
		answer = Tree{Head: chat.Head, Nodes: []Node{}}

		for _, entry := range all {
			var parent *id.Entry
			if entry.Parent != nil {
				parent = nearest[*entry.Parent]
			}

			label, speaks := said[entry.ID]
			if !speaks {
				nearest[entry.ID] = parent

				continue
			}

			self := entry.ID
			nearest[entry.ID] = &self
			answer.Nodes = append(answer.Nodes, Node{ID: entry.ID, Parent: parent, Role: Role(entry.Role), Label: label, OnPath: onPath[entry.ID]})
		}

		return nil
	})

	return answer, err
}
