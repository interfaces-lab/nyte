package chats

import (
	"context"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	nodeLabel = 120
	readBatch = 500
)

// Node is one entry of a chat's tree as entries.list outlines it: a message
// labelled by its first line, under the nearest earlier message.
type Node struct {
	ID     id.Entry  `json:"id"`
	Parent *id.Entry `json:"parent,omitzero"`
	Role   Role      `json:"role"`
	Label  string    `json:"label"`
	OnPath bool      `json:"on_path,omitzero"`
}

// Tree is the outline of a chat's tree that entries.list answers with, oldest
// node first, and the entry the chat's path ends at.
type Tree struct {
	api.Object
	Head  *id.Entry `json:"head,omitzero"`
	Nodes []Node    `json:"nodes"`
}

func (c *Chats) tree(ctx context.Context, _ api.Owner, p chatParams) (Tree, error) {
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

		var onPath map[id.Entry]bool
		if chat.Head != nil {
			path, err := store.Outline(ctx, from, chat.ID, *chat.Head)
			if err != nil {
				return err
			}
			onPath = make(map[id.Entry]bool, len(path))
			for _, entry := range path {
				onPath[entry.ID] = true
			}
		}

		speakers := make([]id.Entry, 0, len(all))
		for _, entry := range all {
			if role := Role(entry.Role); role == RoleUser || role == RoleAssistant {
				speakers = append(speakers, entry.ID)
			}
		}

		said := make(map[id.Entry]string, len(speakers))
		for chunk := range slices.Chunk(speakers, readBatch) {
			read, err := store.EntriesByID[Message](ctx, from, chat.ID, chunk)
			if err != nil {
				return err
			}
			for _, node := range read {
				if _, hasCalls := lastCall(node.Body); hasCalls {
					continue
				}
				if text := strings.TrimSpace(spoken(node.Body)); text != "" {
					line, _, _ := strings.Cut(text, "\n")
					said[node.ID], _ = clip(line, nodeLabel)
				}
			}
		}

		nearest := make(map[id.Entry]*id.Entry, len(all))
		answer = Tree{Head: chat.Head, Nodes: make([]Node, 0, len(said))}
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
			answer.Nodes = append(answer.Nodes, Node{ID: self, Parent: parent, Role: Role(entry.Role), Label: label, OnPath: onPath[self]})
		}
		return nil
	})
	return answer, err
}
