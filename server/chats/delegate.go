package chats

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Model = store.Model

type Delegation struct {
	Task       string
	Title      string
	Model      *Model
	Background bool
	Worktree   bool
}

type Delegated struct {
	store.Run
	Folder string
	Branch string
}

func (c *Chats) Delegate(ctx context.Context, call *ToolCall, task Delegation) (Delegated, error) {
	child := id.NewChat()
	var delegated Delegated
	if err := c.offered(task.Model); err != nil {
		return delegated, err
	}
	if task.Worktree {
		if err := c.requireGoing(call); err != nil {
			return delegated, err
		}
		parent, err := requireChat(ctx, c.store, call.work.chat)
		if err != nil {
			return delegated, err
		}
		delegated.Branch = worktreeBranch(child)
		if delegated.Folder, err = c.folders.Worktree(ctx, parent.Folder, child.String(), delegated.Branch, ""); err != nil {
			return delegated, err
		}
	}
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.requireGoing(call); err != nil {
			return err
		}
		parent, err := requireChat(ctx, tx, call.work.chat)
		if err != nil {
			return err
		}

		now := time.Now().UTC()
		folder, project := parent.Folder, parent.Project
		if task.Worktree {
			folder, project = delegated.Folder, cmp.Or(parent.Project, parent.Folder)
		}
		child := store.Chat{
			ID:        child,
			Title:     titleFrom(cmp.Or(task.Title, task.Task)),
			Folder:    folder,
			Project:   project,
			Model:     cmp.Or(task.Model, parent.Model),
			Thinking:  parent.Thinking,
			Parent:    &store.Parent{Chat: parent.ID, Run: call.work.run, Call: call.ID, Background: task.Background},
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
		delegated.Run, _, err = store.LiveRun(ctx, tx, child.ID)
		return err
	})
	if err == nil {
		call.delegatedTo(delegated.Chat)
	}
	return delegated, err
}

func (c *Chats) requireGoing(call *ToolCall) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if call.work.ending {
		return ended(call.work.run, "ending")
	}
	return nil
}

func (c *Chats) Await(ctx context.Context, call *ToolCall, delegated store.Run, wait time.Duration) (Awaited, error) {
	changed, forget := c.store.WatchChat(delegated.Chat)
	defer forget()
	sent, forgetSent := c.store.WatchChat(call.work.chat)
	defer forgetSent()
	defer call.waitOn(delegated.Chat)()

	var expired <-chan time.Time
	if wait > 0 {
		expired = time.After(wait)
	}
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
		owner, err := steered(settle, c.store, call.work.chat)
		if err != nil {
			return Awaited{}, err
		}
		if owner {
			return Awaited{Working: true}, c.background(settle, call, delegated.Chat)
		}
		select {
		case <-changed:
		case <-sent:
		case <-expired:
			return Awaited{Working: true}, c.background(settle, call, delegated.Chat)
		case <-ctx.Done():
			// WARNING: An external agent gives up on a slow call and goes on with its turn, and a run the server cuts off goes on after a restart, so the subagent has to outlive the call and report later.
			if errors.Is(context.Cause(ctx), api.ErrStopping) || (call.direct && c.requireGoing(call) == nil) {
				return Awaited{Working: true}, c.background(settle, call, delegated.Chat)
			}
			if _, err := c.stop(settle, run, stopOnTheWay); err != nil {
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

func reportToParent(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run) error {
	if chat.Parent == nil || !chat.Parent.Background || chat.Parent.Reported {
		return nil
	}
	if run.Inner {
		// A subagent of a subagent reports inside their agent, and no run of the
		// parent's own could take the report up.
		if parent, err := requireChat(ctx, tx, chat.Parent.Chat); err != nil || parent.Parent != nil {
			return err
		}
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
