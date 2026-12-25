package chats

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type wait struct {
	call string
	chat id.Chat
}

type Awaited struct {
	Report  string
	Outcome Outcome
	Working bool
}

func subagentOf(ctx context.Context, from store.Reader, call *ToolCall, child id.Chat) (store.Chat, error) {
	chat, found, err := store.GetChat(ctx, from, child)
	if err != nil {
		return store.Chat{}, err
	}
	if !found || chat.Parent == nil || chat.Parent.Chat != call.work.chat {
		return store.Chat{}, fmt.Errorf("%s isn't a subagent of this chat; give the ID delegate answered with", child)
	}
	return chat, nil
}

func (c *Chats) SendTo(ctx context.Context, call *ToolCall, child id.Chat, text string) error {
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.requireGoing(call); err != nil {
			return err
		}
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}
		if err := store.SetParent(ctx, tx, child, store.Parent{Chat: chat.Parent.Chat, Run: call.work.run, Call: call.ID, Background: true}); err != nil {
			return err
		}
		return enqueue(ctx, tx, chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text, SentBy: &Sender{Chat: call.work.chat, Model: call.work.model}})
	})
	if err == nil {
		call.delegatedTo(child)
	}
	return err
}

func steered(ctx context.Context, from store.Reader, chat id.Chat) (bool, error) {
	waiting, err := store.Inbox(ctx, from, chat)
	return slices.ContainsFunc(waiting, ownSteer), err
}

func (c *Chats) background(ctx context.Context, call *ToolCall, child id.Chat) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}
		return reportLater(ctx, tx, chat)
	})
}

// reportLater has the subagent's report reach its parent as a message, now if
// its run has ended.
func reportLater(ctx context.Context, tx *store.Tx, child store.Chat) error {
	child.Parent.Background, child.Parent.Reported = true, false
	if err := store.SetParent(ctx, tx, child.ID, *child.Parent); err != nil {
		return err
	}
	done, _, err := store.LatestRun(ctx, tx, child.ID)
	if err != nil || done.Status.Live() {
		return err
	}
	return reportToParent(ctx, tx, child, done)
}

func (c *Chats) AwaitSubagent(ctx context.Context, call *ToolCall, child id.Chat, wait time.Duration) (Awaited, error) {
	changed, forget := c.store.WatchChat(child)
	defer forget()
	sent, forgetSent := c.store.WatchChat(call.work.chat)
	defer forgetSent()

	settle := context.WithoutCancel(ctx)
	var awaited Awaited
	ended := false
	if err := c.store.Write(settle, func(tx *store.Tx) error {
		chat, err := subagentOf(settle, tx, call, child)
		if err != nil {
			return err
		}
		run, _, err := store.LatestRun(settle, tx, child)
		if err != nil {
			return err
		}
		if run.Status.Live() {
			return store.SetParent(settle, tx, child, store.Parent{Chat: chat.Parent.Chat, Run: call.work.run, Call: call.ID})
		}
		ended = true
		awaited.Report, awaited.Outcome, err = report(settle, tx, run)
		if err != nil || !chat.Parent.Reported {
			return err
		}
		waiting, err := store.Inbox(settle, tx, call.work.chat)
		if err != nil {
			return err
		}
		for _, item := range waiting {
			if item.From != nil && *item.From == child && item.Text == awaited.Report {
				_, err = store.Dequeue(settle, tx, call.work.chat, item.ID)
				return err
			}
		}
		return nil
	}); err != nil || ended {
		if err == nil {
			call.delegatedTo(child)
		}
		return awaited, err
	}
	call.delegatedTo(child)
	defer call.waitOn(child)()

	var expired <-chan time.Time
	if wait > 0 {
		expired = time.After(wait)
	}

	for {
		run, _, err := store.LatestRun(settle, c.store, child)
		if err != nil {
			return Awaited{}, err
		}
		if !run.Status.Live() {
			awaited.Report, awaited.Outcome, err = report(settle, c.store, run)
			return awaited, err
		}
		owner, err := steered(settle, c.store, call.work.chat)
		if err != nil {
			return Awaited{}, err
		}
		if !owner {
			select {
			case <-changed:
				continue
			case <-sent:
				continue
			case <-expired:
			case <-ctx.Done():
				// A Stop of the run marks the subagent stopping before it cancels
				// the call, and the call then answers with how the subagent ended.
				run, _, err := store.LatestRun(settle, c.store, child)
				if err != nil {
					return Awaited{}, err
				}
				if run.Status != store.RunQueued && run.Status != store.RunRunning && !errors.Is(context.Cause(ctx), api.ErrStopping) {
					if _, err := c.stop(settle, run, stopOnTheWay); err != nil {
						return Awaited{}, err
					}
					continue
				}
			}
		}
		return Awaited{Working: true}, c.background(settle, call, child)
	}
}

func (c *Chats) SubagentPath(ctx context.Context, call *ToolCall, child id.Chat) ([]Message, error) {
	var said []Message
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := subagentOf(ctx, from, call, child)
		if err != nil {
			return err
		}
		path, err := store.Path[Message](ctx, from, child, *chat.Head)
		if err != nil {
			return err
		}
		said = make([]Message, len(path))
		for i, node := range path {
			said[i] = node.Body
		}
		return nil
	})
	if err == nil {
		call.delegatedTo(child)
	}
	return said, err
}

func (c *Chats) StopSubagent(ctx context.Context, call *ToolCall, child id.Chat) (bool, error) {
	var live store.Run
	var going bool
	if err := c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}
		p := *chat.Parent
		p.Background = false
		if err := store.SetParent(ctx, tx, child, p); err != nil {
			return err
		}
		live, going, err = store.LiveRun(ctx, tx, child)
		return err
	}); err != nil {
		return false, err
	}
	call.delegatedTo(child)
	if !going {
		return false, nil
	}
	_, err := c.stop(ctx, live, stopOnTheWay)
	return true, err
}
