package chats

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// wait is a call's wait on a subagent's run, which its own run shows.
type wait struct {
	call string
	chat id.Chat
}

// Awaited is how a wait for a subagent ended: the subagent's report and the
// outcome of its run, or Working when the wait ended with the subagent still
// at work.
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

// SendTo sends text to child, a subagent of call's chat, as a steer. The
// subagent then works in the background for call's run, and its report
// reaches the parent's inbox. It returns an error once call's run is ending,
// and when child isn't a subagent of call's chat.
func (c *Chats) SendTo(ctx context.Context, call *ToolCall, child id.Chat, text string) error {
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.requireGoing(call); err != nil {
			return err
		}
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

// steered reports whether a message of the owner's waits to steer chat's run.
// A subagent's report waits there too, and steers nothing away from a wait.
func steered(ctx context.Context, from store.Reader, chat id.Chat) (bool, error) {
	waiting, err := store.Inbox(ctx, from, chat)
	return slices.ContainsFunc(waiting, func(item store.Item) bool {
		return item.Delivery == store.DeliverySteer && item.From == nil
	}), err
}

// background ends call's wait on child while child works on: its report
// reaches the parent as a message.
func (c *Chats) background(ctx context.Context, call *ToolCall, child id.Chat) error {
	return c.store.Write(ctx, func(tx *store.Tx) error {
		chat, err := subagentOf(ctx, tx, call, child)
		if err != nil {
			return err
		}
		chat.Parent.Background, chat.Parent.Reported = true, false
		if err := store.SetParent(ctx, tx, child, *chat.Parent); err != nil {
			return err
		}
		done, _, err := store.LatestRun(ctx, tx, child)
		if err != nil || done.Status.Live() {
			return err
		}
		return reportToParent(ctx, tx, chat, done)
	})
}

// AwaitSubagent waits for child's run to end and answers its report. The wait
// ends with the run still working once wait has passed, or once the owner
// steers the chat that waits.
func (c *Chats) AwaitSubagent(ctx context.Context, call *ToolCall, child id.Chat, wait time.Duration) (Awaited, error) {
	changed, forget := c.store.WatchChat(child)
	defer forget()
	sent, forgetSent := c.store.WatchChat(call.run.Chat)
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
			p := *chat.Parent
			p.Background, p.Reported = false, false
			return store.SetParent(settle, tx, child, p)
		}
		ended = true
		awaited.Report, awaited.Outcome, err = report(settle, tx, run)
		if err != nil || !chat.Parent.Reported {
			return err
		}
		waiting, err := store.Inbox(settle, tx, call.run.Chat)
		if err != nil {
			return err
		}
		for _, item := range waiting {
			if item.From != nil && *item.From == child && item.Text == awaited.Report {
				_, err = store.Dequeue(settle, tx, call.run.Chat, item.ID)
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
		owner, err := steered(settle, c.store, call.run.Chat)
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
			}
		}
		return Awaited{Working: true}, c.background(settle, call, child)
	}
}

// SubagentPath returns the messages on the path of child, a subagent of
// call's chat.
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

// StopSubagent stops the going run of child, a subagent of call's chat, and
// reports whether one was going. The stopped subagent sends no report.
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
