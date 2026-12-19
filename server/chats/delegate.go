package chats

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// Model is a model by its provider and its ID there.
type Model = store.Model

// Delegation is a task a run gives a subagent.
type Delegation struct {
	Task       string
	Title      string
	Model      *Model
	Folder     string
	Background bool
}

// Delegate starts a subagent on task, a chat of its own under call's, and
// answers with the run it queued there.
func (c *Chats) Delegate(ctx context.Context, call *ToolCall, task Delegation) (store.Run, error) {
	var delegated store.Run
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		parent, err := requireChat(ctx, tx, call.run.Chat)
		if err != nil {
			return err
		}
		if err := c.offered(task.Model); err != nil {
			return err
		}

		now := time.Now().UTC()
		child := store.Chat{
			ID:        id.NewChat(),
			Title:     titleFrom(cmp.Or(task.Title, task.Task)),
			Folder:    cmp.Or(task.Folder, parent.Folder),
			Model:     cmp.Or(task.Model, parent.Model),
			Thinking:  parent.Thinking,
			Parent:    &store.Parent{Chat: parent.ID, Run: call.run.ID, Call: call.ID, Background: task.Background},
			Tools:     parent.Tools,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := store.InsertChat(ctx, tx, child); err != nil {
			return err
		}
		if err := enqueue(ctx, tx, child, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: task.Task}); err != nil {
			return err
		}
		delegated, _, err = store.LiveRun(ctx, tx, child.ID)
		return err
	})
	if err == nil {
		call.delegatedTo(delegated.Chat)
	}
	return delegated, err
}

// Await waits for the run call delegated to end and answers its report. Once
// the owner steers the chat that waits, the wait ends with the run still
// working.
func (c *Chats) Await(ctx context.Context, call *ToolCall, delegated store.Run) (Awaited, error) {
	changed, forget := c.store.WatchChat(delegated.Chat)
	defer forget()
	sent, forgetSent := c.store.WatchChat(call.run.Chat)
	defer forgetSent()
	defer call.waitOn(delegated.Chat)()

	settle := context.WithoutCancel(ctx)
	for {
		run, err := requireRun(settle, c.store, delegated.ID)
		if err != nil {
			return Awaited{}, err
		}
		if !run.Status.Live() {
			var awaited Awaited
			awaited.Report, awaited.Outcome, err = report(settle, c.store, run)
			return awaited, err
		}
		owner, err := steered(settle, c.store, call.run.Chat)
		if err != nil {
			return Awaited{}, err
		}
		if owner {
			return Awaited{Working: true}, c.background(settle, call, delegated.Chat)
		}
		select {
		case <-changed:
		case <-sent:
		case <-ctx.Done():
			if err := c.stop(settle, run); err != nil {
				return Awaited{}, err
			}
		}
	}
}

func report(ctx context.Context, from store.Reader, run store.Run) (string, Outcome, error) {
	written, err := store.RunEntries[Message](ctx, from, run.ID)
	if err != nil {
		return "", OutcomeUnknown, err
	}

	said := ""
	for _, node := range slices.Backward(written) {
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
			break
		}
	}

	switch run.Status {
	case store.RunCompleted:
		return said, OutcomeOK, nil
	case store.RunStopped:
		return strings.TrimSpace(said + "\nStopped before it finished."), OutcomeStopped, nil
	default:
		return strings.TrimSpace(said + "\nFailed: " + run.Error), OutcomeError, nil
	}
}

// reportToParent sends a background subagent's report to its parent's inbox.
// A subagent the owner stopped sends none, so it neither steers a running
// parent nor wakes an idle one. One stopped because its parent run is
// stopping reports to the parent's held inbox.
func reportToParent(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run) error {
	if chat.Parent == nil || !chat.Parent.Background || chat.Parent.Reported {
		return nil
	}
	if run.Status == store.RunStopped {
		parent, err := requireRun(ctx, tx, chat.Parent.Run)
		if err != nil || !parent.Status.Stopping() {
			return err
		}
	}
	text, _, err := report(ctx, tx, run)
	if err != nil {
		return err
	}
	if err := store.SetReported(ctx, tx, chat.ID); err != nil {
		return err
	}
	ended := store.EndFailed
	switch run.Status {
	case store.RunCompleted:
		ended = store.EndCompleted
	case store.RunStopped:
		ended = store.EndStopped
	}
	if err := store.Enqueue(ctx, tx, chat.Parent.Chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: text, From: &chat.ID, End: ended}); err != nil || run.Status == store.RunStopped {
		return err
	}
	return dispatch(ctx, tx, chat.Parent.Chat)
}
