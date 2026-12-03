package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Item struct {
	ID       id.Entry
	Kind     string
	Delivery string
	Text     string
	Target   *id.Entry
}

func Enqueue(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return err
	}

	return tx.write.Enqueue(ctx, db.EnqueueParams{
		ID:       item.ID,
		Chat:     chat,
		Kind:     item.Kind,
		Delivery: item.Delivery,
		Text:     item.Text,
		Target:   item.Target,
	})
}

// EnqueueFirst puts the item ahead of everything already waiting.
func EnqueueFirst(ctx context.Context, tx *Tx, chat id.Chat, item Item) error {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return err
	}

	return tx.write.EnqueueFirst(ctx, db.EnqueueFirstParams{
		ID:       item.ID,
		Chat:     chat,
		Kind:     item.Kind,
		Delivery: item.Delivery,
		Text:     item.Text,
		Target:   item.Target,
	})
}

// Held reports whether the chat's inbox was put on hold. A chat without
// entries has nothing to hold.
func Held(ctx context.Context, from Reader, chat id.Chat) (bool, error) {
	held, err := from.queries().Held(ctx, chat)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}

	return held != 0, err
}

func SetHeld(ctx context.Context, tx *Tx, chat id.Chat, held bool) error {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return err
	}

	flag := int64(0)

	if held {
		flag = 1
	}

	return tx.write.SetHeld(ctx, db.SetHeldParams{Chat: chat, Held: flag})
}

func Inbox(ctx context.Context, from Reader, chat id.Chat) ([]Item, error) {
	rows, err := from.queries().Inbox(ctx, chat)
	if err != nil {
		return nil, err
	}

	waiting := make([]Item, len(rows))

	for i, row := range rows {
		waiting[i] = Item(row)
	}

	return waiting, nil
}

func Dequeue(ctx context.Context, tx *Tx, chat id.Chat, message id.Entry) (bool, error) {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return false, err
	}

	removed, err := tx.write.Dequeue(ctx, db.DequeueParams{Chat: chat, ID: message})

	return removed == 1, err
}

func Revise(ctx context.Context, tx *Tx, chat id.Chat, item Item) (bool, error) {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return false, err
	}

	revised, err := tx.write.Revise(ctx, db.ReviseParams{Chat: chat, ID: item.ID, Delivery: item.Delivery, Text: item.Text})

	return revised == 1, err
}

func Reorder(ctx context.Context, tx *Tx, chat id.Chat, order []id.Entry) error {
	if _, err := tx.stamp(ctx, chat); err != nil {
		return err
	}

	for position, message := range order {
		if err := tx.write.Reposition(ctx, db.RepositionParams{Chat: chat, ID: message, Position: int64(position)}); err != nil {
			return err
		}
	}

	return nil
}
