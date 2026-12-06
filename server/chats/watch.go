package chats

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type watchParams struct {
	api.Object

	Chat  id.Chat         `json:"chat"`
	After *store.Sequence `json:"after,omitzero"`
}

// Change brings a watcher of one chat up to date through its cursor. On a
// snapshot or durable change, chat, entries, runs, inbox and questions are
// present; on a live-only streaming delta (when the durable store hasn't
// moved), they are omitted and only cursor and live travel.
type Change struct {
	api.Object

	Cursor    store.Sequence   `json:"cursor"`
	Snapshot  bool             `json:"snapshot,omitzero"`
	Chat      *store.Chat      `json:"chat,omitzero"`
	Entries   []Entry          `json:"entries,omitzero"`
	Runs      []store.Run      `json:"runs,omitzero"`
	Inbox     []store.Item     `json:"inbox,omitzero"`
	Questions []store.Question `json:"questions,omitzero"`

	// Live is the run's unsaved work: a reply being written and tools still
	// running. It is absent when there is none, which also means any shown
	// before is gone.
	Live *Live `json:"live,omitzero"`
}

// follower is what one watcher of a chat has been sent, so the next event
// carries only what changed since.
type follower struct {
	chat  id.Chat
	since store.Sequence

	// whole says the next event must carry the whole chat: the caller gave no
	// cursor, or one this store never issued.
	whole    bool
	sentOnce bool

	// Live run snapshot from the last durable read, so live-only wakes avoid
	// querying SQLite when c.store.Seq() == since.
	hasLive  bool
	liveRun  id.Run
	liveHead *id.Entry
	live     sent
}

func (c *Chats) read(ctx context.Context, _ api.Owner, p watchParams) (Change, error) {
	change, _, err := c.next(ctx, follow(p))

	return change, err
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Change) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	following := follow(p)

	for {
		change, send, err := c.next(ctx, following)
		if err != nil {
			return api.None{}, err
		}

		if send {
			if err := emit(change); err != nil {
				return api.None{}, err
			}
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func follow(p watchParams) *follower {
	if p.After == nil {
		return &follower{chat: p.Chat, whole: true}
	}

	return &follower{chat: p.Chat, since: *p.After}
}

// next reads what changed in the chat since the watcher's last event, at one
// moment of the store, and remembers what it is about to send.
func (c *Chats) next(ctx context.Context, following *follower) (Change, bool, error) {
	// Fast path: nothing in SQLite changed since the last event we sent this
	// watcher. Serve live streaming deltas straight from memory with 0 DB reads
	// and omit unchanged chat/inbox/questions/entries/runs over the wire.
	if !following.whole && following.sentOnce && c.store.Seq() == following.since {
		if !following.hasLive {
			return Change{}, false, nil
		}

		live, next, changed := c.deltaLiveFor(following.liveRun, following.liveHead, following.live)
		following.live = next
		if !changed {
			return Change{}, false, nil
		}

		return Change{Cursor: following.since, Live: live}, true, nil
	}

	var change Change

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, following.chat)
		if err != nil {
			return err
		}

		cursor, err := from.Position(ctx)
		if err != nil {
			return err
		}

		// A cursor ahead of the store came from another history, such as a
		// restored backup, so nothing the client holds can be trusted.
		if following.since > cursor {
			following.since, following.whole = 0, true
		}

		landed, err := store.EntriesAfter[Message](ctx, from, chat.ID, following.since)
		if err != nil {
			return err
		}

		runs, err := store.ChangedRuns(ctx, from, chat.ID, following.since)
		if err != nil {
			return err
		}

		inbox, err := store.Inbox(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		questions, err := store.Questions(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		entries := entriesFrom(landed)
		if entries == nil {
			entries = []Entry{}
		}

		if runs == nil {
			runs = []store.Run{}
		}

		if inbox == nil {
			inbox = []store.Item{}
		}

		if questions == nil {
			questions = []store.Question{}
		}

		change = Change{Cursor: cursor, Snapshot: following.whole, Chat: &chat, Entries: entries, Runs: runs, Inbox: inbox, Questions: questions}

		had := following.live
		following.live = sent{}
		following.hasLive = live
		following.liveRun = run.ID
		following.liveHead = chat.Head

		if live {
			change.Live, following.live = c.snapshotLiveFor(run.ID, chat.Head, had)
		}

		following.since, following.whole, following.sentOnce = cursor, false, true

		return nil
	})

	return change, true, err
}
