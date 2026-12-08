package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Delivery string

const (
	DeliverySteer Delivery = "steer"
	DeliveryQueue Delivery = "queue"
)

func (Delivery) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DeliverySteer, DeliveryQueue}}
}

type Item struct {
	ID       id.Entry `json:"id"`
	Delivery Delivery `json:"delivery"`
	Text     string   `json:"text"`
	From     *id.Chat `json:"from,omitzero"`
	Files    []File   `json:"files,omitzero"`
}

type File struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

type Option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

func Enqueue(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	files, err := json.Marshal(item.Files, json.FormatNilSliceAsNull(true))
	if err != nil {
		return err
	}

	return tx.write.Enqueue(ctx, db.EnqueueParams{ID: item.ID, Chat: chat, Delivery: string(item.Delivery), Text: item.Text, Source: item.From, Files: string(files)})
}

func Inbox(ctx context.Context, from Reader, chat id.Chat) ([]Item, error) {
	rows, err := from.queries().Inbox(ctx, chat)
	if err != nil {
		return nil, err
	}

	waiting := make([]Item, len(rows))

	for i, row := range rows {
		if waiting[i], err = itemFrom(row); err != nil {
			return nil, err
		}
	}

	return waiting, nil
}

func Waiting(ctx context.Context, from Reader, message id.Entry) (Item, id.Chat, bool, error) {
	row, err := from.queries().Waiting(ctx, message)
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, id.Chat{}, false, nil
	}

	if err != nil {
		return Item{}, id.Chat{}, false, err
	}

	item, err := itemFrom(row)

	return item, row.Chat, err == nil, err
}

func itemFrom(row db.Inbox) (Item, error) {
	item := Item{ID: row.ID, Delivery: Delivery(row.Delivery), Text: row.Text, From: row.Source}

	if err := json.Unmarshal([]byte(row.Files), &item.Files); err != nil {
		return item, fmt.Errorf("waiting message %s: %w", row.ID, err)
	}

	return item, nil
}

func Withdraw(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	if err := tx.write.Withdraw(ctx, db.WithdrawParams{Chat: chat, ID: message}); err != nil {
		return false, err
	}

	return Dequeue(ctx, tx, chat, message)
}

func Withdrawn(ctx context.Context, from Reader, message id.Entry) (Item, id.Chat, bool, error) {
	row, err := from.queries().Withdrawn(ctx, message)
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, id.Chat{}, false, nil
	}

	if err != nil {
		return Item{}, id.Chat{}, false, err
	}

	item := Item{ID: row.ID, Text: row.Text}
	if err := json.Unmarshal([]byte(row.Files), &item.Files); err != nil {
		return item, row.Chat, false, fmt.Errorf("withdrawn message %s: %w", row.ID, err)
	}

	return item, row.Chat, true, nil
}

func Dequeue(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	removed, err := tx.write.Dequeue(ctx, db.DequeueParams{Chat: chat, ID: message})
	if err != nil || removed != 1 {
		return false, err
	}

	return true, tx.touch(ctx, chat)
}
