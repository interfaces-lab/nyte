package chats

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type Change struct {
	api.Object
	Chat       ChatHeader   `json:"chat"`
	Head       *id.Entry    `json:"head,omitzero"`
	Turns      []Turn       `json:"turns"`
	Runs       []RunView    `json:"runs"`
	Earlier    *id.Entry    `json:"earlier,omitzero"`
	Inbox      []store.Item `json:"inbox"`
	Waiting    int          `json:"waiting,omitzero"`
	WaitingIDs []id.Entry   `json:"waiting_ids,omitzero"`
	Live       *Live        `json:"live,omitzero"`

	raw jsontext.Value
}

func (c Change) EncodedJSON() jsontext.Value { return c.raw }

func (c Change) MarshalJSONTo(enc *jsontext.Encoder) error {
	if len(c.raw) > 0 {
		return enc.WriteValue(c.raw)
	}
	type plain Change
	return json.MarshalEncode(enc, plain(c))
}

type ChatHeader struct {
	ID       id.Chat        `json:"id"`
	Title    string         `json:"title"`
	Folder   string         `json:"folder,omitzero"`
	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
	Held     bool           `json:"held"`
	Archived bool           `json:"archived,omitzero"`
	Parent   *store.Parent  `json:"parent,omitzero"`
	Context  int64          `json:"context,omitzero"`
}

func (c *Chats) read(ctx context.Context, _ api.Owner, p chatParams) (Change, error) {
	raw, err := c.turnsSnapshot(ctx, p.Chat)
	if err != nil {
		return Change{}, err
	}
	return Change{raw: raw}, nil
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p chatParams, emit func(Change) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	var last jsontext.Value
	for {
		raw, err := c.turnsSnapshot(ctx, p.Chat)
		if err != nil {
			return api.None{}, err
		}
		if !sameBytes(raw, last) {
			last = raw
			if err := emit(Change{raw: raw}); err != nil {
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

func (c *Chats) turnsSnapshot(ctx context.Context, chat id.Chat) (jsontext.Value, error) {
	return c.snapshots.turns.get(ctx, c, chat, func(ctx context.Context) (*liveEntry, error) {
		return c.buildTurnsBase(ctx, chat)
	})
}

func (c *Chats) buildTurnsBase(ctx context.Context, chatID id.Chat) (*liveEntry, error) {
	var cursor store.Sequence
	var change Change
	var liveID *id.Run
	var liveHead *id.Entry
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, chatID)
		if err != nil {
			return err
		}
		cursor, err = from.Position(ctx)
		if err != nil {
			return err
		}
		run, live, err := store.LiveRun(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		if live {
			liveID = &run.ID
		}

		title, _ := clip(chat.Title, titleSize)
		change = Change{
			Chat:  ChatHeader{ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model, Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived, Parent: chat.Parent},
			Head:  chat.Head,
			Turns: []Turn{},
			Runs:  []RunView{},
		}

		if chat.Head != nil {
			var path []store.Outlined
			if path, err = store.Outline(ctx, from, chat.ID, *chat.Head); err != nil {
				return err
			}
			var named []id.Run
			if change.Turns, named, change.Earlier, err = page(ctx, from, chat.ID, path, len(path)); err != nil {
				return err
			}
			if liveID != nil {
				named = append(named, *liveID)
			}
			if change.Runs, err = runsOn(ctx, from, path, named); err != nil {
				return err
			}
		}

		for at, left := chat.Head, contextLook; at != nil && left > 0; left-- {
			node, found, lookupErr := store.Lookup[Message](ctx, from, *at)
			if lookupErr != nil {
				return lookupErr
			}
			if !found || node.Body.Role == RoleCompaction {
				break
			}
			if node.Body.Role == RoleAssistant && node.Body.Usage != nil {
				u := node.Body.Usage
				change.Chat.Context = u.Input + u.CacheRead + u.CacheWrite + u.Output
				break
			}
			at = node.Parent
		}

		inbox, err := store.Inbox(ctx, from, chat.ID)
		if err != nil {
			return err
		}
		change.Waiting = len(inbox)
		change.Inbox = make([]store.Item, min(len(inbox), inboxItems))
		for i := range change.Inbox {
			change.Inbox[i] = inbox[i]
			change.Inbox[i].Text, _ = clip(change.Inbox[i].Text, inboxLimit)
		}
		if len(inbox) > 0 {
			change.WaitingIDs = make([]id.Entry, len(inbox))
			for i, item := range inbox {
				change.WaitingIDs[i] = item.ID
			}
		}

		liveHead = chat.Head
		return nil
	})
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(change)
	if err != nil {
		return nil, err
	}
	return &liveEntry{seq: cursor, baseRaw: raw, liveRun: liveID, liveHead: liveHead}, nil
}

func runsOn(ctx context.Context, from store.Reader, path []store.Outlined, named []id.Run) ([]RunView, error) {
	ends := make(map[id.Run]int, len(named))
	for _, entry := range path {
		ends[entry.Run] = entry.Number
	}
	var runs []store.Run
	seen := make(map[id.Run]bool, len(named))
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

func samePlace(a, b *id.Entry) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}
