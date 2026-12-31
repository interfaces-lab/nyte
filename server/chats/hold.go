package chats

import (
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// A held chat keeps the messages the owner left waiting until the owner acts on
// them. A stop holds it, and so does a run that failed for what the next would
// only meet again. sendOn, which the owner's messages and inbox.deliver call,
// is the one way out for them. A run may still go in a held chat, for Try
// Again, a compaction or an agent's message, and it leaves the owner's messages
// where they are. With none of them left there is nothing to hold, which goOn
// sees to: all that takes a message out of the inbox, or ends a run, ends there.
// Only a stop that takes none of them leaves what waits alone, and the report
// of a subagent, a job or a command that reaches a stopped chat waits for the
// owner too.

func holdQueue(ctx context.Context, tx *store.Tx, chat id.Chat) error {
	return store.SetHeld(ctx, tx, chat, true)
}

// sendOn is only for what the owner does.
func sendOn(ctx context.Context, tx *store.Tx, chat *store.Chat) error {
	if !chat.Held {
		return nil
	}
	chat.Held = false
	return store.SetHeld(ctx, tx, chat.ID, false)
}

// holdNothing ends a hold with none of the owner's messages behind it. The
// reports of subagents and jobs go with whatever the chat does next, and keep
// nothing else waiting.
func holdNothing(ctx context.Context, tx *store.Tx, chat *store.Chat, waiting []store.Item) error {
	if !chat.Held || slices.ContainsFunc(waiting, ownersMessage) {
		return nil
	}
	chat.Held = false
	return store.SetHeld(ctx, tx, chat.ID, false)
}

// goOn starts what the chat does next once a run has ended or its inbox has
// changed: nothing while a run goes or the owner's messages are held.
func goOn(ctx context.Context, tx *store.Tx, id id.Chat) error {
	chat, err := requireChat(ctx, tx, id)
	if err != nil {
		return err
	}
	waiting, err := store.Inbox(ctx, tx, id)
	if err != nil {
		return err
	}
	if err := holdNothing(ctx, tx, &chat, waiting); err != nil || chat.Held {
		return err
	}
	if _, live, err := store.LiveRun(ctx, tx, id); err != nil || live {
		return err
	}
	return dispatchFree(ctx, tx, chat, waiting)
}

func ownersMessage(item store.Item) bool {
	return item.From == nil && item.Job == nil && item.SentBy == nil
}

// free is what of the waiting messages may start a run or go into one.
func free(chat store.Chat, waiting []store.Item) []store.Item {
	if !chat.Held {
		return waiting
	}
	return slices.DeleteFunc(slices.Clone(waiting), ownersMessage)
}
