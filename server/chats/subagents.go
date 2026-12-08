package chats

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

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
	return c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}

		if err := store.SetParent(ctx, tx, child, store.Parent{Chat: chat.Parent.Chat, Run: call.run.ID, Call: call.ID, Background: true}); err != nil {
			return err
		}

		return enqueue(ctx, tx, chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text})
	})
}

func (c *Chats) AwaitSubagent(ctx context.Context, call *ToolCall, child id.Chat, wait time.Duration) (Awaited, error) {
	changed, forget := c.store.WatchChat(child)
	defer forget()

	settle := context.WithoutCancel(ctx)

	var awaited Awaited

	ended := false

	err := c.store.Write(settle, func(tx *store.Tx) error {
		chat, err := subagentOf(settle, tx, call, child)
		if err != nil {
			return err
		}

		run, _, err := store.LatestRun(settle, tx, child)
		if err != nil {
			return err
		}

		if run.Status.Live() {
			unreported := *chat.Parent
			unreported.Background, unreported.Reported = false, false

			return store.SetParent(settle, tx, child, unreported)
		}

		ended = true
		awaited.Report, awaited.Outcome, err = report(settle, tx, run)

		return err
	})
	if err != nil || ended {
		return awaited, err
	}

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

			ended, _, err := store.LatestRun(settle, tx, child)
			if err != nil || ended.Status.Live() {
				return err
			}

			return reportToParent(settle, tx, chat, ended)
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
		for _, node := range path {
			said = append(said, node.Body)
		}

		return err
	})

	return said, err
}

func (c *Chats) StopSubagent(ctx context.Context, call *ToolCall, child id.Chat) (bool, error) {
	var live store.Run

	var going bool

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}

		quiet := *chat.Parent
		quiet.Background = false

		if setErr := store.SetParent(ctx, tx, child, quiet); setErr != nil {
			return setErr
		}

		live, going, err = store.LiveRun(ctx, tx, child)

		return err
	})
	if err != nil || !going {
		return false, err
	}

	return true, c.stop(ctx, live)
}
