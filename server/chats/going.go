package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/store"
)

// Going is a run that is queued, running or stopping, as Going reads it.
type Going struct {
	// Run is the run, and Chat the chat it belongs to.
	Run  store.Run
	Chat store.Chat

	// Calling says a tool call the run made has no result yet.
	Calling bool

	// Waiting says a message waits in the chat's inbox, which isn't held, so
	// it starts a run of its own once this one ends.
	Waiting bool
}

// Going reads every run that is queued, running or stopping, in every chat,
// archived ones included, in one read of the store.
func (c *Chats) Going(ctx context.Context) ([]Going, error) {
	var going []Going

	err := c.store.Read(ctx, func(snap *store.Snapshot) (err error) {
		going, err = readGoing(ctx, snap)

		return err
	})

	return going, err
}

func readGoing(ctx context.Context, from store.Reader) ([]Going, error) {
	runs, err := store.LiveRuns(ctx, from)
	if err != nil {
		return nil, err
	}

	going := make([]Going, len(runs))

	for i, run := range runs {
		chat, err := requireChat(ctx, from, run.Chat)
		if err != nil {
			return nil, err
		}

		waiting, err := store.Inbox(ctx, from, run.Chat)
		if err != nil {
			return nil, err
		}

		written, err := store.RunEntries[Message](ctx, from, run.ID)
		if err != nil {
			return nil, err
		}

		_, open := calls(written)
		going[i] = Going{Run: run, Chat: chat, Calling: len(open) > 0, Waiting: len(waiting) > 0 && !chat.Held}
	}

	return going, nil
}
