package chats

import (
	"cmp"
	"context"
	"reflect"
	"regexp"
	"strconv"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type forkParams struct {
	api.Object
	Chat  id.Chat   `json:"chat"`
	ID    id.Chat   `json:"id"`
	Entry *id.Entry `json:"entry,omitzero"`
}

// pathRead lets a test act between a read of a chat's path and the write it is
// for.
var pathRead = func(id.Chat) {}

func (c *Chats) fork(ctx context.Context, _ api.Owner, p forkParams) (api.None, error) {
	var original store.Original
	var made bool
	if err := c.store.Read(ctx, func(from *store.Snapshot) (err error) {
		var source store.Chat
		if source, made, err = forkable(ctx, from, p); err != nil || made {
			return err
		}
		original, err = readOriginal(ctx, from, p, source)
		return err
	}); err != nil || made {
		return api.None{}, err
	}
	pathRead(p.Chat)

	return c.write(ctx, func(tx *store.Tx) error {
		source, made, err := forkable(ctx, tx, p)
		if err != nil || made {
			return err
		}
		// The path read is still one to fork when the head moved since, but not
		// when its last message was taken back.
		if tip, _, err := store.Lookup[Message](ctx, tx, original.Tip); err != nil {
			return err
		} else if tip.Run != original.Run {
			if original, err = readOriginal(ctx, tx, p, source); err != nil {
				return err
			}
		}
		if live, running, err := store.LiveRun(ctx, tx, p.Chat); err != nil {
			return err
		} else if running && original.Run == live.ID {
			return apiErrf(api.CodeConflict, "entry %s is part of run %s, which is %s; stop it, or fork from an entry before it", original.Tip, live.ID, live.Status)
		}
		now := time.Now().UTC()
		if err := store.InsertChat(ctx, tx, store.Chat{
			ID:        p.ID,
			Title:     copyTitle(source.Title),
			Folder:    source.Folder,
			Project:   source.Project,
			Model:     source.Model,
			Thinking:  source.Thinking,
			Tools:     source.Tools,
			CreatedAt: now,
			UpdatedAt: now,
			Fork:      &store.Fork{Chat: p.Chat, Entry: p.Entry},
		}); err != nil {
			return err
		}
		return store.CopyPath(ctx, tx, original, p.ID)
	})
}

// forkable says whether the fork was already made, by the same call sent before.
func forkable(ctx context.Context, from store.Reader, p forkParams) (source store.Chat, made bool, err error) {
	if source, err = requireChat(ctx, from, p.Chat); err != nil {
		return source, false, err
	}
	if fork, exists, err := store.GetChat(ctx, from, p.ID); err != nil {
		return source, false, err
	} else if exists {
		if fork.Fork == nil || fork.Fork.Chat != p.Chat || !reflect.DeepEqual(fork.Fork.Entry, p.Entry) {
			return source, false, apiErrf(api.CodeConflict, "the ID %s is already used for another chat; make a new ID for each chat", p.ID)
		}
		return source, true, nil
	}
	return source, false, rejectDeleted(ctx, from, p.ID)
}

func readOriginal(ctx context.Context, from store.Reader, p forkParams, source store.Chat) (store.Original, error) {
	tip := cmp.Or(p.Entry, source.Head)
	if tip == nil {
		return store.Original{}, apiErrf(api.CodeBadRequest, "chat %s has no messages to fork", p.Chat)
	}
	original, path, err := store.ReadOriginal[Message](ctx, from, p.Chat, *tip)
	if err != nil {
		return original, err
	}
	if len(path) == 0 {
		return original, apiErrf(api.CodeNotFound, "entry %s isn't in chat %s", *tip, p.Chat)
	}
	if _, open := calls(path); len(open) > 0 {
		return original, apiErrf(api.CodeConflict, "entry %s leaves tool call %q without its result; fork from an entry after the results", *tip, open[0].ID)
	}
	return original, nil
}

var copyMark = regexp.MustCompile(` copy(?: (\d{1,6}))?$`)

// copyTitle marks a title as a copy's, as Finder does: "Plan copy", then "Plan copy 2".
func copyTitle(title string) string {
	if title == "" {
		return ""
	}
	mark := copyMark.FindStringSubmatchIndex(title)
	if mark == nil {
		return title + " copy"
	}
	number := 1
	if mark[2] >= 0 {
		number, _ = strconv.Atoi(title[mark[2]:mark[3]])
	}
	return title[:mark[0]] + " copy " + strconv.Itoa(number+1)
}
