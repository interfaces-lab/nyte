package chats

import (
	"cmp"
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type removeParams struct {
	api.Object
	Chat id.Chat  `json:"chat"`
	Item id.Entry `json:"item"`
}

type editWaitingParams struct {
	api.Object
	Chat     id.Chat        `json:"chat"`
	Item     id.Entry       `json:"item"`
	Text     string         `json:"text,omitzero"`
	Files    []Attachment   `json:"files,omitzero"`
	Delivery store.Delivery `json:"delivery,omitzero"`
}

type moveWaitingParams struct {
	api.Object
	Chat   id.Chat   `json:"chat"`
	Item   id.Entry  `json:"item"`
	Before *id.Entry `json:"before,omitzero" jsonschema:"the waiting message to put it before; without one it goes last"`
}

func (c *Chats) Answer(ctx context.Context, chat id.Chat, question, text string) error {
	_, err := c.write(ctx, func(tx *store.Tx) error {
		saved, err := requireChat(ctx, tx, chat)
		if err != nil {
			return err
		}
		return enqueue(ctx, tx, saved, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text, Answers: &Answers{Question: question}})
	})
	return err
}

// ReportJob tells a chat that a job it started has ended, which starts a run
// when none is going. A chat the owner stopped is told with their next
// message, and an idle subagent, whose own report has gone out, isn't told.
func (c *Chats) ReportJob(ctx context.Context, chat id.Chat, job Job, code int, text string) error {
	end := store.EndCompleted
	switch {
	case code < 0:
		end = store.EndStopped
	case code > 0:
		end = store.EndFailed
	}
	_, err := c.write(ctx, func(tx *store.Tx) error {
		saved, err := requireChat(ctx, tx, chat)
		if err != nil {
			return err
		}
		latest, _, err := store.LatestRun(ctx, tx, chat)
		if err != nil || saved.Parent != nil && !latest.Status.Live() {
			return err
		}
		if latest.Status == store.RunStopped {
			if err := store.SetHeld(ctx, tx, chat, true); err != nil {
				return err
			}
		}
		if err := store.Enqueue(ctx, tx, chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text, Job: &job, End: end}); err != nil {
			return err
		}
		return dispatch(ctx, tx, chat)
	})
	return err
}

// tell gives a chat the report of what its agent left working, which starts a
// run when none is going, unless the owner's Stop holds the chat.
func tell(ctx context.Context, tx *store.Tx, chat id.Chat, report store.Item) error {
	saved, err := requireChat(ctx, tx, chat)
	if err != nil {
		return err
	}
	if saved.Held, err = stillHeld(ctx, tx, saved); err != nil {
		return err
	}
	if err := store.Enqueue(ctx, tx, chat, report); err != nil {
		return err
	}
	return dispatchChat(ctx, tx, saved)
}

// stillHeld lifts a hold that only the reports of subagents and jobs wait
// behind: they go with whatever the chat does next, and keep nothing else
// waiting.
func stillHeld(ctx context.Context, tx *store.Tx, chat store.Chat) (bool, error) {
	if !chat.Held {
		return false, nil
	}
	waiting, err := store.Inbox(ctx, tx, chat.ID)
	if err != nil || slices.ContainsFunc(waiting, func(item store.Item) bool { return item.Job == nil && item.From == nil }) {
		return true, err
	}
	return false, store.SetHeld(ctx, tx, chat.ID, false)
}

func (c *Chats) removeFromInbox(ctx context.Context, _ api.Owner, p removeParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		removed, err := store.Withdraw(ctx, tx, p.Chat, p.Item)
		if err != nil {
			return err
		}
		if !removed {
			if _, from, withdrawn, err := store.Withdrawn(ctx, tx, p.Item); err != nil || withdrawn && from == p.Chat {
				return err
			}
			return apiErrf(api.CodeNotFound, "message %s isn't waiting in chat %s", p.Item, p.Chat)
		}
		if !chat.Held {
			return nil
		}
		if waiting, err := store.Inbox(ctx, tx, p.Chat); err != nil || len(waiting) > 0 {
			return err
		}
		return store.SetHeld(ctx, tx, p.Chat, false)
	})
}

func (c *Chats) deliverInbox(ctx context.Context, _ api.Owner, p chatParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		if chat.Held {
			if err := store.SetHeld(ctx, tx, p.Chat, false); err != nil {
				return err
			}
			chat.Held = false
		}
		return dispatchChat(ctx, tx, chat)
	})
}

func (c *Chats) editWaiting(ctx context.Context, _ api.Owner, p editWaitingParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, apiErr(api.CodeBadRequest, "inbox.edit: the message would be empty; give text, files or both")
	}
	var files []store.File
	var unread error
	if len(p.Files) > 0 {
		var paths []string
		if err := c.store.Read(ctx, func(from *store.Snapshot) error {
			chat, err := requireChat(ctx, from, p.Chat)
			if err != nil {
				return err
			}
			paths, err = resolvePaths(chat.Folder, p.Files)
			return err
		}); err != nil {
			return api.None{}, err
		}
		files, unread = describeFiles(paths)
	}
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		waiting, err := requireWaiting(ctx, tx, p.Chat, p.Item)
		if err != nil {
			return err
		}
		// Its files don't matter if the message has left the inbox.
		if unread != nil {
			return unread
		}
		return store.EditWaiting(ctx, tx, p.Chat, store.Item{ID: p.Item, Delivery: cmp.Or(p.Delivery, waiting.Delivery), Text: p.Text, Files: files})
	})
}

func (c *Chats) moveWaiting(ctx context.Context, _ api.Owner, p moveWaitingParams) (api.None, error) {
	return c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}
		if _, err := requireWaiting(ctx, tx, p.Chat, p.Item); err != nil {
			return err
		}
		if p.Before != nil {
			if _, err := requireWaiting(ctx, tx, p.Chat, *p.Before); err != nil || *p.Before == p.Item {
				return err
			}
		}
		return store.MoveWaiting(ctx, tx, p.Chat, p.Item, p.Before)
	})
}

func requireWaiting(ctx context.Context, from store.Reader, chat id.Chat, message id.Entry) (store.Item, error) {
	if waiting, in, found, err := store.Waiting(ctx, from, message); err != nil || found && in == chat {
		return waiting, err
	}
	if landed, found, err := store.Lookup[Message](ctx, from, message); err != nil {
		return store.Item{}, err
	} else if found && landed.Chat == chat {
		return store.Item{}, apiErrf(api.CodeConflict, "message %s has left the inbox and landed in chat %s; change it with chats.edit", message, chat)
	}
	return store.Item{}, apiErrf(api.CodeNotFound, "message %s isn't waiting in chat %s", message, chat)
}

func enqueue(ctx context.Context, tx *store.Tx, chat store.Chat, message store.Item) error {
	if chat.Held {
		if err := store.SetHeld(ctx, tx, chat.ID, false); err != nil {
			return err
		}
		chat.Held = false
	}
	if _, live, err := store.LiveRun(ctx, tx, chat.ID); err != nil {
		return err
	} else if live {
		return store.Enqueue(ctx, tx, chat.ID, message)
	}
	waiting, err := store.Inbox(ctx, tx, chat.ID)
	if err != nil {
		return err
	}
	if len(waiting) == 0 {
		run := id.NewRun()
		input, err := appendItem(ctx, tx, chat.ID, chat.Head, run, message)
		if err != nil {
			return err
		}
		if headErr := store.MoveHead(ctx, tx, chat.ID, input); headErr != nil {
			return headErr
		}
		return store.AdmitRun(ctx, tx, run, chat.ID, input)
	}
	if err := store.Enqueue(ctx, tx, chat.ID, message); err != nil {
		return err
	}
	return dispatchFree(ctx, tx, chat, append(waiting, message))
}

func dispatch(ctx context.Context, tx *store.Tx, chat id.Chat) error {
	saved, err := requireChat(ctx, tx, chat)
	if err != nil {
		return err
	}
	return dispatchChat(ctx, tx, saved)
}

func dispatchChat(ctx context.Context, tx *store.Tx, chat store.Chat) error {
	if chat.Held {
		return nil
	}
	if _, live, err := store.LiveRun(ctx, tx, chat.ID); err != nil || live {
		return err
	}
	waiting, err := store.Inbox(ctx, tx, chat.ID)
	if err != nil {
		return err
	}
	return dispatchFree(ctx, tx, chat, waiting)
}

func dispatchFree(ctx context.Context, tx *store.Tx, chat store.Chat, free []store.Item) error {
	if len(free) == 0 {
		return nil
	}
	next := steers(free)
	if len(next) == 0 {
		next = free[:1]
	}
	run := id.NewRun()
	input, err := land(ctx, tx, chat.ID, chat.Head, run, next)
	if err != nil {
		return err
	}
	return store.AdmitRun(ctx, tx, run, chat.ID, input)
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

func land(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, run id.Run, messages []store.Item) (id.Entry, error) {
	for _, message := range messages {
		entry, err := appendItem(ctx, tx, chat, parent, run, message)
		if err != nil {
			return entry, err
		}
		if _, err = store.Dequeue(ctx, tx, chat, message.ID); err != nil {
			return entry, err
		}
		parent = &entry
	}
	return *parent, store.MoveHead(ctx, tx, chat, *parent)
}

func appendItem(ctx context.Context, tx *store.Tx, chat id.Chat, parent *id.Entry, run id.Run, message store.Item) (id.Entry, error) {
	landing := userMessage(message.Text, message.Files)
	landing.From, landing.End, landing.Job, landing.Answers, landing.SentBy = message.From, message.End, message.Job, message.Answers, message.SentBy
	node, err := store.Append(ctx, tx, chat, message.ID, parent, run, landing)
	return node.ID, err
}
