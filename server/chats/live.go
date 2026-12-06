package chats

import (
	"context"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// LiveKind says what a piece of unsaved work is: the text or thinking of a
// reply still being written, or the output of a tool still running.
type LiveKind string

const (
	LiveText     LiveKind = "text"
	LiveThinking LiveKind = "thinking"
	LiveTool     LiveKind = "tool"
)

func (LiveKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{LiveText, LiveThinking, LiveTool}}
}

// Live is what a run has produced and hasn't saved. It is kept in memory
// only.
//
// Whole says Items is every item there is: drop any other. Otherwise Items
// holds only the items that grew, and the rest are as they were.
type Live struct {
	Run   id.Run     `json:"run"`
	Whole bool       `json:"whole,omitzero"`
	Items []LiveItem `json:"items"`
}

// LiveItem is one piece of unsaved work. Text is what was added after Offset,
// which is how much of the item the watcher was already sent; at offset 0 it
// is the whole item so far. Items the watcher hasn't seen come with at most
// 16 KB in all, the end of each, from the offset they start at; Text is empty for
// thinking and a tool's output in chats.watch, which shows only that they
// are there. Fresh says the watcher hasn't been sent the item as it is now
// begun: replace what it holds of it, whatever the offset.
type LiveItem struct {
	ID     string   `json:"id"`
	Kind   LiveKind `json:"kind"`
	Offset int      `json:"offset"`
	Text   string   `json:"text"`
	Fresh  bool     `json:"fresh,omitzero"`
}

type progressParams struct {
	api.Object

	Run  id.Run   `json:"run"`
	Item string   `json:"item"`
	Kind LiveKind `json:"kind"`
	Text string   `json:"text"`
}

// draft is a run's unsaved work. The reply being written belongs after one
// entry, the chat's head when it began: once another entry lands the head
// has moved, and the reply stops being shown in the same event that brings
// the entry. A tool's output is shown until the call is released.
type draft struct {
	after id.Entry
	gen   uint64
	reply []*draftItem
	tools []*draftItem
}

type draftItem struct {
	id   string
	kind LiveKind
	text []byte
}

// shown is the text of a reply the owner has read and the engine hasn't
// saved, and the entry it belongs after.
type shown struct {
	after id.Entry
	text  []Part
}

// sent is how much of a draft one watcher has been sent. A brief watcher is
// sent the text of the reply being written, and only the kind of thinking
// and tools' output.
type sent struct {
	brief   bool
	after   id.Entry
	gen     uint64
	lengths map[string]int
}

func (c *Chats) progress(ctx context.Context, engine api.Engine, p progressParams) (api.None, error) {
	if p.Item == "" || p.Text == "" {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "runs.progress: item and text can't be empty"}
	}

	if jsonSize(p.Item) > nameLimit {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.progress: item takes at most %d bytes written out", nameLimit)}
	}

	// Hot path: a claimed, active run is tracked in memory with its chat and
	// current head, so streaming token chunks never touch SQLite.
	c.mu.Lock()
	work := c.working[p.Run]
	if work != nil && !work.ending && work.connection == engine.Connection {
		chat := work.chat
		taken := work.draft.append(work.head, p.Item, p.Kind, p.Text)
		c.mu.Unlock()

		if !taken {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.progress: a run shows at most %d items at once; save one with runs.append or runs.result first", liveItems)}
		}

		c.store.Wake(chat)

		return api.None{}, nil
	}
	c.mu.Unlock()

	run, err := requireRun(ctx, c.store, p.Run)
	if err != nil {
		return api.None{}, err
	}

	if _, claimErr := c.requireClaim(run, engine); claimErr != nil {
		return api.None{}, claimErr
	}

	return api.None{}, ended(run.ID, "ending")
}

// extendDraft adds tool output to a run's draft and wakes the chat's watchers.
func (c *Chats) extendDraft(run store.Run, item string, kind LiveKind, text string) {
	c.mu.Lock()

	work := c.working[run.ID]
	if work == nil {
		c.mu.Unlock()

		return
	}

	_ = work.draft.append(work.head, item, kind, text)
	c.mu.Unlock()

	c.store.Wake(run.Chat)
}

// append adds text to an item, and refuses to start one past liveItems.
func (d *draft) append(head id.Entry, item string, kind LiveKind, text string) bool {
	items := &d.tools

	if kind != LiveTool {
		items = &d.reply

		// An entry has landed since the reply began, so it starts over.
		if d.after != head {
			d.after, d.reply = head, nil
			d.gen++
		}
	}

	at := slices.IndexFunc(*items, func(existing *draftItem) bool { return existing.id == item })
	if at < 0 {
		if len(d.reply)+len(d.tools) >= liveItems {
			return false
		}

		*items = append(*items, &draftItem{id: item, kind: kind})
		at = len(*items) - 1
	}

	(*items)[at].text = append((*items)[at].text, text...)

	return true
}

func (d *draft) forget(call string) {
	before := len(d.tools)
	d.tools = slices.DeleteFunc(d.tools, func(item *draftItem) bool { return item.id == call })

	if len(d.tools) != before {
		d.gen++
	}
}

// read returns the text of the reply being written. Thinking is left out,
// because a provider takes thinking back only with the signature that comes
// when it is whole.
func (d *draft) read() shown {
	read := shown{after: d.after}

	for _, item := range d.reply {
		if item.kind == LiveText {
			read.text = append(read.text, Part{Type: PartText, Text: string(item.text)})
		}
	}

	return read
}

// snapshotLiveFor returns every active live item (with deltas from had) for a
// snapshot or store-change event.
func (c *Chats) snapshotLiveFor(run id.Run, head *id.Entry, had sent) (*Live, sent) {
	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run]
	if work == nil {
		return nil, sent{brief: had.brief}
	}

	items := work.activeItems(head)
	if len(items) == 0 {
		return nil, sent{brief: had.brief}
	}

	if had.after != work.draft.after {
		had.lengths = nil
	}

	live := &Live{Run: run, Whole: true, Items: make([]LiveItem, len(items))}
	now := sent{brief: had.brief, after: work.draft.after, gen: work.draft.gen, lengths: make(map[string]int, len(items))}
	budget := liveLimit

	for i, item := range items {
		live.Items[i] = had.item(item, &budget)
		now.lengths[item.key()] = len(item.text)
	}

	return live, now
}

// deltaLiveFor returns only live items that grew since had for a live-only
// watcher wake (zero SQLite reads). changed is false when nothing grew and the
// active set is unchanged. When the set changed some other way, every item is
// sent and the live is whole.
func (c *Chats) deltaLiveFor(run id.Run, head *id.Entry, had sent) (live *Live, now sent, changed bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run]
	if work == nil {
		return nil, sent{brief: had.brief}, len(had.lengths) > 0
	}

	items := work.activeItems(head)
	if len(items) == 0 {
		return nil, sent{brief: had.brief}, len(had.lengths) > 0
	}

	reset := had.after != work.draft.after || had.gen != work.draft.gen
	if had.after != work.draft.after {
		had.lengths = nil
	}

	now = sent{brief: had.brief, after: work.draft.after, gen: work.draft.gen, lengths: make(map[string]int, len(items))}

	var delta []LiveItem

	budget := liveLimit

	for _, item := range items {
		known, seen := had.lengths[item.key()]
		now.lengths[item.key()] = len(item.text)

		grew := known < len(item.text) && (!had.brief || item.kind == LiveText)

		if reset || !seen || grew {
			delta = append(delta, had.item(item, &budget))
		}
	}

	if len(delta) == 0 && !reset {
		return nil, now, false
	}

	return &Live{Run: run, Whole: reset, Items: delta}, now, true
}

// item is what a watcher that was sent had is sent of item now: what it
// hasn't seen. Of items it hasn't seen at all, one event sends at most
// liveLimit in all, the end of each, taken from budget. A brief watcher gets
// thinking and a tool's output as their kind alone.
func (had sent) item(item *draftItem, budget *int) LiveItem {
	if had.brief && item.kind != LiveText {
		return LiveItem{ID: item.id, Kind: item.kind, Fresh: true}
	}

	offset, seen := had.lengths[item.key()]
	offset = min(offset, len(item.text))

	if !seen {
		offset = tail(item.text, *budget)
		*budget -= jsonSize(string(item.text[offset:]))
	}

	return LiveItem{ID: item.id, Kind: item.kind, Offset: offset, Text: string(item.text[offset:]), Fresh: !seen}
}

// key names an item apart from the others: a tool's by its call, the
// reply's by the engine's ID, which may be the same text.
func (d *draftItem) key() string {
	if d.kind == LiveTool {
		return "tool\x00" + d.id
	}

	return "reply\x00" + d.id
}

func (w *working) activeItems(head *id.Entry) []*draftItem {
	if head != nil && w.draft.after == *head && len(w.draft.reply) > 0 {
		items := make([]*draftItem, 0, len(w.draft.reply)+len(w.draft.tools))
		items = append(items, w.draft.reply...)

		return append(items, w.draft.tools...)
	}

	return w.draft.tools
}
