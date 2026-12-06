package chats

import (
	"cmp"
	"context"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// Model names a model by its provider and its ID there.
type Model = store.Model

// Delegation is a task handed to another agent. Model and Folder are the
// delegating chat's own when left empty. Background says the call that
// delegates won't wait: the report goes to its chat's inbox.
type Delegation struct {
	Task       string
	Model      *Model
	Folder     string
	Background bool
}

// Delegate starts a chat of its own for a task that a tool call hands to
// another agent, and returns the chat and the run that works the task. The
// chat is one like any other: the owner can open it, steer it and stop it.
// It remembers the call it came from. Started in the background, it gives
// its report to the parent's inbox when the run ends.
func (c *Chats) Delegate(ctx context.Context, call *ToolCall, task Delegation) (store.Run, error) {
	var delegated store.Run

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		parent, err := requireChat(ctx, tx, call.run.Chat)
		if err != nil {
			return err
		}

		if offeredErr := c.offered(task.Model); offeredErr != nil {
			return offeredErr
		}

		now := time.Now().UTC()
		child := store.Chat{
			ID:        id.NewChat(),
			Title:     titleFrom(task.Task),
			Folder:    cmp.Or(task.Folder, parent.Folder),
			Model:     cmp.Or(task.Model, parent.Model),
			Thinking:  parent.Thinking,
			Parent:    &store.Parent{Chat: parent.ID, Run: call.run.ID, Call: call.ID, Background: task.Background},
			CreatedAt: now,
			UpdatedAt: now,
		}

		if insertErr := store.InsertChat(ctx, tx, child); insertErr != nil {
			return insertErr
		}

		if sendErr := enqueue(ctx, tx, child, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: task.Task}); sendErr != nil {
			return sendErr
		}

		delegated, _, err = store.LiveRun(ctx, tx, child.ID)

		return err
	})

	return delegated, err
}

// Await waits for a delegated run to end and returns its report. If ctx ends
// first, because the call that delegated was told to end, the run is stopped
// and its report says so: a delegated task doesn't outlive the call that
// waits for it.
func (c *Chats) Await(ctx context.Context, delegated store.Run) (string, Outcome, error) {
	changed, forget := c.store.WatchChat(delegated.Chat)
	defer forget()

	settle := context.WithoutCancel(ctx)

	for {
		run, err := requireRun(settle, c.store, delegated.ID)
		if err != nil {
			return "", OutcomeUnknown, err
		}

		if !run.Status.Live() {
			return report(settle, c.store, run)
		}

		select {
		case <-changed:
		case <-ctx.Done():
			if _, err := c.stop(settle, run); err != nil {
				return "", OutcomeUnknown, err
			}
		}
	}
}

// report is what a delegated run has to say for itself: the last text it
// wrote, and how it ended.
func report(ctx context.Context, from store.Reader, run store.Run) (string, Outcome, error) {
	written, err := store.RunEntries[Message](ctx, from, run.ID)
	if err != nil {
		return "", OutcomeUnknown, err
	}

	said := ""

	for _, node := range written {
		if node.Body.Role != RoleAssistant {
			continue
		}

		var text strings.Builder

		for _, part := range node.Body.Parts {
			if part.Type == PartText {
				text.WriteString(part.Text)
			}
		}

		if text.Len() > 0 {
			said = text.String()
		}
	}

	switch run.Status {
	case store.RunCompleted:
		return said, OutcomeOK, nil
	case store.RunStopped:
		return strings.TrimSpace(said + "\nStopped before it finished."), OutcomeStopped, nil
	}

	return strings.TrimSpace(said + "\nFailed: " + run.Error), OutcomeError, nil
}

// reportToParent gives the report of a chat started in the background to the
// chat that started it, once, when its first run has ended. It goes into the
// parent's inbox as a steer: it joins the parent's run at its next step, or
// starts one when the parent is idle. It doesn't lift a hold, so a parent
// the owner stopped isn't woken by it.
func reportToParent(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run) error {
	if chat.Parent == nil || !chat.Parent.Background || chat.Parent.Reported {
		return nil
	}

	text, _, err := report(ctx, tx, run)
	if err != nil {
		return err
	}

	if err := store.SetReported(ctx, tx, chat.ID); err != nil {
		return err
	}

	if err := store.Enqueue(ctx, tx, chat.Parent.Chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text, From: &chat.ID}); err != nil {
		return err
	}

	return dispatch(ctx, tx, chat.Parent.Chat)
}
