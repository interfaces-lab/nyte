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

// Awaited is the tool result of waiting for a subagent.
type Awaited struct {
	Report  string
	Outcome Outcome
}

type waitState string

const (
	waitActive  waitState = "active"
	waitSteered waitState = "steered"
	waitLeaving waitState = "leaving"
)

type wait struct {
	call  string
	chat  id.Chat
	state waitState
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
		if err := c.going(call.work); err != nil {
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

// AwaitSubagent takes the latest report or waits for the subagent to finish.
func (c *Chats) AwaitSubagent(ctx context.Context, call *ToolCall, child id.Chat, wait time.Duration) (Awaited, error) {
	settle := context.WithoutCancel(ctx)
	var awaited Awaited
	if err := c.store.Write(settle, func(tx *store.Tx) error {
		if err := c.going(call.work); err != nil {
			return err
		}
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
		awaited, err = report(settle, tx, run)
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
	}); err != nil {
		return Awaited{}, err
	}
	call.delegatedTo(child)
	if awaited.Outcome != "" {
		return awaited, nil
	}
	return c.await(ctx, call, child, wait, func(ctx context.Context) (store.Run, error) {
		run, _, err := store.LatestRun(ctx, c.store, child)
		return run, err
	})
}

func (c *Chats) await(ctx context.Context, call *ToolCall, child id.Chat, timeout time.Duration, read func(context.Context) (store.Run, error)) (Awaited, error) {
	changed, forget := c.store.WatchChat(child)
	defer forget()
	sent, forgetSent := c.store.WatchChat(call.work.chat)
	defer forgetSent()
	var expired <-chan time.Time
	if timeout > 0 {
		expired = time.After(timeout)
	}

	settle := context.WithoutCancel(ctx)
	waiting, leave := call.waitOn(child)
	defer leave()
	for {
		run, err := read(settle)
		if err != nil {
			return Awaited{}, err
		}
		if !run.Status.Live() {
			return report(settle, c.store, run)
		}
		c.mu.Lock()
		landed := waiting.state == waitSteered
		c.mu.Unlock()
		if landed {
			break
		}
		joining, err := call.work.joining(settle, c.store)
		if err != nil {
			return Awaited{}, err
		}
		if slices.ContainsFunc(joining, ownSteer) {
			break
		}
		select {
		case <-changed:
			continue
		case <-sent:
			continue
		case <-expired:
		case <-ctx.Done():
		}
		break
	}
	return c.leaveWait(ctx, call, waiting)
}

func (c *Chats) leaveWait(ctx context.Context, call *ToolCall, waiting *wait) (Awaited, error) {
	settle := context.WithoutCancel(ctx)
	var stopped bool
	err := c.store.Write(settle, func(tx *store.Tx) error {
		parent, err := requireRun(settle, tx, call.work.run)
		// Stop marks the run before it looks up the children it must stop.
		if stopped = parent.Status.Stopping(); err != nil || stopped {
			return err
		}
		other := call.nextWait(waiting)
		chat, err := subagentOf(settle, tx, call, waiting.chat)
		if err != nil || chat.Parent.Background || chat.Parent.Call != waiting.call {
			return err
		}
		if other != nil {
			chat.Parent.Call = other.call
			return store.SetParent(settle, tx, waiting.chat, *chat.Parent)
		}
		return reportLater(settle, tx, chat)
	})
	switch {
	case err != nil:
		return Awaited{}, err
	case stopped:
		return Awaited{Report: CutOff(ctx), Outcome: OutcomeStopped}, nil
	case ctx.Err() == nil || errors.Is(context.Cause(ctx), api.ErrStopping):
		return Awaited{Report: waiting.chat.String() + " is still working. Its report will arrive as a message.", Outcome: OutcomeOK}, nil
	}
	outcome := OutcomeError
	if call.parent != nil && call.parent.Context.Err() != nil {
		outcome = OutcomeStopped
	}
	return Awaited{Report: fmt.Sprintf("Stopped waiting for %s. The subagent is still working.", waiting.chat), Outcome: outcome}, nil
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
