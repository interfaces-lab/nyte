package chats

import (
	"context"
	"reflect"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type watchParams struct {
	api.Object

	Chat  id.Chat         `json:"chat"`
	After *store.Sequence `json:"after,omitzero"`
}

type Change struct {
	api.Object

	Cursor   store.Sequence `json:"cursor"`
	Snapshot bool           `json:"snapshot,omitzero"`
	Entries  []Entry        `json:"entries"`
	Runs     []Run          `json:"runs"`
	Head     *id.Entry      `json:"head,omitzero"`
	Inbox    []Item         `json:"inbox,omitzero"`
	Held     bool           `json:"held"`
}

// follower is what one chats.watch call has already sent, so the next event
// carries only what changed since. since is -1 until the first event, which
// reads the whole chat.
type follower struct {
	chat    id.Chat
	since   store.Sequence
	started bool
	head    *id.Entry
	inbox   []Item
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Change) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	following := follower{chat: p.Chat, since: -1}

	if p.After != nil {
		following.since = *p.After
	}

	for {
		change, err := c.next(ctx, &following)
		if err != nil {
			return api.None{}, err
		}

		if err := emit(change); err != nil {
			return api.None{}, err
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (c *Chats) next(ctx context.Context, following *follower) (Change, error) {
	var change Change

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		if _, err := requireChat(ctx, from, following.chat); err != nil {
			return err
		}

		cursor, err := store.Position(ctx, from)
		if err != nil {
			return err
		}

		// A cursor ahead of the store came from another history, such as a
		// restored backup, so nothing the client holds can be trusted.
		if following.since > cursor {
			following.since = -1
		}

		landed, err := store.EntriesAfter[Message](ctx, from, following.chat, following.since)
		if err != nil {
			return err
		}

		runs, err := store.ChangedRuns(ctx, from, following.chat, following.since)
		if err != nil {
			return err
		}

		head, err := store.Head(ctx, from, following.chat)
		if err != nil {
			return err
		}

		waiting, err := store.Inbox(ctx, from, following.chat)
		if err != nil {
			return err
		}

		onHold, err := held(ctx, from, following.chat, waiting)
		if err != nil {
			return err
		}

		inbox := itemsFrom(waiting)

		change = Change{
			Cursor:   cursor,
			Snapshot: following.since < 0,
			Entries:  entriesFrom(landed),
			Runs:     make([]Run, len(runs)),
			Held:     onHold,
		}

		for i, run := range runs {
			change.Runs[i] = runFrom(run)
		}

		if !following.started || !reflect.DeepEqual(head, following.head) {
			change.Head = head
		}

		if !following.started || !reflect.DeepEqual(inbox, following.inbox) {
			change.Inbox = inbox
		}

		*following = follower{chat: following.chat, since: cursor, started: true, head: head, inbox: inbox}

		return nil
	})

	return change, err
}
