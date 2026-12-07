package chats

import (
	"context"
	"fmt"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type removeParams struct {
	api.Object

	Chat id.Chat  `json:"chat"`
	Item id.Entry `json:"item"`
}

func (c *Chats) removeFromInbox(ctx context.Context, _ api.Owner, p removeParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		removed, err := store.Withdraw(ctx, tx, p.Chat, p.Item)
		if err != nil {
			return err
		}

		if !removed {
			return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("message %s isn't waiting in chat %s", p.Item, p.Chat)}
		}

		// A hold with nothing left to hold is over.
		waiting, err := store.Inbox(ctx, tx, p.Chat)
		if err != nil || len(waiting) > 0 {
			return err
		}

		return store.SetHeld(ctx, tx, p.Chat, false)
	})
}

func (c *Chats) deliverInbox(ctx context.Context, _ api.Owner, p chatParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		if err := store.SetHeld(ctx, tx, p.Chat, false); err != nil {
			return err
		}

		return dispatch(ctx, tx, p.Chat)
	})
}

// enqueue puts a message in the inbox and, on an idle chat, delivers at once.
// The owner sending again has taken the chat up, so a hold ends too.
func enqueue(ctx context.Context, tx *store.Tx, chat store.Chat, message store.Item) error {
	if err := store.Enqueue(ctx, tx, chat.ID, message); err != nil {
		return err
	}

	if chat.Held {
		if err := store.SetHeld(ctx, tx, chat.ID, false); err != nil {
			return err
		}
	}

	return dispatch(ctx, tx, chat.ID)
}

// dispatch starts the chat's next run from its inbox. It starts nothing while
// a run is live or while the inbox is held.
func dispatch(ctx context.Context, tx *store.Tx, chat id.Chat) error {
	saved, err := requireChat(ctx, tx, chat)
	if err != nil || saved.Held {
		return err
	}

	_, live, err := store.LiveRun(ctx, tx, chat)
	if err != nil || live {
		return err
	}

	waiting, err := store.Inbox(ctx, tx, chat)
	if err != nil || len(waiting) == 0 {
		return err
	}

	// Steers go first and together: each was meant for now. Without one, the
	// oldest queued message goes alone.
	next := steers(waiting)
	if len(next) == 0 {
		next = waiting[:1]
	}

	return startRun(ctx, tx, chat, saved.Head, next)
}

func steers(waiting []store.Item) []store.Item {
	var steering []store.Item

	for _, message := range waiting {
		if message.Delivery == store.DeliverySteer {
			steering = append(steering, message)
		}
	}

	return steering
}

// startRun lands the messages under parent and queues a run for them. A run
// starting is the chat being taken up again, so it ends any hold.
func startRun(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, messages []store.Item) error {
	run := id.NewRun()

	if err := store.SetHeld(ctx, tx, chat, false); err != nil {
		return err
	}

	input, err := land(ctx, tx, chat, parent, run, messages)
	if err != nil {
		return err
	}

	return store.AdmitRun(ctx, tx, run, chat, input)
}

// land turns waiting messages into entries of the run, one under the other
// from parent, and moves the chat's head to the last.
func land(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, run id.Run, messages []store.Item) (id.Entry, error) {
	for _, message := range messages {
		landing := userMessage(message.Text, message.Files)
		landing.From = message.From

		node, err := store.Append(ctx, tx, chat, message.ID, parent, run, landing, "")
		if err != nil {
			return id.Entry{}, err
		}

		if _, err := store.Dequeue(ctx, tx, chat, message.ID); err != nil {
			return id.Entry{}, err
		}

		parent = &node.ID
	}

	return *parent, store.MoveHead(ctx, tx, chat, *parent)
}
