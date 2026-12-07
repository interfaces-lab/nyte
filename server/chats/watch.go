package chats

import (
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type watchParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
}

// Change brings a watcher of one chat up to date. The first event of a watch
// is a snapshot: replace everything you hold with it. Every later event that
// a write caused carries chat, head, inbox, questions and their counts, so
// replace those, and the turns and runs that changed, so replace those you
// hold with the same ID and add the others in order. One that progress
// caused carries only live.
type Change struct {
	api.Object

	Snapshot bool        `json:"snapshot,omitzero"`
	Chat     *ChatHeader `json:"chat,omitzero"`
	Head     *id.Entry   `json:"head,omitzero"`
	Turns    []Turn      `json:"turns,omitzero"`
	Runs     []RunView   `json:"runs,omitzero"`
	Earlier  *id.Entry   `json:"earlier,omitzero"`

	Inbox      []store.Item     `json:"inbox,omitzero"`
	Waiting    int              `json:"waiting,omitzero"`
	WaitingIDs []id.Entry       `json:"waiting_ids,omitzero"`
	Questions  []store.Question `json:"questions,omitzero"`
	Asking     int              `json:"asking,omitzero"`

	// Live is the run's unsaved work: a reply being written and tools still
	// running. It is absent when there is none, which also means any shown
	// before is gone.
	Live *Live `json:"live,omitzero"`
}

// ChatHeader is a chat as its view heads it.
type ChatHeader struct {
	ID       id.Chat        `json:"id"`
	Title    string         `json:"title"`
	Folder   string         `json:"folder,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
	Held     bool           `json:"held"`
	Parent   *store.Parent  `json:"parent,omitzero"`
}

func header(chat store.Chat) *ChatHeader {
	title, _ := clip(chat.Title, titleSize)

	return &ChatHeader{ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model, Thinking: chat.Thinking, Held: chat.Held, Parent: chat.Parent}
}

// follower is what one watcher of a chat has been sent, so the next event
// carries only what changed since.
type follower struct {
	chat     id.Chat
	since    store.Sequence
	sentOnce bool

	// head is the entry the watcher's transcript ends at, and open the turn
	// it ends in, as sent.
	head *id.Entry
	open *fold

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
	return &follower{chat: p.Chat, live: sent{brief: true}}
}

// next reads what changed in the chat since the watcher's last event, at one
// moment of the store, and remembers what it is about to send.
func (c *Chats) next(ctx context.Context, following *follower) (Change, bool, error) {
	// Fast path: nothing in SQLite changed since the last event we sent this
	// watcher. Serve live streaming deltas straight from memory with 0 DB reads.
	if following.sentOnce && c.store.Seq() == following.since {
		if !following.hasLive {
			return Change{}, false, nil
		}

		live, next, changed := c.deltaLiveFor(following.liveRun, following.liveHead, following.live)
		following.live = next
		if !changed {
			return Change{}, false, nil
		}

		return Change{Live: live}, true, nil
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

		if following.sentOnce {
			change, err = c.changes(ctx, from, chat, following)
		} else {
			change, err = c.whole(ctx, from, chat, following)
		}

		if err != nil {
			return err
		}

		change.Chat, change.Head = header(chat), chat.Head

		if waitErr := controls(ctx, from, chat.ID, &change); waitErr != nil {
			return waitErr
		}

		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}

		had := following.live
		following.live = sent{brief: true}
		following.hasLive = live
		following.liveRun = run.ID
		following.liveHead = chat.Head

		if live {
			if change.Snapshot {
				had = sent{brief: true}
			}

			change.Live, following.live = c.snapshotLiveFor(run.ID, chat.Head, had)
		}

		following.since, following.sentOnce, following.head = cursor, true, chat.Head

		return nil
	})

	return change, true, err
}

// whole reads the chat's latest page of turns and the runs they name.
func (c *Chats) whole(ctx context.Context, from store.Reader, chat store.Chat, following *follower) (Change, error) {
	change := Change{Snapshot: true, Turns: []Turn{}, Runs: []RunView{}}
	following.open = nil

	if chat.Head == nil {
		return change, nil
	}

	path, err := store.Outline(ctx, from, chat.ID, *chat.Head)
	if err != nil {
		return change, err
	}

	turns, latest, earlier, err := page(ctx, from, chat.ID, path, len(path))
	if err != nil {
		return change, err
	}

	change.Turns, change.Earlier, following.open = turns, earlier, latest

	live, going, err := store.LiveRun(ctx, from, chat.ID)
	if err != nil {
		return change, err
	}

	named := make([]id.Run, 0, len(turns)+1)
	for _, turn := range turns {
		named = append(named, turn.Run)
	}

	if going {
		named = append(named, live.ID)
	}

	change.Runs, err = runsOn(ctx, from, path, named)

	return change, err
}

// runsOn reads the views of the named runs, each once, as path shows them.
func runsOn(ctx context.Context, from store.Reader, path []store.Outlined, named []id.Run) ([]RunView, error) {
	ends := map[id.Run]int{}
	for _, entry := range path {
		ends[entry.Run] = entry.Number
	}

	var runs []store.Run

	seen := map[id.Run]bool{}

	for _, name := range named {
		if seen[name] {
			continue
		}

		seen[name] = true

		run, found, err := store.GetRun(ctx, from, name)
		if err != nil {
			return nil, err
		}

		if found {
			runs = append(runs, run)
		}
	}

	return views(ctx, from, runs, ends)
}

// changes reads what changed since the watcher's last event. When the chat's
// path no longer continues the one the watcher holds, because the chat was
// edited or moved, it is a snapshot.
func (c *Chats) changes(ctx context.Context, from store.Reader, chat store.Chat, following *follower) (Change, error) {
	landed, err := store.EntriesAfter[Message](ctx, from, chat.ID, following.since)
	if err != nil {
		return Change{}, err
	}

	byID := make(map[id.Entry]store.Node[Message], len(landed))
	for _, node := range landed {
		byID[node.ID] = node
	}

	// The entries from the head back to the first one the watcher already
	// has, which must be the head it holds.
	var chain []store.Node[Message]

	at := chat.Head
	for at != nil {
		node, ok := byID[*at]
		if !ok {
			break
		}

		chain = append(chain, node)
		at = node.Parent
	}

	// An entry that landed off the path, such as an edit the chat was then
	// moved away from, changes which messages have branches.
	if !samePlace(at, following.head) || len(chain) != len(landed) {
		return c.whole(ctx, from, chat, following)
	}

	slices.Reverse(chain)

	change := Change{}
	before := following.open

	var placed map[id.Entry]*Branch

	// The turn the watcher holds last goes on until a message starts the
	// next. Each turn that changed is sent once, in order. A turn a message
	// closed is sent again when it showed its latest call, which only the
	// latest turn shows.
	extending := false

	for _, node := range chain {
		entry := store.Outlined{ID: node.ID, Parent: node.Parent, Run: node.Run, Number: node.Number, Role: string(node.Body.Role)}
		message := node.Body

		if message.Role == RoleUser || following.open == nil {
			if closed := following.open; closed != nil && (extending || closed.turn.Work.Last != "") {
				closed.turn.Work.Last = ""
				change.Turns = append(change.Turns, closed.turn)
			}

			following.open = &fold{}

			if placed == nil {
				if placed, err = branches(ctx, from, chat.ID); err != nil {
					return Change{}, err
				}
			}

			following.open.add(entry, &message, &message.Outcome)
			following.open.turn.Branch = placed[following.open.turn.ID]
			extending = true

			continue
		}

		extending = true

		following.open.add(entry, &message, &message.Outcome)
	}

	if extending {
		change.Turns = append(change.Turns, following.open.turn)
	}

	// The watcher has the message of the turn it held: a message never
	// changes, so that turn comes without it.
	if before != nil && len(change.Turns) > 0 && change.Turns[0].ID == before.turn.ID {
		change.Turns[0].From, change.Turns[0].Text, change.Turns[0].Clipped = nil, "", 0
	}

	changed, err := store.ChangedRuns(ctx, from, chat.ID, following.since)
	if err != nil {
		return Change{}, err
	}

	ends := map[id.Run]int{}
	if chat.Head != nil && following.open != nil {
		ends[following.open.last.Run] = following.open.last.Number
	}

	change.Runs, err = views(ctx, from, changed, ends)

	return change, err
}

func samePlace(a, b *id.Entry) bool {
	if a == nil || b == nil {
		return a == b
	}

	return *a == *b
}

// controls reads what a chat waits on: its inbox and the questions its run
// asks, the first of each and how many there are.
func controls(ctx context.Context, from store.Reader, chat id.Chat, change *Change) error {
	inbox, err := store.Inbox(ctx, from, chat)
	if err != nil {
		return err
	}

	questions, err := store.Questions(ctx, from, chat)
	if err != nil {
		return err
	}

	change.Waiting, change.Asking = len(inbox), len(questions)
	change.Inbox = inbox[:min(len(inbox), inboxItems)]

	for _, item := range inbox {
		change.WaitingIDs = append(change.WaitingIDs, item.ID)
	}
	change.Questions = questions[:min(len(questions), openQuestions)]

	for i := range change.Inbox {
		change.Inbox[i].Text, _ = clip(change.Inbox[i].Text, inboxLimit)
	}

	if change.Inbox == nil {
		change.Inbox = []store.Item{}
	}

	if change.Questions == nil {
		change.Questions = []store.Question{}
	}

	return nil
}
