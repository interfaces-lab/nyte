package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type chatChanges struct {
	api.Object
	Runs   []id.Run `json:"runs"`
	Before string   `json:"before,omitzero"`
	After  string   `json:"after,omitzero"`
}

func (c *Chats) changes(ctx context.Context, _ api.Owner, p chatParams) (chatChanges, error) {
	chat, err := requireChat(ctx, c.store, p.Chat)
	if err != nil {
		return chatChanges{}, err
	}
	answer := chatChanges{Runs: []id.Run{}}
	if chat.Head == nil {
		return answer, nil
	}
	path, err := store.Path[struct {
		Edits []Edit `json:"edits"`
	}](ctx, c.store, p.Chat, *chat.Head)
	if err != nil {
		return chatChanges{}, err
	}
	var edits []Edit
	for _, node := range path {
		if last := len(answer.Runs) - 1; last < 0 || answer.Runs[last] != node.Run {
			answer.Runs = append(answer.Runs, node.Run)
		}
		edits = append(edits, node.Body.Edits...)
	}
	written := c.writeTreesFrom(ctx, chat.Folder, edits)
	answer.Before, answer.After = written.before, written.after
	return answer, nil
}
