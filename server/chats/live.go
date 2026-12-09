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

type LiveKind string

const (
	LiveText     LiveKind = "text"
	LiveThinking LiveKind = "thinking"
	LiveTool     LiveKind = "tool"
)

func (LiveKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{LiveText, LiveThinking, LiveTool}}
}

type Live struct {
	Run   id.Run     `json:"run"`
	Whole bool       `json:"whole,omitzero"`
	Items []LiveItem `json:"items"`
}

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

type shown struct {
	after id.Entry
	text  []Part
}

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

func (d *draft) append(head id.Entry, item string, kind LiveKind, text string) bool {
	items := &d.tools

	if kind != LiveTool {
		items = &d.reply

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

func (d *draft) read() shown {
	read := shown{after: d.after}

	for _, item := range d.reply {
		if item.kind == LiveText {
			read.text = append(read.text, Part{Type: PartText, Text: string(item.text)})
		}
	}

	return read
}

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
