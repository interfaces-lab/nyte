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
		if err := c.going(call.work); err != nil {
			return delegated, err
		}
		parent, err := requireChat(ctx, c.store, call.work.chat)
		if err != nil {
			return delegated, err
		}
		delegated.Branch = WorktreeBranch(child)
		if delegated.Folder, err = c.folders.Worktree(ctx, parent.Folder, child.String(), delegated.Branch, ""); err != nil {
			return delegated, err
		}
	}
	err := c.store.Write(ctx, func(tx *store.Tx) error {
		if err := c.going(call.work); err != nil {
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
		if err := enqueue(ctx, tx, child, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: task.Task, SentBy: &Sender{Chat: parent.ID, Model: call.work.model}}); err != nil {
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

// Await waits for the run started by a blocking delegate call.
func (c *Chats) Await(ctx context.Context, call *ToolCall, delegated store.Run, wait time.Duration) (Awaited, error) {
	return c.await(ctx, call, delegated.Chat, wait, func(ctx context.Context) (store.Run, error) {
		return requireRun(ctx, c.store, delegated.ID)
	})
}

func report(ctx context.Context, from store.Reader, run store.Run) (Awaited, error) {
	written, err := store.RunEntries[Message](ctx, from, run.ID)
	if err != nil {
		return Awaited{}, err
	}

	var text strings.Builder
	for _, node := range slices.Backward(written) {
		if node.Body.Role != RoleAssistant {
			continue
		}
		for _, part := range node.Body.Parts {
			if part.Type == PartText {
				text.WriteString(part.Text)
			}
		}
		if text.Len() > 0 {
			break
		}
	}

	said := text.String()
	switch run.Status {
	case store.RunCompleted:
		return Awaited{Report: said, Outcome: OutcomeOK}, nil
	case store.RunStopped:
		return Awaited{Report: strings.TrimSpace(said + "\nStopped before it finished."), Outcome: OutcomeStopped}, nil
	default:
		return Awaited{Report: strings.TrimSpace(said + "\nFailed: " + run.Error), Outcome: OutcomeError}, nil
	}
}

// reportUnasked has a subagent's run that its parent didn't start report as a
// message: no call of the parent's waits for a run that an answer, the owner's
// message, a job or the subagent's own subagent began.
func reportUnasked(ctx context.Context, tx *store.Tx, chat store.Chat, starting []store.Item) error {
	if chat.Parent == nil || slices.ContainsFunc(starting, func(item store.Item) bool { return item.SentBy != nil }) {
		return nil
	}
	parent := *chat.Parent
	parent.Background, parent.Reported = true, false
	return store.SetParent(ctx, tx, chat.ID, parent)
}

func reportToParent(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run) error {
	if chat.Parent == nil || !chat.Parent.Background || chat.Parent.Reported || run.Status == store.RunStopped {
		return nil
	}
	// A subagent of a subagent reports inside their agent, and no run of the
	// parent's own could take the report up.
	if parent, _, err := store.LatestRun(ctx, tx, chat.Parent.Chat); err != nil || parent.Inner {
		return err
	}
	result, err := report(ctx, tx, run)
	if err != nil {
		return err
	}
	if err := store.SetReported(ctx, tx, chat.ID); err != nil {
		return err
	}
	ended := store.EndFailed
	if run.Status == store.RunCompleted {
		ended = store.EndCompleted
	}
	return tell(ctx, tx, chat.Parent.Chat, store.Item{ID: id.NewEntry(), Delivery: store.DeliverySteer, Text: result.Report, From: &chat.ID, End: ended})
}
