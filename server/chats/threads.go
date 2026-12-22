package chats

import (
	"cmp"
	"context"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Opening struct {
	Prompt string
	Title  string
	Folder string
	Model  *Model
}

func (c *Chats) Open(ctx context.Context, call *ToolCall, opening Opening) (id.Chat, error) {
	made := id.NewChat()
	project, err := c.projectOf(ctx, cmp.Or(opening.Folder, call.Folder))
	if err != nil {
		return made, err
	}
	err = c.store.Write(ctx, func(tx *store.Tx) error {
		own, err := requireChat(ctx, tx, call.work.chat)
		if err != nil {
			return err
		}
		if err := c.offered(opening.Model); err != nil {
			return err
		}
		thinking := own.Thinking
		if opening.Model != nil {
			thinking = ""
		}
		now := time.Now().UTC()
		chat := store.Chat{
			ID:        made,
			Title:     cmp.Or(opening.Title, titleFrom(opening.Prompt)),
			Folder:    cmp.Or(opening.Folder, own.Folder),
			Project:   project,
			Model:     cmp.Or(opening.Model, own.Model),
			Thinking:  thinking,
			Tools:     own.Tools,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := store.InsertChat(ctx, tx, chat); err != nil {
			return err
		}
		return enqueue(ctx, tx, chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: opening.Prompt})
	})
	return made, err
}

func (c *Chats) Roots(ctx context.Context, call *ToolCall, query string, count int) ([]Row, error) {
	var rows []store.Row
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		rows, err = store.RootRows(ctx, from, store.Mark{Query: query, Sequence: store.Top.Sequence}, count+1)
		return err
	})
	if err != nil {
		return nil, err
	}
	retrying, now := c.listLive()
	listed := c.rowsWith(rows, retrying, now)
	for i, row := range listed {
		if row.ID == call.work.chat {
			return append(listed[:i], listed[i+1:]...), nil
		}
	}
	return listed[:min(len(listed), count)], nil
}
