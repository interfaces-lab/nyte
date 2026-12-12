package chats

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// wait is a call's wait on a subagent's run, which its own run shows.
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
	if !found || chat.Parent == nil || chat.Parent.Chat != call.run.Chat {
		return store.Chat{}, fmt.Errorf("%s isn't a subagent of this chat; give the ID delegate answered with", child)
	}
	return chat, nil
}

func (c *Chats) SendTo(ctx context.Context, call *ToolCall, child id.Chat, text string) error {
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}
		if err := store.SetParent(ctx, tx, child, store.Parent{Chat: chat.Parent.Chat, Run: call.run.ID, Call: call.ID, Background: true}); err != nil {
			return err
		}
		return enqueue(ctx, tx, chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text})
	})
	if err == nil {
		call.delegatedTo(child)
	}
	return err
}

func (c *Chats) AwaitSubagent(ctx context.Context, call *ToolCall, child id.Chat, wait time.Duration) (Awaited, error) {
	changed, forget := c.store.WatchChat(child)
	defer forget()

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
			p := *chat.Parent
			p.Background, p.Reported = false, false
			return store.SetParent(settle, tx, child, p)
		}
		ended = true
		awaited.Report, awaited.Outcome, err = report(settle, tx, run)
		return err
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
		timer := time.NewTimer(wait)
		defer timer.Stop()
		expired = timer.C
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
		select {
		case <-changed:
			continue
		case <-expired:
		case <-ctx.Done():
		}
		return Awaited{Working: true}, c.store.Write(settle, func(tx *store.Tx) error {
			chat, err := subagentOf(settle, tx, call, child)
			if err != nil {
				return err
			}
			chat.Parent.Background, chat.Parent.Reported = true, false
			if setErr := store.SetParent(settle, tx, child, *chat.Parent); setErr != nil {
				return setErr
			}
			done, _, err := store.LatestRun(settle, tx, child)
			if err != nil || done.Status.Live() {
				return err
			}
			return reportToParent(settle, tx, chat, done)
		})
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
		if setErr := store.SetParent(ctx, tx, child, p); setErr != nil {
			return setErr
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
	return true, c.stop(ctx, live)
}
