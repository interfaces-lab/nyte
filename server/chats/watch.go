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

type Change struct {
	api.Object

	Snapshot bool        `json:"snapshot,omitzero"`
	Chat     *ChatHeader `json:"chat,omitzero"`
	Head     *id.Entry   `json:"head,omitzero"`
	Turns    []Turn      `json:"turns,omitzero"`
	Runs     []RunView   `json:"runs,omitzero"`
	Earlier  *id.Entry   `json:"earlier,omitzero"`

	Inbox      []store.Item `json:"inbox,omitzero"`
	Waiting    int          `json:"waiting,omitzero"`
	WaitingIDs []id.Entry   `json:"waiting_ids,omitzero"`

	Live *Live `json:"live,omitzero"`
}

type ChatHeader struct {
	ID       id.Chat        `json:"id"`
	Title    string         `json:"title"`
	Folder   string         `json:"folder,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
	Held     bool           `json:"held"`
	Parent   *store.Parent  `json:"parent,omitzero"`
	Context  int64          `json:"context,omitzero"`
}

func contextOf(ctx context.Context, from store.Reader, at *id.Entry) (int64, error) {
	for range contextLook {
		if at == nil {
			return 0, nil
		}

		node, found, err := store.Lookup[Message](ctx, from, *at)
		if err != nil || !found {
			return 0, err
		}

		switch said := node.Body; {
		case said.Role == RoleCompaction:
			return 0, nil
		case said.Role == RoleAssistant && said.Usage != nil:
			return said.Usage.Input + said.Usage.CacheRead + said.Usage.CacheWrite + said.Usage.Output, nil
		}

		at = node.Parent
	}

	return 0, nil
}

func header(chat store.Chat) *ChatHeader {
	title, _ := clip(chat.Title, titleSize)

	return &ChatHeader{ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model, Thinking: chat.Thinking, Held: chat.Held, Parent: chat.Parent}
}

type follower struct {
	chat     id.Chat
	since    store.Sequence
	sentOnce bool

	head *id.Entry
	open *fold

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

func (c *Chats) next(ctx context.Context, following *follower) (Change, bool, error) {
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

		if change.Chat.Context, err = contextOf(ctx, from, chat.Head); err != nil {
			return err
		}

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

func (c *Chats) changes(ctx context.Context, from store.Reader, chat store.Chat, following *follower) (Change, error) {
	landed, err := store.EntriesAfter[Message](ctx, from, chat.ID, following.since)
	if err != nil {
		return Change{}, err
	}

	byID := make(map[id.Entry]store.Node[Message], len(landed))
	for _, node := range landed {
		byID[node.ID] = node
	}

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

	if !samePlace(at, following.head) || len(chain) != len(landed) {
		return c.whole(ctx, from, chat, following)
	}

	slices.Reverse(chain)

	change := Change{}
	before := following.open

	var placed map[id.Entry]*Branch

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

func controls(ctx context.Context, from store.Reader, chat id.Chat, change *Change) error {
	inbox, err := store.Inbox(ctx, from, chat)
	if err != nil {
		return err
	}

	change.Waiting = len(inbox)
	change.Inbox = inbox[:min(len(inbox), inboxItems)]

	for _, item := range inbox {
		change.WaitingIDs = append(change.WaitingIDs, item.ID)
	}

	for i := range change.Inbox {
		change.Inbox[i].Text, _ = clip(change.Inbox[i].Text, inboxLimit)
	}

	if change.Inbox == nil {
		change.Inbox = []store.Item{}
	}

	return nil
}
