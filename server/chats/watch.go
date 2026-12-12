package chats

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type readChatParams struct {
	api.Object
	Chat      id.Chat `json:"chat"`
	FullInbox bool    `json:"full_inbox,omitzero"`
}

type Change struct {
	ReadThrough store.Sequence `json:"read_through"`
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
	Tools    []ToolKind     `json:"tools,omitzero" jsonschema:"the tool kinds the chat's runs may use, absent when they may use every kind"`
}

func (c *Chats) read(ctx context.Context, _ api.Owner, p readChatParams) (Change, error) {
	return c.turnsSnapshot(ctx, p, id.Entry{})
}

func (c *Chats) watch(ctx context.Context, _ api.Owner, p chatParams, emit func(Change) error) (api.None, error) {
	changed, forget := c.store.WatchChat(p.Chat)
	defer forget()

	var keep id.Entry
	return follow(ctx, changed, func(ctx context.Context) (Change, error) {
		change, err := c.turnsSnapshot(ctx, readChatParams{Chat: p.Chat}, keep)
		keep = id.Entry{}
		if len(change.Turns) > 0 {
			keep = change.Turns[0].ID
		}
		return change, err
	}, emit)
}

// follow emits build's snapshot, and again after each change unless it
// encodes the same as the one sent last.
func follow[E any](ctx context.Context, changed <-chan struct{}, build func(context.Context) (E, error), emit func(E) error) (api.None, error) {
	var last []byte
	for {
		event, err := build(ctx)
		if err != nil {
			return api.None{}, err
		}
		raw, err := json.Marshal(event)
		if err != nil {
			return api.None{}, err
		}
		if !bytes.Equal(raw, last) {
			last = raw
			if err := emit(event); err != nil {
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

func (c *Chats) turnsSnapshot(ctx context.Context, p readChatParams, keep id.Entry) (Change, error) {
	var change Change
	var liveID *id.Run
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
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
			ReadThrough: chat.ReadThrough,
			Chat:        ChatHeader{ID: chat.ID, Title: title, Folder: chat.Folder, Model: chat.Model, Thinking: chat.Thinking, Held: chat.Held, Archived: chat.Archived, Parent: chat.Parent, Tools: recast[ToolKind](chat.Tools)},
			Head:        chat.Head,
			Turns:       []Turn{},
			Runs:        []RunView{},
		}

		if chat.Head != nil {
			var path []store.Outlined
			if path, err = store.Outline(ctx, from, chat.ID, *chat.Head); err != nil {
				return err
			}
			var named []id.Run
			if change.Turns, named, change.Earlier, err = page(ctx, from, chat.ID, path, len(path), keep); err != nil {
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
			if !p.FullInbox {
				change.Inbox[i].Text, change.Inbox[i].Clipped = clip(change.Inbox[i].Text, inboxLimit)
			}
		}
		if len(inbox) > 0 {
			change.WaitingIDs = make([]id.Entry, len(inbox))
			for i, item := range inbox {
				change.WaitingIDs[i] = item.ID
			}
		}
		return nil
	})
	if err != nil {
		return Change{}, err
	}
	if liveID != nil {
		change.Live = c.snapshotLive(*liveID, change.Head, liveBrief)
		if at := slices.IndexFunc(change.Runs, func(run RunView) bool { return run.ID == *liveID }); at >= 0 {
			if err := c.waitsOf(ctx, &change.Runs[at]); err != nil {
				return Change{}, err
			}
		}
	}
	return change, nil
}

// waitsOf fills in what the going run is waiting on and the error it is
// waiting out.
func (c *Chats) waitsOf(ctx context.Context, run *RunView) error {
	c.mu.Lock()
	work := c.working[run.ID]
	var child *id.Chat
	if work != nil {
		run.Retry = work.retry()
		if len(work.waits) > 0 {
			child = &work.waits[0].chat
		}
	}
	c.mu.Unlock()

	switch {
	case work == nil:
	case c.Asking != nil && c.Asking(run.ID):
		run.Waiting = &Waiting{On: WaitOwner}
	case child != nil:
		chat, found, err := store.GetChat(ctx, c.store, *child)
		if err != nil {
			return err
		}
		run.Waiting = &Waiting{On: WaitSubagent, Chat: child}
		if found {
			run.Waiting.Title, _ = clip(chat.Title, titleSize)
		}
	}
	return nil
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
