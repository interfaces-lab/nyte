package chats

import (
	"context"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Delivery string

const (
	DeliverySteer  Delivery = "steer"
	DeliveryQueue  Delivery = "queue"
	DeliveryAttach Delivery = "attach"
)

func (Delivery) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{DeliverySteer, DeliveryQueue, DeliveryAttach}}
}

type Kind string

const (
	KindMessage Kind = "message"
	KindEdit    Kind = "edit"
	KindMove    Kind = "move"
)

func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindMessage, KindEdit, KindMove}}
}

type Item struct {
	ID       id.Entry  `json:"id"`
	Kind     Kind      `json:"kind"`
	Delivery Delivery  `json:"delivery,omitzero"`
	Text     string    `json:"text,omitzero"`
	Target   *id.Entry `json:"target,omitzero"`
}

type inboxResult struct {
	api.Object

	Items []Item `json:"items"`
}

type changedInbox struct {
	api.Object

	Items  []Item         `json:"items"`
	Cursor store.Sequence `json:"cursor"`
}

type deliverResult struct {
	api.Object

	Run    *Run           `json:"run,omitzero"`
	Cursor store.Sequence `json:"cursor"`
}

type editInboxParams struct {
	api.Object

	Chat     id.Chat  `json:"chat"`
	Item     id.Entry `json:"item"`
	Text     string   `json:"text"`
	Delivery Delivery `json:"delivery"`
}

type removeParams struct {
	api.Object

	Chat id.Chat  `json:"chat"`
	Item id.Entry `json:"item"`
}

type reorderParams struct {
	api.Object

	Chat  id.Chat    `json:"chat"`
	Items []id.Entry `json:"items"`
}

func (c *Chats) listInbox(ctx context.Context, _ api.Owner, p chatParams) (inboxResult, error) {
	if _, err := requireChat(ctx, c.store, p.Chat); err != nil {
		return inboxResult{}, err
	}

	waiting, err := store.Inbox(ctx, c.store, p.Chat)

	return inboxResult{Items: itemsFrom(waiting)}, err
}

func (c *Chats) editInbox(ctx context.Context, _ api.Owner, p editInboxParams) (changedInbox, error) {
	if p.Text == "" {
		return changedInbox{}, &api.Error{Code: api.CodeBadRequest, Message: "inbox.edit: text is empty"}
	}

	return c.changeInbox(ctx, p.Chat, func(tx *store.Tx) error {
		waiting, err := store.Inbox(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		at := slices.IndexFunc(waiting, func(item store.Item) bool { return item.ID == p.Item })
		if at < 0 {
			return notWaiting(p.Chat, p.Item)
		}

		if kind := Kind(waiting[at].Kind); kind != KindMessage {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("item %s is a waiting %s, which can only be removed", p.Item, kind)}
		}

		_, err = store.Revise(ctx, tx, p.Chat, store.Item{ID: p.Item, Delivery: string(p.Delivery), Text: p.Text})

		return err
	})
}

func (c *Chats) removeFromInbox(ctx context.Context, _ api.Owner, p removeParams) (changedInbox, error) {
	return c.changeInbox(ctx, p.Chat, func(tx *store.Tx) error {
		removed, err := store.Dequeue(ctx, tx, p.Chat, p.Item)
		if err != nil {
			return err
		}

		if !removed {
			return notWaiting(p.Chat, p.Item)
		}

		return nil
	})
}

func (c *Chats) reorderInbox(ctx context.Context, _ api.Owner, p reorderParams) (changedInbox, error) {
	return c.changeInbox(ctx, p.Chat, func(tx *store.Tx) error {
		waiting, err := store.Inbox(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		current := make([]id.Entry, len(waiting))

		for i, message := range waiting {
			current[i] = message.ID
		}

		order := slices.Clone(p.Items)

		slices.SortFunc(current, id.Entry.Compare)
		slices.SortFunc(order, id.Entry.Compare)

		if !slices.Equal(current, order) {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("inbox.reorder: list every item waiting in chat %s exactly once", p.Chat)}
		}

		return store.Reorder(ctx, tx, p.Chat, p.Items)
	})
}

func (c *Chats) deliverInbox(ctx context.Context, _ api.Owner, p chatParams) (deliverResult, error) {
	var result deliverResult

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		if err := store.SetHeld(ctx, tx, p.Chat, false); err != nil {
			return err
		}

		run, err := dispatch(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		if run != nil {
			result.Run = new(runFrom(*run))
		}

		result.Cursor, err = store.Position(ctx, tx)

		return err
	})

	return result, err
}

// changeInbox applies an owner's change to the inbox, then delivers what the
// change made deliverable: an attached message turned into a steer, or an
// edit brought to the front.
func (c *Chats) changeInbox(ctx context.Context, chat id.Chat, change func(*store.Tx) error) (changedInbox, error) {
	var result changedInbox

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, chat); err != nil {
			return err
		}

		if err := change(tx); err != nil {
			return err
		}

		if _, err := dispatch(ctx, tx, chat); err != nil {
			return err
		}

		waiting, err := store.Inbox(ctx, tx, chat)
		if err != nil {
			return err
		}

		result.Items = itemsFrom(waiting)
		result.Cursor, err = store.Position(ctx, tx)

		return err
	})

	return result, err
}

// enqueue puts an item in the inbox and delivers at once if the chat is idle.
// The result says whether the item landed and whether it started a run.
//
// A held inbox changes two things. A steer or queue message releases the
// hold, as the owner has taken the chat up again. An edit or a move goes
// ahead of the held messages, because it is meant for now, and leaves them
// held.
func enqueue(ctx context.Context, tx *store.Tx, chat id.Chat, item store.Item) (deliveryResult, error) {
	result := deliveryResult{Item: item.ID}

	held, err := store.Held(ctx, tx, chat)
	if err != nil {
		return result, err
	}

	jumpsAhead := held && Kind(item.Kind) != KindMessage
	releasesHold := held && Kind(item.Kind) == KindMessage && Delivery(item.Delivery) != DeliveryAttach

	if releasesHold {
		err = store.SetHeld(ctx, tx, chat, false)
	}

	if err != nil {
		return result, err
	}

	if jumpsAhead {
		err = store.EnqueueFirst(ctx, tx, chat, item)
	} else {
		err = store.Enqueue(ctx, tx, chat, item)
	}

	if err != nil {
		return result, err
	}

	if Delivery(item.Delivery) != DeliveryAttach {
		run, dispatchErr := dispatch(ctx, tx, chat)
		if dispatchErr != nil {
			return result, dispatchErr
		}

		if run != nil && run.Input == item.ID {
			result.Run = new(runFrom(*run))
		}
	}

	if result.Cursor, err = store.Position(ctx, tx); err != nil {
		return result, err
	}

	waiting, err := store.Inbox(ctx, tx, chat)
	if err != nil {
		return result, err
	}

	if slices.ContainsFunc(waiting, func(other store.Item) bool { return other.ID == item.ID }) {
		return result, nil
	}

	applied := item.ID

	if Kind(item.Kind) == KindMove {
		applied = *item.Target
	}

	node, _, err := store.Lookup[Message](ctx, tx, chat, applied)
	result.Entry = new(entryFrom(node))

	return result, err
}

// dispatch starts the chat's next run from its inbox and returns it. It
// starts nothing while a run is live. While the inbox is held it still
// applies the edits and moves at the front, and delivers no message.
func dispatch(ctx context.Context, tx *store.Tx, chat id.Chat) (*store.Run, error) {
	_, live, err := store.LiveRun(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	if live {
		return nil, nil
	}

	run, err := applyBranchChanges(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	if run != nil {
		return run, nil
	}

	held, err := store.Held(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	if held {
		return nil, nil
	}

	waiting, err := store.Inbox(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	next := nextDelivery(waiting)
	if len(next) == 0 {
		return nil, nil
	}

	tip, err := store.Head(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	return startRun(ctx, tx, chat, tip, next)
}

// nextDelivery picks the messages that start the next run, looking no further
// than the first edit or move. Steers go first, with the attached messages
// before the last of them; a steer is meant for now, so it doesn't wait behind
// a queued message. Without a steer, the first queued message goes, with the
// attached messages before it.
func nextDelivery(waiting []store.Item) []store.Item {
	var along, queued []store.Item

	steered := 0

	for _, item := range waiting {
		if Kind(item.Kind) != KindMessage {
			break
		}

		switch Delivery(item.Delivery) {
		case DeliveryQueue:
			if queued == nil {
				queued = append(slices.Clone(along), item)
			}
		case DeliverySteer:
			along = append(along, item)
			steered = len(along)
		default:
			along = append(along, item)
		}
	}

	if steered > 0 {
		return along[:steered]
	}

	return queued
}

// applyBranchChanges applies the moves at the front of the inbox, and starts
// the edit that follows them if there is one. It returns the run an edit
// started.
func applyBranchChanges(ctx context.Context, tx *store.Tx, chat id.Chat) (*store.Run, error) {
	waiting, err := store.Inbox(ctx, tx, chat)
	if err != nil {
		return nil, err
	}

	for _, item := range waiting {
		switch Kind(item.Kind) {
		case KindMove:
			if err := store.MoveHead(ctx, tx, chat, *item.Target); err != nil {
				return nil, err
			}

			if _, err := store.Dequeue(ctx, tx, chat, item.ID); err != nil {
				return nil, err
			}
		case KindEdit:
			target, err := requireEntry(ctx, tx, chat, *item.Target)
			if err != nil {
				return nil, err
			}

			return startRun(ctx, tx, chat, target.Parent, []store.Item{item})
		default:
			// An attached message only rides along with a delivery, so it can't
			// hold back an edit or a move behind it. It stays in the inbox and
			// lands with whatever is delivered next.
			if Delivery(item.Delivery) != DeliveryAttach {
				return nil, nil
			}
		}
	}

	return nil, nil
}

// startRun lands the messages under parent and queues a run for them. A run
// starting is the owner taking the chat up again, so it ends any hold.
func startRun(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, messages []store.Item) (*store.Run, error) {
	run := id.NewRun()

	if err := store.SetHeld(ctx, tx, chat, false); err != nil {
		return nil, err
	}

	landed, err := land(ctx, tx, chat, parent, run, messages)
	if err != nil {
		return nil, err
	}

	admitted, err := store.AdmitRun(ctx, tx, run, chat, landed)

	return &admitted, err
}

func land(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, run id.Run, messages []store.Item) (id.Entry, error) {
	tip := parent

	for _, message := range messages {
		node, err := store.Append(ctx, tx, chat, message.ID, tip, run, textMessage(RoleUser, message.Text))
		if err != nil {
			return id.Entry{}, err
		}

		if _, err := store.Dequeue(ctx, tx, chat, message.ID); err != nil {
			return id.Entry{}, err
		}

		tip = &node.ID
	}

	return *tip, store.MoveHead(ctx, tx, chat, *tip)
}

func notWaiting(chat id.Chat, message id.Entry) error {
	return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("item %s isn't waiting in chat %s", message, chat)}
}

func itemsFrom(messages []store.Item) []Item {
	waiting := make([]Item, len(messages))

	for i, message := range messages {
		waiting[i] = Item{ID: message.ID, Kind: Kind(message.Kind), Delivery: Delivery(message.Delivery), Text: message.Text, Target: message.Target}
	}

	return waiting
}
