package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/store"
)

type Going struct {
	Run  store.Run
	Chat store.Chat

	Calling bool

	Resumes bool

	Waiting bool
}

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
		going[i] = Going{Run: run, Chat: chat, Calling: len(open) > 0, Resumes: resumes(run, written), Waiting: len(waiting) > 0 && !chat.Held}
	}

	return going, nil
}
