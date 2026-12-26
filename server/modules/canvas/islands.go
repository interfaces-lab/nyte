package canvas

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strconv"
	"strings"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const islandTitle = "Inline UI"

type IslandView struct {
	Run      id.Run   `json:"run"`
	Item     string   `json:"item" jsonschema:"the live text item of the reply the island is in"`
	Index    int      `json:"index" jsonschema:"the island's place among the ui islands of the item's text, from 0"`
	Complete bool     `json:"complete,omitzero" jsonschema:"its closing fence has arrived, so code is the island whole and won't change"`
	Code     string   `json:"code,omitzero" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell; load it as a draft until complete"`
	Runtime  int      `json:"runtime,omitzero" jsonschema:"minimum canvas shell runtime version required"`
	Errors   []string `json:"errors,omitzero" jsonschema:"with complete, what failed to compile; there is no code"`

	source string
}

func IslandCall(entry id.Entry, index int) string {
	return entry.String() + "#" + strconv.Itoa(index)
}

func islandCanvas(call string) string {
	sum := sha256.Sum256([]byte(call))
	return "ui_" + hex.EncodeToString(sum[:6])
}

type replyDraft struct {
	stream
	item string

	views []*IslandView
}

// Close waits until the islands of every reply saved so far are kept. The store
// has to be open till then.
func (s *Service) Close() { s.keeping.Wait() }

func (s *Service) ReplyText(in chats.ReplyText) {
	d := &s.drafts
	if in.Item == "" {
		finals := d.takeReplies(in.Items)
		s.keeping.Go(func() {
			if err := s.keepIslands(in.Chat, in.Entry, in.Text, finals); err != nil && s.records.Log != nil {
				s.records.Log.Error("couldn't keep the ui islands of a reply", "chat", in.Chat, "entry", in.Entry, "error", err)
			}
		})
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	reply := d.replies[in.Item]
	if reply == nil {
		d.next++
		reply = &replyDraft{chat: in.Chat, run: in.Run, order: d.next, item: in.Item}
		d.replies[in.Item] = reply
		context.AfterFunc(in.Ended, func() {
			d.mu.Lock()
			defer d.mu.Unlock()
			d.forgetReply(reply)
		})
	}
	if len(in.Text) > len(reply.text) {
		reply.text = in.Text
		reply.schedule(func() { d.compileReply(reply) })
	}
}

func (d *drafts) compileReply(reply *replyDraft) {
	d.mu.Lock()
	text, ok := reply.start()
	views := reply.views
	d.mu.Unlock()
	if !ok {
		return
	}

	islands := ExtractIslands(text)
	next := make([]*IslandView, len(islands))
	changed := len(islands) != len(views)
	for i, island := range islands {
		var held *IslandView
		if i < len(views) {
			held = views[i]
		}
		if held != nil && held.source == island.Source && (held.Complete || !island.Complete) {
			next[i] = held
			continue
		}
		view := &IslandView{Run: reply.run, Item: reply.item, Index: i, Complete: island.Complete, source: island.Source}
		code, runtime, errs := CompileIsland(island.Source, island.Complete)
		switch {
		case len(errs) == 0:
			view.Code, view.Runtime = code, runtime
		case island.Complete:
			view.Errors = errs
		case held != nil && !held.Complete:
			next[i] = held
			continue
		default:
			continue
		}
		next[i], changed = view, true
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	if !reply.finish(text) {
		return
	}
	if changed {
		reply.views = next
		d.wake(reply.chat)
	}
	reply.schedule(func() { d.compileReply(reply) })
}

func (d *drafts) takeReplies(items []string) map[string]*IslandView {
	d.mu.Lock()
	defer d.mu.Unlock()
	finals := map[string]*IslandView{}
	for _, item := range items {
		reply := d.replies[item]
		if reply == nil {
			continue
		}
		for _, view := range reply.views {
			if view != nil && view.Complete {
				finals[view.source] = view
			}
		}
		d.forgetReply(reply)
	}
	return finals
}

func (d *drafts) forgetReply(reply *replyDraft) {
	if !reply.stop() {
		return
	}
	delete(d.replies, reply.item)
	if len(reply.views) > 0 {
		d.wake(reply.chat)
	}
}

func (s *Service) keepIslands(chat id.Chat, entry id.Entry, text string, finals map[string]*IslandView) error {
	islands := ExtractIslands(text)
	if len(islands) == 0 {
		return nil
	}
	kept := make([]store.Canvas, len(islands))
	for i, island := range islands {
		call := IslandCall(entry, i)
		kept[i] = store.Canvas{Chat: chat, ID: islandCanvas(call), Call: call, Title: islandTitle}
		if final := finals[island.Source]; final != nil {
			kept[i].Code, kept[i].Runtime, kept[i].Error = final.Code, final.Runtime, strings.Join(final.Errors, "\n")
			continue
		}
		code, runtime, errs := CompileIsland(island.Source, true)
		kept[i].Code, kept[i].Runtime, kept[i].Error = code, runtime, strings.Join(errs, "\n")
	}
	ctx := context.Background()
	return s.records.Write(ctx, func(tx *store.Tx) error {
		if _, found, err := store.GetChat(ctx, tx, chat); err != nil || !found {
			return err
		}
		for _, c := range kept {
			_, found, err := store.GetCanvas(ctx, tx, chat, c.ID, 1)
			if err != nil {
				return err
			}
			if found {
				continue
			}
			if _, err := store.PutCanvas(ctx, tx, c, false); err != nil {
				return err
			}
		}
		return nil
	})
}

func (d *drafts) readIslands(chat id.Chat) []*IslandView {
	var shown []*replyDraft
	for _, reply := range d.replies {
		if reply.chat == chat && len(reply.views) > 0 {
			shown = append(shown, reply)
		}
	}
	slices.SortFunc(shown, func(a, b *replyDraft) int { return cmp.Compare(a.order, b.order) })
	var views []*IslandView
	for _, reply := range shown {
		for _, view := range reply.views {
			if view != nil {
				views = append(views, view)
			}
		}
	}
	return views
}
